import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { and, asc, desc, eq, exists, gte, ilike, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AgentEvent, CartView, ChatLimits, CheckView, ConversationState, Journey, OrderView, Profile, StoredCard, TraceEntry } from '../../../shared/types.ts';
import { issueToken, revokeToken } from '../auth/users.ts';
import { viewCart } from '../commerce/cart.ts';
import { extractFacts, stricterDiet, understandQuery, type TextFacts } from '../commerce/lexicon.ts';
import { getOrder } from '../commerce/orders.ts';
import type { Db } from '../db/client.ts';
import { conversations, messages } from '../db/schema.ts';
import { AppError } from '../errors.ts';
import { asksToCancel, classifyReply } from './approval.ts';
import type { Engine, ToolCall, ToolOutcome, ToolSpec, TurnContext, TurnMessage } from './llm.ts';
import { SYSTEM_PROMPT, turnPrompt } from './prompt.ts';
import { detectLanguage, say } from './replies.ts';
import { applyLimits, exploreLimits, rememberOptions, toView, toWhatIf, type WireDish, type WireExplore } from './whatif.ts';

const MAX_STEPS = 6;
const MAX_TOOL_CALLS = 10;
const HISTORY_MESSAGES = 8;
/** place_order is never offered to the model; only the approval state machine below can call it. */
const HIDDEN_FROM_MODEL = new Set(['place_order']);

interface ChatInput { profile: Profile; message: string; conversationId: string | null; replaceFrom?: string; limits?: ChatLimits; emit: (e: AgentEvent) => void; signal: AbortSignal }
export interface Genie {
  engineLabel: string;
  chat(input: ChatInput): Promise<void>;
  listConversations(userId: string, search?: string): Promise<{ id: string; title: string; updatedAt: Date }[]>;
  getConversation(userId: string, id: string): Promise<unknown>;
  deleteConversation(userId: string, id: string): Promise<void>;
}

const newState = (): ConversationState => ({ constraints: {}, shown: [], language: 'en' });

export function createGenie({ db, engines, mcpUrl }: { db: Db; engines: Engine[]; mcpUrl: () => string }): Genie {
  async function ownConversation(userId: string, id: string) {
    const [row] = z.uuid().safeParse(id).success ? await db.select().from(conversations).where(and(eq(conversations.id, id), eq(conversations.userId, userId))) : [];
    if (!row) throw new AppError('NOT_FOUND', 'Conversation not found.');
    return row;
  }

  return {
    engineLabel: engines[0]!.label,
    listConversations: (userId, search) => db.select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt }).from(conversations).where(and(eq(conversations.userId, userId),
      // `%` and `_` typed by the user are ordinary characters, not wildcards.
      ...(search ? [or(ilike(conversations.title, like(search)), exists(db.select({ id: messages.id }).from(messages).where(and(eq(messages.conversationId, conversations.id), ilike(messages.content, like(search))))))] : [])))
      .orderBy(desc(conversations.updatedAt)).limit(30),
    async getConversation(userId, id) {
      const c = await ownConversation(userId, id);
      const rows = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt));
      return { id: c.id, title: c.title, awaiting: c.state.awaiting?.stage ?? null, constraints: c.state.constraints, messages: rows.map((m) => ({ id: m.id, role: m.role, content: m.content, cards: m.cards, trace: m.trace })) };
    },
    async deleteConversation(userId, id) { await ownConversation(userId, id); await db.delete(conversations).where(eq(conversations.id, id)); },

    async chat({ profile, message, conversationId, replaceFrom, limits, emit, signal }) {
      const convo = conversationId ? await ownConversation(profile.id, conversationId) : (await db.insert(conversations).values({ userId: profile.id, title: message.slice(0, 60), state: newState() }).returning())[0]!;
      // Editing a message or asking again: go back to how things stood before it, and drop what followed.
      if (conversationId && replaceFrom) {
        const [from] = await db.select().from(messages).where(and(eq(messages.id, replaceFrom), eq(messages.conversationId, convo.id), eq(messages.role, 'user')));
        if (!from) throw new AppError('NOT_FOUND', 'That message was not found.');
        // Old consent never comes back: an edited reply has to be given to a fresh preview.
        const { awaiting: _, ...before } = from.stateBefore ?? newState();
        convo.state = before;
        await db.delete(messages).where(and(eq(messages.conversationId, convo.id), gte(messages.createdAt, from.createdAt)));
      }
      const history = conversationId ? (await db.select().from(messages).where(eq(messages.conversationId, convo.id)).orderBy(desc(messages.createdAt)).limit(HISTORY_MESSAGES)).reverse() : [];
      const [asked] = await db.insert(messages).values({ conversationId: convo.id, role: 'user', content: message, stateBefore: convo.state }).returning({ id: messages.id });

      const state: ConversationState = structuredClone({ ...newState(), ...convo.state });
      state.language = detectLanguage(message, state.language);
      // Consent lasts for exactly one reply: whatever happens now, the old approval request is gone.
      const awaiting = state.awaiting;
      delete state.awaiting;

      const turn = new Turn(db, profile, state, message, emit, mcpUrl(), limits);
      try {
        await turn.open();
        const reply = awaiting ? classifyReply(message) : 'other';
        if (awaiting && reply === 'approve') await turn.placeApproved(awaiting);
        else if (awaiting && reply === 'reject') turn.say(say.rejected(state.language));
        else await turn.converse(engines, history.map((m) => ({ role: m.role, content: m.content })), signal);
      } finally {
        await turn.close();
        const content = turn.text.trim() || say.outage(state.language);
        if (!turn.text.trim()) emit({ type: 'text', delta: content });
        const [saved] = await db.insert(messages).values({ conversationId: convo.id, role: 'assistant', content, cards: turn.cards, trace: turn.trace }).returning({ id: messages.id });
        await db.update(conversations).set({ state, updatedAt: new Date() }).where(eq(conversations.id, convo.id));
        emit({ type: 'done', userMessageId: asked!.id, constraints: state.constraints, messageId: saved!.id, conversationId: convo.id, title: convo.title, suggestions: turn.suggestions(), awaiting: turn.awaitingStage(), engine: turn.engineUsed, usage: turn.usage });
      }
    },
  };
}

