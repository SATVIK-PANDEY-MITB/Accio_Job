import { extractFacts, matchesTerms, understandQuery, type QueryIntent } from '../commerce/lexicon.ts';
import type { Engine, EngineReply, ToolOutcome, TurnContext } from './llm.ts';
import { say } from './replies.ts';

/**
 * Offline engine: a small intent parser that picks the same MCP tools an LLM would.
 * It keeps Genie usable without an API key and during provider outages. It is not an LLM and is reported separately.
 */
export const rulesEngine: Engine = {
  label: 'rules', model: 'rules',
  async reply({ context, onText }) {
    const step = plan(context);
    if (step.text) onText(step.text);
    return { text: step.text ?? '', calls: (step.calls ?? []).map((c, i) => ({ id: `r${context.outcomes.length}_${i}`, ...c })), usage: { inputTokens: 0, outputTokens: 0, llmCalls: 0 } } satisfies EngineReply;
  },
};

interface Step { text?: string; calls?: { name: string; args: Record<string, unknown> }[] }
interface FoundDish { dish_id: string; name: string; price: number; spice_level: number; restaurant_name: string; restaurant_id: string; reason?: string }
const call = (name: string, args: Record<string, unknown> = {}): Step => ({ calls: [{ name, args }] });

const ORDINALS: [RegExp, number][] = [[/\b(first|1st|pehla|pehli|pehle wala|option 1|number 1)\b|पहला/, 0], [/\b(second|2nd|dusra|doosra|dusri|option 2|number 2)\b|दूसरा/, 1], [/\b(third|3rd|teesra|tisra|option 3|number 3)\b|तीसरा/, 2], [/\b(fourth|4th|chautha|option 4|number 4)\b/, 3], [/\blast one\b/, -1]];