/** One line per dish keeps tool results small in the model's context. */
const dishLine = (d: WireDish) => `${d.dish_id} | ${d.name} | ${d.restaurant_name} (${d.restaurant_id}) | ₹${d.price} | spice ${d.spice_level}/5 | ★${d.rating} | ${d.eta_minutes ?? '?'} min | ${d.veg_type}${d.reason ? ` | ${d.reason}` : ''}`;

/** Every rupee amount written in a text: "₹1,090" gives 1090. */
export const amountsIn = (text: string): number[] => [...text.matchAll(/₹\s?(\d[\d,]*(?:\.\d+)?)/g)].map((m) => Number(m[1]!.replaceAll(',', '')));

/** One user message, from connecting to MCP to the final reply. */
class Turn {
  text = '';
  cards: StoredCard[] = [];
  trace: TraceEntry[] = [];
  usage = { inputTokens: 0, outputTokens: 0, llmCalls: 0 };
  engineUsed = 'state-machine';
  private client = new Client({ name: 'genie-agent', version: '1.0.0' });
  private tokenId = '';
  private cart!: CartView;
  private facts: TextFacts;
  /** Dish ids the model has really been shown; anything else is a made-up id. */
  private known = new Set<string>();
  /** Offered as a substitute this turn, so the user has not agreed to them yet. */
  private onlyOffered = new Set<string>();
  private amounts = new Set<number>();
  /** Set when options were worked out in this turn, so none of them can be applied before the user has seen them. */
  private exploredNow = false;

  private readonly db: Db;
  private readonly profile: Profile;
  private readonly state: ConversationState;
  private readonly message: string;
  private readonly emit: (e: AgentEvent) => void;
  private readonly mcpUrl: string;
  private readonly limits: ChatLimits;
  constructor(db: Db, profile: Profile, state: ConversationState, message: string, emit: (e: AgentEvent) => void, mcpUrl: string, limits: ChatLimits = {}) {
    this.db = db; this.profile = profile; this.state = state; this.message = message; this.emit = emit; this.mcpUrl = mcpUrl; this.limits = limits;
    this.facts = extractFacts(message);
  }