function plan(c: TurnContext): Step {
  const t = c.message.toLowerCase();
  const l = c.state.language;
  const last = c.outcomes.at(-1);
  if (last) return followUp(c, last, t);

  const intent = understandQuery(c.message);
  if (/\b(where|track|status|kahan|kaha|kab tak|kab aa|kitni der)\b.*\b(order|food|khana|delivery|aayega|aaega|hai|it)\b|\border (status|kahan|kaha)\b|ऑर्डर कहाँ|कहाँ है/.test(t)) return call('track_order');
  if (/\bcancel|radd\b|रद्द/.test(t)) return call('track_order');
  if (/\b(clear|empty|khali)\b.*\bcart\b|\bcart\b.*\b(clear|empty|khali)\b|\bstart over\b/.test(t)) return call('clear_cart');
  if (/\b(usual|hamesha wala|wahi wala|same as last time|last order again|repeat (my )?(last )?order|favou?rite)\b/.test(t)) return call('get_recommendations');
  if (/\b(show|view|see|what'?s in|kya hai)\b.*\bcart\b|\bcart (me|mein) kya\b|^(my )?cart$/.test(t)) return call('view_cart');

  const chosen = pickOption(c, t);
  if (chosen) return call('set_cart', { items: chosen.lines.map((x) => ({ dish_id: x.dishId, quantity: x.quantity })) });
  // Arguments such as the new budget are worked out from the same words by the caller (`exploreLimits`).
  if (c.cart.items.length && asksAboutMeal(c, t)) return call('explore_meal', { ...(/\b(different|another|other|dusr[aie]) (restaurant|kitchen|place)\b/.test(t) ? { kitchen: 'other' } : {}), ...(intent.cuisine ? { cuisine: intent.cuisine } : {}) });

  const line = c.cart.items.find((i) => intent.terms.some((w) => matchesTerms([w], i.name))) ?? (c.cart.items.length === 1 ? c.cart.items[0] : undefined);
  if (/\b(remove|delete|hata|hatao|nikal|nikaal|drop)\b/.test(t) && c.cart.items.length) return line ? call('update_cart_item', { dish_id: line.dishId, quantity: 0 }) : { text: say.whichDish(l, c.cart.items.map((i) => i.name)) };
  if (/\b(swap|replace|badal|badlo|instead of|exchange)\b/.test(t) && c.cart.items.length) {
    if (!line) return { text: say.whichDish(l, c.cart.items.map((i) => i.name)) };
    const target = understandQuery(t.split(/\b(?:for|with|to|by|se)\b/).slice(1).join(' '));
    return call('search_dishes', { ...topicArgs(target, target.terms.join(' ')), ...(c.facts.lessSpicy ? { max_spice: Math.max(0, Math.min(2, line.spiceLevel - 1)) } : {}), ...(c.facts.cheaper ? { max_price: line.unitPricePaise / 100 - 1 } : {}), limit: 6 });
  }

  const picked = pickShown(c, t, intent);
  if (picked) return call('add_to_cart', { dish_id: picked, quantity: c.facts.quantity ?? c.state.pendingQuantity ?? 1, replace_cart: true });
  if (c.facts.quantity && !hasTopic(intent)) {
    if (line) return call('update_cart_item', { dish_id: line.dishId, quantity: c.facts.quantity });
    return { text: say.whichDish(l, (c.cart.items.length ? c.cart.items : c.state.shown).slice(0, 4).map((i) => i.name)) };
  }
  if (/\b(checkout|check out|place (the |my |an )?order|order (it|this|now|kar do|kardo)|confirm|pay)\b/.test(t) && c.cart.items.length && !hasTopic(intent)) return call('preview_order');

  if (c.facts.cheaper && !hasTopic(intent) && (c.state.shown.length || c.cart.items.length)) {
    const ref = c.cart.items.length ? Math.min(...c.cart.items.map((i) => i.unitPricePaise)) : Math.min(...c.state.shown.map((s) => s.pricePaise));
    return call('search_dishes', { ...stateTopic(c), max_price: Math.max(1, ref / 100 - 1), sort: 'price', limit: 6 });
  }
  if (hasTopic(intent)) return call('search_dishes', { ...topicArgs(intent, intent.terms.join(' ')), ...sortFor(c), limit: 6 });
  // New limits with no new dish refine the previous request, or stand alone ("something spicy under 300").
  const f = c.facts.constraints;
  if (Object.keys(f).length || c.facts.faster || c.facts.cheaper || c.facts.clears.length) return call('search_dishes', { ...stateTopic(c), ...sortFor(c), limit: 6 });
  if (/^(hi|hello|hey|namaste|namaskar|good (morning|evening|afternoon))\b/.test(t)) return { text: say.hello(l) };
  if (/\b(suggest|recommend|what should i|kya khau|kya khaun|surprise)\b/.test(t)) return call('get_recommendations');
  return { text: say.clarify(l) };
}

const asksAboutMeal = (c: TurnContext, t: string) => c.facts.exploring || c.facts.addOn !== undefined || c.facts.budgetByPaise !== undefined || c.facts.minutesEarlier !== undefined
  || (/\b(meal|plate|thali|whole (?:thing|order)|everything)\b/.test(t) && (c.facts.cheaper || c.facts.faster || c.facts.quantity !== undefined || c.facts.constraints.maxPaise !== undefined || c.facts.lessSpicy))
  || (c.cart.items.length > 1 && c.facts.quantity !== undefined && /\b(people|persons?|log|logon)\b/.test(t));
/** "use the first option", "apply the fastest" after a what-if. */
function pickOption(c: TurnContext, t: string) {
  const options = c.state.options ?? [];
  if (!options.length || !/\b(option|apply|use|lagao|laga do|go with|take)\b/.test(t)) return undefined;
  const named = options.find((o) => (/\b(value|cheap(?:er|est)?|sasta)\b/.test(t) && /value/i.test(o.label)) || (/\bfast(?:er|est)?\b/.test(t) && /fastest/i.test(o.label)) || (/\brated\b/.test(t) && /rated/i.test(o.label)));
  if (named) return named;
  const n = ORDINALS.find(([re]) => re.test(t))?.[1];
  return n === undefined ? undefined : options.at(n);
}

const hasTopic = (i: QueryIntent) => i.terms.length > 0 || !!i.craving || !!i.cuisine || !!i.meal || !!i.light;
const topicArgs = (i: QueryIntent, query: string) => ({ ...(query ? { query } : {}), ...(i.cuisine ? { cuisine: i.cuisine } : {}), ...(i.meal ? { meal: i.meal } : {}), ...(i.cravingWords ? { query: `${query} ${i.cravingWords}`.trim() } : {}), ...(i.light ? { light: true } : {}) });
const stateTopic = (c: TurnContext) => ({ ...c.state.topic });
const sortFor = (c: TurnContext) => (c.facts.faster ? { sort: 'eta' } : c.facts.cheaper ? { sort: 'price' } : {});

function pickShown(c: TurnContext, t: string, intent: QueryIntent): string | undefined {
  if (!c.state.shown.length) return undefined;
  for (const [re, i] of ORDINALS) if (re.test(t)) return c.state.shown.at(i)?.id;
  const wantsOrder = /\b(order|add|take|want|get|chahiye|le lo|de do|mangwa|yes|that|this)\b/.test(t);
  const named = intent.terms.length ? c.state.shown.filter((s) => matchesTerms(intent.terms, `${s.name} ${s.restaurantName}`)) : [];
  if (named.length && wantsOrder) return named[0]!.id;
  if (c.state.shown.length === 1 && /\b(order|add|take|get) (it|this|that)\b|\bye wala\b/.test(t)) return c.state.shown[0]!.id;
  return undefined;
}

/** Decides what to do with a tool result. Previews, tracking and cancellations are phrased by the caller. */
function followUp(c: TurnContext, last: ToolOutcome, t: string): Step {
  const l = c.state.language;
  const { name } = last.call;
  if (!last.ok) return { text: say.problem(l, String((last.data.error as { message?: string } | undefined)?.message ?? '')) };
  if (name === 'track_order' && /\bcancel|radd\b|रद्द/.test(t)) return last.data.status === 'CANCELLED' || last.data.status === 'DELIVERED' ? { text: say.noActiveOrder(l) } : call('cancel_order', { order_id: last.data.order_id });
  if (name === 'explore_meal') return { text: say.explored(l, c.state.options ?? [], last.data.notes as string[]) };
  if (name === 'add_to_cart' || name === 'update_cart_item' || name === 'set_cart') return Array.isArray(last.data.items) && last.data.items.length ? call('preview_order') : { text: say.cleared(l) };
  if (name === 'clear_cart') return { text: say.cleared(l) };
  if (name === 'view_cart') return { text: say.cart(l, c.cart) };

  if (name === 'get_recommendations') {
    const usual = last.data.usual as FoundDish[];
    const ideas = last.data.suggestions as FoundDish[];
    if (/usual|wahi|hamesha|last time|repeat|favou?rite/.test(t)) return usual[0] ? call('add_to_cart', { dish_id: usual[0].dish_id, quantity: c.facts.quantity ?? 1, replace_cart: true }) : { text: say.noUsual(l) };
    const best = usual[0] ?? ideas[0];
    return { text: best ? say.found(l, usual.length + ideas.length, best.name, best.reason ?? '') : say.clarify(l) };
  }

  const dishes = (last.data.dishes ?? []) as FoundDish[];
  const none = last.data.no_match as { reasons: string[]; alternatives: FoundDish[]; alternative_note: string } | undefined;
  if (none) return { text: say.noMatch(l, none.reasons, none.alternatives.length > 0, none.alternative_note) };
  const top = dishes[0];
  if (!top) return { text: say.clarify(l) };
  if (/\b(swap|replace|badal|badlo|instead of|exchange)\b/.test(t) && c.cart.items.length) {
    const intent = understandQuery(c.message);
    const line = c.cart.items.find((i) => intent.terms.some((w) => matchesTerms([w], i.name))) ?? c.cart.items[0]!;
    const sameKitchen = dishes.find((d) => d.restaurant_id === c.cart.restaurant?.id && d.dish_id !== line.dishId);
    if (c.cart.items.length > 1 && !sameKitchen) return { text: say.found(l, dishes.length, top.name, top.reason ?? '') };
    return call('add_to_cart', { dish_id: (sameKitchen ?? top).dish_id, replace_dish_id: line.dishId });
  }
  const orderVerb = /\b(order|mangwa|mangwao|mangao|bhej|get me|buy|book)\b|मंगवा/.test(t);
  const specific = extractFacts(c.message).quantity !== undefined && understandQuery(c.message).terms.length > 0;
  if ((orderVerb || specific) && !c.facts.cheaper) return call('add_to_cart', { dish_id: top.dish_id, quantity: c.facts.quantity ?? 1, replace_cart: true });
  return { text: say.found(l, dishes.length, top.name, top.reason ?? '') };
}