  /** Connects to our own /mcp endpoint over HTTP with a token that belongs to this user and dies with the turn. */
  async open(): Promise<void> {
    const { token, id } = await issueToken(this.db, this.profile.id, { label: 'Genie turn', kind: 'agent', ttlMs: 5 * 60_000 });
    this.tokenId = id;
    await this.client.connect(new StreamableHTTPClientTransport(new URL(this.mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
    this.cart = await viewCart(this.db, { kind: 'personal', profile: this.profile });
    this.rememberFacts();
    this.state.options?.forEach((o) => { this.amounts.add(o.totalPaise / 100); o.lines.forEach((l) => this.known.add(l.dishId)); });
    this.state.shown.forEach((s) => { this.known.add(s.id); this.amounts.add(s.pricePaise / 100); });
    this.noteCart();
  }
  async close(): Promise<void> {
    await this.client.close().catch(() => {});
    if (this.tokenId) await revokeToken(this.db, this.profile.id, this.tokenId).catch(() => {});
  }

  say(text: string): void { const delta = this.text ? `\n\n${text}` : text; this.text += delta; this.emit({ type: 'text', delta }); }

  /** Merges limits from the user's own words into the conversation. New values replace old ones; allergies only add up. */
  private rememberFacts(): void {
    const { clears, untracked, perItemBudget, quantity } = this.facts;
    const c = this.state.constraints;
    // A what-if, or a price meant for one extra dish, is tried out and not remembered. Food rules always are.
    const trying = this.cart.items.length > 0 && (this.facts.exploring || (this.facts.addOn !== undefined && this.facts.addOn !== 'any'));
    const f = trying ? { ...(this.facts.constraints.diet ? { diet: this.facts.constraints.diet } : {}), ...(this.facts.constraints.allergens ? { allergens: this.facts.constraints.allergens } : {}) } as typeof this.facts.constraints : this.facts.constraints;
    const topic = understandQuery(this.message);
    const newTopic = topic.terms.length > 0 || topic.cuisine !== undefined || topic.meal !== undefined;
    // Spice belongs to a dish, not to the whole conversation.
    if (newTopic || f.minSpice !== undefined || f.maxSpice !== undefined || clears.includes('spice')) { delete c.minSpice; delete c.maxSpice; }
    // Chips the user just edited come first, so words in the message still win over them.
    applyLimits(c, this.limits);
    if (clears.includes('maxPaise')) { delete c.maxPaise; delete c.perItem; }
    if (clears.includes('maxEtaMinutes')) delete c.maxEtaMinutes;
    if (clears.includes('diet')) delete c.diet;
    if (f.maxPaise !== undefined) { if (perItemBudget) c.perItem = true; else delete c.perItem; }
    const allergens = [...new Set([...(c.allergens ?? []), ...(f.allergens ?? []), ...untracked])];
    Object.assign(c, f, allergens.length ? { allergens } : {});
    if (trying) return;
    if (quantity) this.state.pendingQuantity = quantity; else if (newTopic) delete this.state.pendingQuantity;
  }

  private noteCart(): void {
    this.cart.items.forEach((i) => { this.known.add(i.dishId); this.amounts.add(i.unitPricePaise / 100).add(i.lineTotalPaise / 100); });
    this.amounts.add(this.cart.totalPaise / 100);
  }

  private context(outcomes: ToolOutcome[]): TurnContext {
    return { message: this.message, facts: this.facts, state: this.state, cart: this.cart, profile: this.profile, outcomes };
  }

  async converse(engines: Engine[], history: { role: 'user' | 'assistant'; content: string }[], signal: AbortSignal): Promise<void> {
    const listed = await this.client.listTools();
    const tools: ToolSpec[] = listed.tools.filter((t) => !HIDDEN_FROM_MODEL.has(t.name)).map((t) => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema as Record<string, unknown> }));
    const transcript: TurnMessage[] = history.map((m) => (m.role === 'user' ? { role: 'user', text: m.content } : { role: 'assistant', text: m.content, calls: [] }));
    while (transcript[0]?.role === 'assistant') transcript.shift();
    transcript.push({ role: 'user', text: turnPrompt(this.context([])) });

    const outcomes: ToolOutcome[] = [];
    const repeated = new Set<string>();
    let engineIndex = 0;
    for (let step = 0; step < MAX_STEPS; step++) {
      const engine = engines[engineIndex]!;
      let streamed = false;
      let reply;
      try {
        reply = await engine.reply({ system: SYSTEM_PROMPT, messages: transcript, tools, context: this.context(outcomes), signal, onText: (d) => { if (!streamed && this.text) this.push('\n\n'); streamed = true; this.push(d); } });
      } catch (err) {
        if (signal.aborted) return;
        console.error(`engine ${engine.label} failed:`, err instanceof Error ? err.message.slice(0, 200) : 'unknown error');
        if (!streamed && engineIndex + 1 < engines.length) { engineIndex++; step--; continue; }
        this.say(say.outage(this.state.language));
        return;
      }
      this.engineUsed = engine.label;
      this.usage.inputTokens += reply.usage.inputTokens; this.usage.outputTokens += reply.usage.outputTokens; this.usage.llmCalls += reply.usage.llmCalls;
      if (!reply.calls.length) break;
      transcript.push({ role: 'assistant', text: reply.text, calls: reply.calls, ...(reply.raw ? { raw: { engine: engine.label, content: reply.raw } } : {}) });

      const results: { id: string; content: string; isError: boolean }[] = [];
      for (const call of reply.calls) {
        const key = `${call.name}:${JSON.stringify(call.args)}`;
        const refusal = outcomes.length >= MAX_TOOL_CALLS ? 'Tool limit for this message reached. Reply to the user now.' : repeated.has(key) ? 'You already made this exact call. Use its result.' : this.refuse(call);
        repeated.add(key);
        const outcome: ToolOutcome = refusal ? { call, ok: false, data: { error: { code: 'BLOCKED', message: refusal } } } : await this.callTool(call);
        outcomes.push(outcome);
        results.push({ id: call.id, content: this.forModel(outcome), isError: !outcome.ok });
      }
      transcript.push({ role: 'tool', results });
      // These replies carry money or order status, so code writes them.
      const done = outcomes.at(-1)!;
      if (done.ok && ['preview_order', 'cancel_order'].includes(done.call.name)) return;
      if (done.ok && done.call.name === 'track_order' && !asksToCancel(this.message)) return;
    }
    if (!this.text.trim() && outcomes.length) this.say(this.summarise(outcomes));
    this.checkClaims();
  }

  private push(delta: string): void { this.text += delta; this.emit({ type: 'text', delta }); }

  /** Checks a model-requested call before it runs. Returns the reason when it must not. */
  private refuse(call: ToolCall): string | null {
    if (HIDDEN_FROM_MODEL.has(call.name)) return 'Orders are placed by the app after the user approves the preview. Call preview_order instead.';
    if (call.args._invalid_json) return 'The arguments were not valid JSON.';
    if (call.name === 'cancel_order' && !asksToCancel(this.message)) return 'The user did not ask to cancel in this message.';
    if (call.name === 'set_cart') {
      const ids = (Array.isArray(call.args.items) ? call.args.items as { dish_id?: unknown }[] : []).map((i) => String(i.dish_id));
      if (!ids.length || ids.some((id) => !this.known.has(id))) return 'Unknown dish_id. Use the items of an option from explore_meal.';
      if (this.exploredNow) return 'These options are new. Show them and wait for the user to pick one.';
    }
    if (call.name === 'add_to_cart') {
      const id = String(call.args.dish_id ?? '');
      if (this.onlyOffered.has(id)) return 'This dish is an alternative, not what the user asked for. Offer it and wait for them to choose.';
      if (!this.known.has(id)) return 'Unknown dish_id. Search first and use an id from the results.';
    }
    return null;
  }

  /** Adds the user's stated limits to the call, so they hold even when the model leaves them out. */
  private withLimits(call: ToolCall): Record<string, unknown> {
    const c = this.state.constraints;
    const args = { ...call.args };
    const min = (a: unknown, b: number) => (typeof a === 'number' ? Math.min(a, b) : b);
    if (call.name === 'search_dishes' || call.name === 'search_restaurants') {
      const quantity = c.perItem ? 1 : Math.max(1, this.state.pendingQuantity ?? 1);
      if (c.maxPaise !== undefined) args.max_price = min(args.max_price, Math.floor(c.maxPaise / quantity) / 100);
      if (c.maxEtaMinutes !== undefined) args.max_eta_minutes = min(args.max_eta_minutes, c.maxEtaMinutes);
      if (c.maxSpice !== undefined) { args.max_spice = min(args.max_spice, c.maxSpice); delete args.min_spice; } else if (c.minSpice !== undefined && args.max_spice === undefined) args.min_spice ??= c.minSpice;
      if (c.minRating !== undefined) args.min_rating ??= c.minRating;
      if (c.diet) args.diet = stricterDiet(c.diet, args.diet as Profile['diet'] | undefined);
      if (c.allergens?.length) args.exclude_allergens = [...new Set([...c.allergens, ...(Array.isArray(args.exclude_allergens) ? args.exclude_allergens : [])])];
    }
    if (call.name === 'explore_meal') {
      Object.assign(args, exploreLimits(this.facts, this.cart));
      if (c.diet) args.diet = stricterDiet(c.diet, args.diet as Profile['diet'] | undefined);
      if (c.allergens?.length) args.exclude_allergens = c.allergens;
    }
    if (call.name === 'set_cart') {
      // Picking an option worked out for a higher budget is how the user raises the limit.
      const chosen = this.state.options?.find((o) => o.lines.length === (args.items as unknown[]).length && o.lines.every((l) => (args.items as { dish_id: string; quantity: number }[]).some((i) => i.dish_id === l.dishId && i.quantity === l.quantity)));
      if (chosen?.budgetPaise !== undefined) c.maxPaise = chosen.budgetPaise;
    }
    if (['add_to_cart', 'update_cart_item', 'set_cart'].includes(call.name)) {
      args.max_total = c.maxPaise !== undefined && !c.perItem ? c.maxPaise / 100 : null;
      args.diet = c.diet ?? 'nonveg';
      args.exclude_allergens = c.allergens ?? [];
    }
    return args;
  }

  async callTool(call: ToolCall): Promise<ToolOutcome> {
    const args = this.withLimits(call);
    const entry: TraceEntry = { id: randomUUID(), tool: call.name, input: redact(args), summary: '', status: 'running', durationMs: 0 };
    this.trace.push(entry);
    this.emit({ type: 'tool', entry: { ...entry } });
    const started = performance.now();
    let data: Record<string, unknown>;
    let ok = false;
    try {
      const r = await this.client.callTool({ name: call.name, arguments: args });
      ok = !r.isError;
      const text = (r.content as { type: string; text?: string }[]).find((b) => b.type === 'text')?.text ?? '';
      data = (r.structuredContent as Record<string, unknown> | undefined) ?? parseObject(text);
      if (!ok && !data.error) data = { error: { code: 'VALIDATION_ERROR', message: text.slice(0, 300) } };
    } catch (e) {
      data = { error: { code: 'INTERNAL_ERROR', message: 'The tool did not respond.' } };
      console.error(`tool ${call.name}:`, e instanceof Error ? e.message : e);
    }
    entry.durationMs = Math.round(performance.now() - started);
    entry.status = ok ? 'ok' : 'error';
    entry.summary = summary(call.name, ok, data);
    if (ok && data.filter_journey) entry.journey = toJourney(data.filter_journey as WireJourney);
    if (ok && data.checks) entry.checks = data.checks as CheckView[];
    this.emit({ type: 'tool', entry: { ...entry } });
    if (ok) await this.absorb(call, data);
    return { call, ok, data };
  }

  /** Updates state, cards and the live cart from a successful result. */
  private async absorb(call: ToolCall, data: Record<string, unknown>): Promise<void> {
    if (['add_to_cart', 'update_cart_item', 'set_cart', 'clear_cart', 'view_cart'].includes(call.name)) {
      this.cart = await viewCart(this.db, { kind: 'personal', profile: this.profile });
      this.noteCart();
      this.emit({ type: 'cart', cart: this.cart });
      if (call.name === 'add_to_cart') delete this.state.pendingQuantity;
    }
    if (call.name === 'explore_meal') {
      const view = toWhatIf(data as unknown as WireExplore);
      this.exploredNow = true;
      this.state.options = rememberOptions(view);
      [view.current, ...view.options].forEach((m) => { if (!m) return; this.amounts.add(m.totalPaise / 100); m.lines.forEach((l) => { this.known.add(l.dish.id); this.amounts.add(l.dish.pricePaise / 100).add(l.lineTotalPaise / 100); }); });
      view.options.forEach((o) => { if (o.change) this.amounts.add(Math.abs(o.change.pricePaise) / 100); });
      if (view.goals.budgetPaise) this.amounts.add(view.goals.budgetPaise / 100);
      [...view.notes, ...view.options.flatMap((o) => o.why)].forEach((n) => { for (const a of amountsIn(n)) this.amounts.add(a); });
      this.card({ type: 'whatif', whatIf: view });
    }
    if (call.name === 'search_dishes' || call.name === 'search_restaurants') {
      const found = call.name === 'search_dishes' ? (data.dishes as WireDish[]) : (data.restaurants as { matching_dishes: WireDish[] }[]).flatMap((r) => r.matching_dishes);
      const none = data.no_match as { reasons: string[]; alternatives: WireDish[] } | undefined;
      this.show(none ? 'Safe alternatives' : 'Top matches', none ? none.alternatives : found.slice(0, 6));
      none?.alternatives.forEach((d) => this.onlyOffered.add(d.dish_id));
      // Prices quoted in the reasons come from the catalogue, so the model may repeat them.
      none?.reasons.forEach((r) => { for (const a of amountsIn(r)) this.amounts.add(a); });
      found.forEach((d) => this.onlyOffered.delete(d.dish_id));
      const a = call.args;
      this.state.topic = { ...(typeof a.query === 'string' && a.query ? { query: a.query } : {}), ...(typeof a.cuisine === 'string' ? { cuisine: a.cuisine } : {}), ...(typeof a.meal === 'string' ? { meal: a.meal as NonNullable<ConversationState['topic']>['meal'] } : {}), ...(a.light === true ? { light: true } : {}) };
    }
    if (call.name === 'get_menu') this.remember((data.dishes as (WireDish & { suitable: boolean })[]).filter((d) => d.suitable));
    if (call.name === 'get_recommendations') {
      const usual = data.usual as WireDish[];
      // Without a usual these are only ideas. Nobody asked for them, so the user has to pick one first.
      if (!usual.length) (data.suggestions as WireDish[]).forEach((d) => this.onlyOffered.add(d.dish_id));
      this.show(usual.length ? 'Your usual' : `${String(data.time_of_day)} ideas`, usual.length ? usual : (data.suggestions as WireDish[]));
    }
    if (call.name === 'preview_order') {
      const { confirmation_id: id, second_confirmation_reasons: reasons, expires_at: expiresAt, delivery_address: address, checks } = data as { confirmation_id: string; second_confirmation_reasons: string[]; expires_at: string; delivery_address: string; checks: CheckView[] };
      this.state.awaiting = { kind: 'confirm_order', stage: 'first', confirmationId: id, totalPaise: this.cart.totalPaise };
      this.card({ type: 'preview', stage: 'first', preview: { expiresAt, address, cart: this.cart, requiresSecondConfirmation: reasons.length > 0, secondConfirmationReasons: reasons, checks } });
      this.say(say.preview(this.state.language, this.cart, reasons));
    }
    if (call.name === 'track_order' || call.name === 'cancel_order') {
      const order = await getOrder(this.db, this.profile.id, String(data.order_id));
      this.state.lastOrderId = order.id;
      this.amounts.add(order.totalPaise / 100);
      if (call.name === 'track_order' && asksToCancel(this.message)) return;
      this.card({ type: 'order', order });
      this.say(call.name === 'track_order' ? say.status(this.state.language, order) : say.cancelled(this.state.language, order));
    }
  }

  private card(card: StoredCard): void { this.cards.push(card); this.emit({ type: 'card', card }); }
  private remember(dishes: WireDish[]): void { dishes.forEach((d) => { this.known.add(d.dish_id); this.amounts.add(d.price); }); }
  private show(title: string, dishes: WireDish[]): void {
    this.remember(dishes);
    if (!dishes.length) return;
    this.state.shown = dishes.map((d) => ({ id: d.dish_id, name: d.name, restaurantName: d.restaurant_name, pricePaise: Math.round(d.price * 100), spiceLevel: d.spice_level }));
    this.card({ type: 'dishes', title, dishes: dishes.map(toView) });
  }

  /** What the model sees of a result: compact, without confirmation ids or restaurant descriptions. */
  private forModel(o: ToolOutcome): string {
    if (!o.ok) return JSON.stringify({ error: { code: (o.data.error as { code: string }).code, message: (o.data.error as { message: string }).message } });
    const d = o.data;
    const none = d.no_match as { reasons: string[]; alternative_note: string; alternatives: WireDish[] } | undefined;
    const noMatch = none ? { no_match: { reasons: none.reasons, note: none.alternative_note, alternatives: none.alternatives.map(dishLine) } } : {};
    const warnings = (d.warnings as string[] | undefined)?.length ? { warnings: d.warnings } : {};
    switch (o.call.name) {
      case 'search_dishes': return JSON.stringify({ dishes: (d.dishes as WireDish[]).slice(0, 6).map(dishLine), total: d.total, ...noMatch, ...warnings });
      case 'search_restaurants': return JSON.stringify({ restaurants: (d.restaurants as { restaurant_id: string; name: string; cuisine: string; rating: number; matching_dishes: WireDish[] }[]).slice(0, 5).map((r) => ({ id: r.restaurant_id, name: r.name, cuisine: r.cuisine, rating: r.rating, dishes: r.matching_dishes.map(dishLine) })), total: d.total, ...noMatch, ...warnings });
      case 'get_menu': return JSON.stringify({ restaurant: (d.restaurant as { name: string }).name, dishes: (d.dishes as (WireDish & { suitable: boolean })[]).filter((x) => x.suitable).map(dishLine), unsuitable_count: d.unsuitable_count, ...warnings });
      case 'get_recommendations': return JSON.stringify({ time_of_day: d.time_of_day, usual: (d.usual as WireDish[]).map(dishLine), unavailable_usual: d.unavailable_usual, suggestions: (d.suggestions as WireDish[]).map(dishLine) });
      case 'preview_order': return JSON.stringify({ shown_to_user: true, total: d.total });
      case 'explore_meal': return JSON.stringify({ shown_to_user: true, question: d.question, options: (this.state.options ?? []).map((x, i) => `${i + 1}. ${x.label}: ${x.names} from ${x.restaurantName}, ₹${x.totalPaise / 100}`), notes: d.notes });
      case 'track_order': return JSON.stringify({ order_id: d.order_id, status: d.status, cancellable: d.cancellable });
      default: return JSON.stringify({ restaurant: (d.restaurant as { name?: string } | null)?.name ?? null, items: (d.items as { dish_id: string; name: string; quantity: number; line_total: number }[]).map((i) => `${i.dish_id} ${i.name} x${i.quantity} ₹${i.line_total}`), total: d.total, budget: d.budget, ...warnings });
    }
  }

  /** Used when the model called tools but ended without saying anything. */
  private summarise(outcomes: ToolOutcome[]): string {
    const l = this.state.language;
    const last = outcomes.at(-1)!;
    if (!last.ok) return say.problem(l, (last.data.error as { message: string }).message);
    const none = last.data.no_match as { reasons: string[]; alternatives: unknown[]; alternative_note: string } | undefined;
    if (none) return say.noMatch(l, none.reasons, none.alternatives.length > 0, none.alternative_note);
    if (last.call.name === 'explore_meal') return say.explored(l, this.state.options ?? [], last.data.notes as string[]);
    const top = this.state.shown[0];
    return this.cart.items.length ? say.cart(l, this.cart) : top ? say.found(l, this.state.shown.length, top.name, '') : say.clarify(l);
  }

  /** Last line of defence against made-up claims in model text. */
  private checkClaims(): void {
    if (/\b(order (is|has been|was) (placed|confirmed)|i(?:'ve| have) (placed|ordered)|order (ho gaya|place ho gaya|kar diya))\b/i.test(this.text)) this.say(say.notOrdered(this.state.language));
    const c = this.state.constraints;
    [c.maxPaise, this.profile.defaultBudgetPaise ?? undefined].forEach((p) => { if (p) this.amounts.add(p / 100); });
    for (const m of this.message.matchAll(/\d[\d,]*/g)) this.amounts.add(Number(m[0].replaceAll(',', '')));
    const quoted = amountsIn(this.text);
    if (quoted.some((q) => !this.amounts.has(q))) this.say(say.livePrices(this.state.language));
  }

  /** The only path to place_order: a clear yes to the preview shown in the previous reply. */
  async placeApproved(a: NonNullable<ConversationState['awaiting']>): Promise<void> {
    const l = this.state.language;
    const o = await this.callTool({ id: 'approved', name: 'place_order', args: { confirmation_id: a.confirmationId, ...(a.stage === 'second' ? { second_confirmation_id: a.secondConfirmationId } : {}) } });
    if (o.ok) {
      const order: OrderView = await getOrder(this.db, this.profile.id, String(o.data.order_id));
      // A finished order ends the request; allergies and diet stated earlier still apply.
      this.state.constraints = { ...(this.state.constraints.diet ? { diet: this.state.constraints.diet } : {}), ...(this.state.constraints.allergens ? { allergens: this.state.constraints.allergens } : {}) };
      this.state.shown = []; delete this.state.options; delete this.state.topic; delete this.state.pendingQuantity;
      this.state.lastOrderId = order.id;
      this.cart = await viewCart(this.db, { kind: 'personal', profile: this.profile });
      this.emit({ type: 'cart', cart: this.cart });
      this.card({ type: 'order', order });
      this.say(say.placed(l, order));
      return;
    }
    const e = o.data.error as { code: string; message: string; second_confirmation_id?: string; reasons?: string[]; expires_at?: string };
    if (e.code === 'SECOND_CONFIRMATION_REQUIRED' && e.second_confirmation_id) {
      this.state.awaiting = { ...a, stage: 'second', secondConfirmationId: e.second_confirmation_id };
      this.card({ type: 'preview', stage: 'second', preview: { expiresAt: e.expires_at ?? '', address: this.profile.address, cart: this.cart, requiresSecondConfirmation: true, secondConfirmationReasons: e.reasons ?? [], checks: [] } });
      this.say(say.second(l, a.totalPaise, e.reasons ?? []));
      return;
    }
    this.say(say.problem(l, e.message));
    if (['CONFIRMATION_STALE', 'CONFIRMATION_EXPIRED'].includes(e.code) && this.cart.items.length) await this.callTool({ id: 'again', name: 'preview_order', args: {} });
  }

  awaitingStage(): 'first' | 'second' | null { return this.state.awaiting?.stage ?? null; }

  suggestions(): string[] {
    const hinglish = this.state.language !== 'en';
    if (this.state.awaiting) return hinglish ? ['Haan, order kar do', 'Isko do kar do', 'Nahi, ruko'] : ['Yes, place the order', 'Make it two', 'No, wait'];
    if (this.cards.some((c) => c.type === 'order')) return hinglish ? ['Mera order kahan hai?', 'Kuch meetha chahiye'] : ['Where is my order?', 'Find me a dessert'];
    if (this.cards.some((c) => c.type === 'whatif' && c.whatIf.options.length)) return hinglish ? ['Pehla option lagao', 'Isse sasta?', 'Checkout karo'] : ['Use the first option', 'What if it came 10 minutes earlier?', 'Checkout'];
    if (this.cards.some((c) => c.type === 'dishes')) return hinglish ? ['Pehla wala order karo', 'Kuch sasta dikhao', 'Kam spicy'] : ['Order the first one', 'Anything cheaper?', 'Something less spicy'];
    return hinglish ? ['Kuch spicy chahiye 250 ke andar', 'Kuch light khana hai'] : ['Something spicy under ₹300', 'A light lunch', 'Order my usual'];
  }
}

type WireJourney = Omit<Journey, 'closedRestaurants'> & { closed_restaurants: number };
const toJourney = ({ closed_restaurants: closedRestaurants, ...j }: WireJourney): Journey => ({ ...j, closedRestaurants });
const like = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

function parseObject(s: string): Record<string, unknown> { try { const v: unknown = JSON.parse(s); return v && typeof v === 'object' ? (v as Record<string, unknown>) : {}; } catch { return {}; } }
/** Trace entries are shown in the UI, so one-time ids are masked. */
const redact = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).map(([k, v]) => [k, /confirmation_id|token/.test(k) ? '••••••' : v]));

function summary(tool: string, ok: boolean, d: Record<string, unknown>): string {
  if (!ok) { const e = d.error as { code: string; message: string }; return `${e.code}: ${e.message}`; }
  const none = d.no_match as { reasons: string[]; alternatives: unknown[] } | undefined;
  if (none) return `No match. ${none.reasons.join(' ')} ${none.alternatives.length} safe alternatives.`;
  switch (tool) {
    case 'search_dishes': return `${String(d.total)} dishes match`;
    case 'search_restaurants': return `${String(d.total)} restaurants match`;
    case 'get_menu': return `${(d.dishes as unknown[]).length} dishes, ${String(d.unsuitable_count)} unsuitable`;
    case 'explore_meal': return `${(d.options as unknown[]).length} other ways to make this meal`;
    case 'get_recommendations': return `${(d.usual as unknown[]).length} usual, ${(d.suggestions as unknown[]).length} ideas for ${String(d.time_of_day).toLowerCase()}`;
    case 'preview_order': return `Total ₹${String(d.total)}, waiting for approval`;
    case 'place_order': case 'track_order': case 'cancel_order': return `${String(d.order_id)} is ${String(d.status)}`;
    default: return `${String(d.item_count)} items, ₹${String(d.total)}`;
  }
}
