import express, { type ErrorRequestHandler, type Express, type Request, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CUISINES, DIETS, MEALS, type Profile } from '../../shared/types.ts';
import { deleteAccount, exportData } from './auth/privacy.ts';
import * as U from './auth/users.ts';
import { addToCart, clearCart, replaceCart, setQuantity, snapshot, undoCart, viewCart, type CartOwner } from './commerce/cart.ts';
import { placeOrder, previewOrder, type PlaceResult } from './commerce/checkout.ts';
import { listCravings } from './commerce/cravings.ts';
import { normalizeAllergens, normalizeCity } from './commerce/lexicon.ts';
import { cancelOrder, forgetMemory, getOrder, listMemories, listOrders, rateOrder } from './commerce/orders.ts';
import { substitutes, whatIf } from './commerce/plan.ts';
import { recommend } from './commerce/recommend.ts';
import { deleteSavedMeal, discoverSections, listSavedMeals, reorderCheck, resetTaste, SaveMealInput, saveMeal, showcase, surprise, tasteProfile } from './commerce/saved.ts';
import { getMenu, listRestaurants, searchDishes } from './commerce/search.ts';
import type { Config } from './config.ts';
import type { Db } from './db/client.ts';
import { AppError, toAppError } from './errors.ts';
import { subscribe, type LiveEvent } from './events.ts';
import * as G from './groups/service.ts';
import { authenticate, bearer, cookie, openSse, sameOrigin, SESSION_COOKIE, withUser } from './http.ts';
import { createMcpEndpoint } from './mcp/server.ts';
import type { Genie } from './agent/genie.ts';

const page = { limit: z.coerce.number().int().min(1).max(100).default(20), offset: z.coerce.number().int().min(0).default(0) };
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const cityParam = z.string().max(60).transform((v, ctx) => { const c = normalizeCity(v); if (!c) { ctx.addIssue({ code: 'custom', message: 'Unknown city.' }); return z.NEVER; } return c; });
const RestaurantQuery = z.object({ city: cityParam.optional(), cuisine: z.enum(CUISINES).optional(), min_rating: z.coerce.number().min(0).max(5).optional(), q: z.string().max(100).optional(), open_only: flag.optional(), sort: z.enum(['rating', 'distance', 'price']).optional(), ...page });
const rupees = z.coerce.number().min(0).max(1_000_000).transform((r) => Math.round(r * 100));
const DishQuery = z.object({
  q: z.string().max(200).optional(), city: cityParam.optional(), cuisine: z.enum(CUISINES).optional(), meal: z.enum(MEALS).optional(), diet: z.enum(DIETS).optional(), exclude_allergens: z.string().max(300).transform((s) => s.split(',')).optional(),
  jain_friendly: flag.optional(), min_price: rupees.optional(), max_price: rupees.optional(), min_spice: z.coerce.number().int().min(0).max(5).optional(), max_spice: z.coerce.number().int().min(0).max(5).optional(),
  min_rating: z.coerce.number().min(0).max(5).optional(), max_eta: z.coerce.number().int().positive().max(240).optional(), include_closed: flag.optional(), craving: z.string().max(20).optional(), sort: z.enum(['relevance', 'price', 'rating', 'eta']).optional(), ...page,
});
const AddBody = z.object({ dishId: z.string().max(20), quantity: z.number().int().optional(), replaceCart: z.boolean().optional(), replaceDishId: z.string().max(20).optional() });
const QuantityBody = z.object({ quantity: z.number().int().min(0) });
const LinesBody = z.object({ lines: z.array(z.object({ dishId: z.string().max(20), quantity: z.number().int() })).max(30), expectedVersion: z.number().int().optional(), budget: z.number().positive().max(1_000_000).optional() });
const GoalsBody = z.object({
  budgetPaise: z.number().int().positive().max(100_000_000), people: z.number().int().min(1).max(50), maxEtaMinutes: z.number().int().positive().max(240), minSpice: z.number().int().min(0).max(5), maxSpice: z.number().int().min(0).max(5), minRating: z.number().min(0).max(5),
  cuisine: z.enum(CUISINES), scope: z.enum(['any', 'same', 'other']), add: z.enum(['any', 'side', 'sweet']), addMaxPaise: z.number().int().positive(),
}).partial();
const FeedbackBody = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(500).optional() });
const PlaceBody = z.object({ confirmationId: z.string().max(200).optional(), secondConfirmationId: z.string().max(200).optional() });
const ChatLimitsBody = z.object({ maxPaise: z.number().int().positive().max(100_000_000).nullable(), maxEtaMinutes: z.number().int().positive().max(240).nullable(), spice: z.enum(['mild', 'spicy']).nullable(), minRating: z.number().min(0).max(5).nullable() }).partial();
const param = (req: Request, name: string): string => String(req.params[name] ?? '');
const placeResponse = (r: PlaceResult) => (r.placed ? { placed: true, order: r.order } : { placed: false, secondConfirmationId: r.secondConfirmationId, reasons: r.reasons, totalPaise: r.totalPaise });

export interface AppDeps { db: Db; config: Config; genie?: Genie }

export function createApp({ db, config, genie }: AppDeps): Express {
  const app = express();
  const origins = [config.PUBLIC_URL, ...config.CORS_ORIGINS.split(',')].map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
  const isProd = config.NODE_ENV === 'production';
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'img-src': ["'self'", 'data:'], 'style-src': ["'self'", "'unsafe-inline'"], 'upgrade-insecure-requests': isProd ? [] : null } }, strictTransportSecurity: isProd }));

  const limiter = (windowMs: number, limit: number, key: (req: Request) => string | undefined = () => undefined) => rateLimit({ windowMs, limit, keyGenerator: (req) => key(req) ?? ipKeyGenerator(req.ip ?? ''), standardHeaders: 'draft-8', legacyHeaders: false, skip: () => !config.RATE_LIMIT_ENABLED, handler: () => { throw new AppError('RATE_LIMITED', 'Too many requests. Please wait a moment and try again.'); } });
  // For the platform's frequent checks: no database call, so a serverless database can sleep.
  app.get('/api/live', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/api/health', async (_req, res) => {
    try { await db.execute(sql`select 1`); res.json({ status: 'ok', database: 'ok', engine: genie?.engineLabel ?? 'none' }); } catch { res.status(503).json({ status: 'degraded', database: 'unreachable' }); }
  });

  // --- MCP: authorised only by the bearer header, so any origin may call it. ---
  const mcp = createMcpEndpoint(db, { confirmationTtlSeconds: config.CONFIRMATION_TTL_SECONDS });
  app.use('/mcp', (req, res, next) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID', 'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate' });
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    next();
  }, limiter(60_000, 600), express.json({ limit: '256kb' }));
  app.all('/mcp', async (req, res) => {
    const token = bearer(req);
    const hit = token ? await U.userForToken(db, token) : null;
    if (!hit) { res.status(401).set('WWW-Authenticate', 'Bearer realm="twiggy-genie", error="invalid_token"').json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing, expired or revoked bearer token.' } }); return; }
    const authed = Object.assign(req, { auth: { token: token!, clientId: hit.profile.id, scopes: [], extra: { profile: hit.profile } } });
    await mcp(authed, res, req.body);
  });

  app.use('/api', limiter(60_000, 600), express.json({ limit: '64kb' }), sameOrigin(() => origins));
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && origins.includes(origin)) res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', Vary: 'Origin' });
    if (req.method === 'OPTIONS') { res.status(204).end(); return; }
    next();
  });

  // --- Evaluation contract ---
  app.post('/api/eval/token', limiter(60_000, 120), async (req, res) => { res.json(await U.createEvalToken(db, U.EvalTokenInput.parse(req.body))); });

  // --- Accounts ---
  const setSession = async (res: Response, userId: string) => { res.cookie(SESSION_COOKIE, await U.createSession(db, userId), { httpOnly: true, sameSite: 'lax', secure: isProd, path: '/', maxAge: U.SESSION_DAYS * 86_400_000 }); };
  const authLimit = limiter(15 * 60_000, 30);
  app.post('/api/auth/signup', authLimit, async (req, res) => { const p = await U.signup(db, U.SignupInput.parse(req.body)); await setSession(res, p.id); res.status(201).json(p); });
  app.post('/api/auth/login', authLimit, async (req, res) => { const p = await U.login(db, U.LoginInput.parse(req.body)); await setSession(res, p.id); res.json(p); });
  app.post('/api/auth/guest', authLimit, async (_req, res) => { const p = await U.createGuest(db); await setSession(res, p.id); res.status(201).json(p); });
  app.post('/api/auth/logout', async (req, res) => { const s = cookie(req, SESSION_COOKIE); if (s) await U.endSession(db, s); res.clearCookie(SESSION_COOKIE, { path: '/' }).status(204).end(); });
  app.get('/api/me', async (req, res) => { res.json((await authenticate(db, req))?.profile ?? null); });
  app.get('/api/me/export', withUser(db, async (_q, res, { profile }) => { res.set({ 'Content-Disposition': 'attachment; filename="twiggy-genie-data.json"', 'Cache-Control': 'no-store' }); return exportData(db, profile); }, { sessionOnly: true }));
  app.delete('/api/me', authLimit, withUser(db, async (req, res, { profile }) => {
    await deleteAccount(db, profile, z.object({ password: z.string().max(200).optional() }).parse(req.body ?? {}).password);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }, { sessionOnly: true }));
  app.patch('/api/profile', withUser(db, async (req, _res, { profile }) => U.updateProfile(db, profile, U.ProfileInput.parse(req.body)), { sessionOnly: true }));

  app.get('/api/tokens', withUser(db, async (_q, _s, { profile }) => U.listTokens(db, profile.id), { sessionOnly: true }));
  app.post('/api/tokens', withUser(db, async (req, res, { profile }) => { const { label } = z.object({ label: z.string().trim().min(1).max(60) }).parse(req.body); res.status(201); return U.issueToken(db, profile.id, { label, kind: 'user' }); }, { sessionOnly: true }));
  app.delete('/api/tokens/:id', withUser(db, async (req, _s, { profile }) => U.revokeToken(db, profile.id, z.uuid().parse(param(req, 'id'))), { sessionOnly: true }));

  app.get('/api/memories', withUser(db, async (_q, _s, { profile }) => listMemories(db, profile.id)));
  app.delete('/api/memories', withUser(db, async (req, _s, { profile }) => forgetMemory(db, profile.id, z.object({ kind: z.enum(['cuisine', 'dish', 'restaurant']), key: z.string().max(60) }).optional().parse(Object.keys(req.query).length ? req.query : undefined))));

  // --- Catalogue ---
  app.get('/api/restaurants', withUser(db, async (req, _s, { profile }) => { const q = RestaurantQuery.parse(req.query); return listRestaurants(db, profile, { ...q, minRating: q.min_rating, openOnly: q.open_only }); }));
  app.get('/api/restaurants/:id', withUser(db, async (req, _s, { profile }) => getMenu(db, profile, param(req, 'id'))));
  app.get('/api/dishes', withUser(db, async (req, _s, { profile }) => {
    const q = DishQuery.parse(req.query);
    const a = normalizeAllergens(q.exclude_allergens ?? []);
    return searchDishes(db, profile, { query: q.q, city: q.city, cuisine: q.cuisine, meal: q.meal, diet: q.jain_friendly ? 'jain' : q.diet, excludeAllergens: [...a.tracked, ...a.untracked], minPricePaise: q.min_price, maxPricePaise: q.max_price, minSpice: q.min_spice, maxSpice: q.max_spice, minRating: q.min_rating, maxEtaMinutes: q.max_eta, craving: q.craving, includeClosed: q.include_closed, sort: q.sort, limit: q.limit, offset: q.offset });
  }));
  app.get('/api/dishes/:id/substitutes', withUser(db, async (req, _s, { profile }) => substitutes(db, profile, param(req, 'id'), (await snapshot(db, { kind: 'personal', profile })).cart.constraints)));
  // How fast the demo kitchen runs, so the tracking screen can count down honestly.
  app.get('/api/simulator', (_req, res) => { res.json({ stageSeconds: config.ORDER_STAGE_SECONDS }); });
  app.get('/api/cravings', (_req, res) => { res.json(listCravings()); });
  app.get('/api/showcase', async (req, res) => { res.set('Cache-Control', 'public, max-age=120').json(await showcase(db, cityParam.default('Bengaluru').parse(req.query.city))); });
  app.get('/api/discover', withUser(db, async (_q, _s, { profile }) => discoverSections(db, profile)));
  app.get('/api/surprise', withUser(db, async (req, _s, { profile }) => surprise(db, profile, z.string().max(400).optional().parse(req.query.not)?.split(',') ?? [])));
  app.get('/api/taste', withUser(db, async (_q, _s, { profile }) => tasteProfile(db, profile)));
  app.delete('/api/taste', withUser(db, async (_q, _s, { profile }) => resetTaste(db, profile.id), { sessionOnly: true }));
  app.get('/api/recommendations', withUser(db, async (_q, _s, { profile }) => recommend(db, profile)));

  // --- Personal cart and orders ---
  const mine = (profile: Profile): CartOwner => ({ kind: 'personal', profile });
  app.get('/api/cart', withUser(db, async (_q, _s, { profile }) => viewCart(db, mine(profile))));
  app.post('/api/cart/items', withUser(db, async (req, _s, { profile }) => addToCart(db, mine(profile), AddBody.parse(req.body))));
  app.patch('/api/cart/items/:dishId', withUser(db, async (req, _s, { profile }) => setQuantity(db, mine(profile), param(req, 'dishId'), QuantityBody.parse(req.body).quantity)));
  /** Sets the whole plate at once: applying a what-if, restoring a saved plate, reordering. */
  app.put('/api/cart', withUser(db, async (req, _s, { profile }) => { const b = LinesBody.parse(req.body); return replaceCart(db, mine(profile), b.lines, { expectedVersion: b.expectedVersion, ...(b.budget === undefined ? {} : { limits: { maxTotalPaise: Math.round(b.budget * 100) } }) }); }));
  app.post('/api/cart/undo', withUser(db, async (_q, _s, { profile }) => undoCart(db, mine(profile))));
  app.post('/api/what-if', withUser(db, async (req, _s, { profile }) => { const { view, cart } = await snapshot(db, mine(profile)); return whatIf(db, profile, view, cart.constraints, GoalsBody.parse(req.body)); }));
  app.get('/api/saved-meals', withUser(db, async (_q, _s, { profile }) => listSavedMeals(db, profile)));
  app.post('/api/saved-meals', withUser(db, async (req, res, { profile }) => { res.status(201); return saveMeal(db, profile, await viewCart(db, mine(profile)), SaveMealInput.parse(req.body)); }));
  app.delete('/api/saved-meals/:id', withUser(db, async (req, _s, { profile }) => deleteSavedMeal(db, profile.id, z.uuid().parse(param(req, 'id')))));
  app.delete('/api/cart', withUser(db, async (_q, _s, { profile }) => clearCart(db, mine(profile))));
  app.post('/api/orders/preview', withUser(db, async (_q, _s, { profile }) => previewOrder(db, mine(profile), config.CONFIRMATION_TTL_SECONDS)));
  app.post('/api/orders', withUser(db, async (req, _s, { profile }) => { const b = PlaceBody.parse(req.body); return placeResponse(await placeOrder(db, mine(profile), b.confirmationId, b.secondConfirmationId)); }));
  app.get('/api/orders', withUser(db, async (_q, _s, { profile }) => listOrders(db, profile.id)));
  app.get('/api/orders/:id', withUser(db, async (req, _s, { profile }) => getOrder(db, profile.id, param(req, 'id'))));
  app.post('/api/orders/:id/cancel', withUser(db, async (req, _s, { profile }) => cancelOrder(db, profile.id, param(req, 'id'))));

  app.get('/api/orders/:id/reorder', withUser(db, async (req, _s, { profile }) => reorderCheck(db, profile, param(req, 'id'))));
  app.post('/api/orders/:id/feedback', withUser(db, async (req, _s, { profile }) => rateOrder(db, profile.id, param(req, 'id'), FeedbackBody.parse(req.body))));

  /** Live cart and order updates. Sends current state first, so a reconnect never misses anything. */
  app.get('/api/events', withUser(db, async (_q, res, { profile }) => {
    const sse = openSse(res);
    const off = subscribe(`user:${profile.id}`, (e: LiveEvent) => sse.send(e));
    sse.onClose(off);
    sse.send({ type: 'cart', data: await viewCart(db, mine(profile)) });
    for (const o of (await listOrders(db, profile.id, 3)).reverse()) sse.send({ type: 'order', data: o });
  }));

  // --- Group ordering ---
  const groupCookie = (id: string) => `tg_group_${id}`;
  const access = async (req: Request) => { const id = param(req, 'id'); const auth = await authenticate(db, req); return G.groupAccess(db, id, auth?.profile ?? null, cookie(req, groupCookie(id))); };
  const openGroup = async (req: Request) => G.groupOwner(await access(req), { mustBeOpen: true });
  app.get('/api/groups', withUser(db, async (_q, _s, { profile }) => G.myGroups(db, profile.id)));
  app.post('/api/groups', withUser(db, async (req, res, { profile }) => { res.status(201); return G.createGroup(db, profile, G.CreateGroupInput.parse(req.body)); }));
  app.get('/api/invites/:invite', async (req, res) => { res.json(await G.peekInvite(db, param(req, 'invite'))); });
  app.post('/api/invites/:invite/join', authLimit, async (req, res) => {
    const { groupId, memberToken } = await G.joinGroup(db, param(req, 'invite'), G.JoinInput.parse(req.body));
    res.cookie(groupCookie(groupId), memberToken, { httpOnly: true, sameSite: 'lax', secure: isProd, path: `/api/groups/${groupId}`, maxAge: 86_400_000 }).status(201).json({ groupId });
  });
  app.get('/api/groups/:id', async (req, res) => { res.json(await G.groupView(db, await access(req))); });
  app.post('/api/groups/:id/invite', async (req, res) => { res.json({ invite: await G.rotateInvite(db, await access(req)) }); });
  app.delete('/api/groups/:id', async (req, res) => { await G.closeGroup(db, await access(req)); res.status(204).end(); });
  /** The menu a member sees is checked against that member's own diet and allergies. */
  app.get('/api/groups/:id/restaurants', async (req, res) => { const a = await access(req); const q = RestaurantQuery.parse(req.query); res.json(await listRestaurants(db, a.host, { ...q, minRating: q.min_rating, openOnly: true })); });
  app.get('/api/groups/:id/restaurants/:rid', async (req, res) => { const a = await access(req); res.json(await getMenu(db, { ...a.host, diet: a.member.diet, allergens: a.member.allergens, untrackedAllergens: a.member.untrackedAllergens }, param(req, 'rid'))); });
  app.get('/api/groups/:id/fit', async (req, res) => { res.json(await G.fitForEveryone(db, await access(req))); });
  app.post('/api/groups/:id/votes', async (req, res) => { await G.vote(db, await access(req), G.VoteInput.parse(req.body)); res.status(204).end(); });
  app.patch('/api/groups/:id/budget', async (req, res) => { await G.setGroupBudget(db, await access(req), G.GroupBudgetInput.parse(req.body).budget); res.status(204).end(); });
  app.post('/api/groups/:id/items', async (req, res) => { res.json(await addToCart(db, await openGroup(req), AddBody.parse(req.body))); });
  app.patch('/api/groups/:id/items/:dishId', async (req, res) => { res.json(await setQuantity(db, await openGroup(req), param(req, 'dishId'), QuantityBody.parse(req.body).quantity)); });
  app.post('/api/groups/:id/preview', async (req, res) => { res.json(await previewOrder(db, await openGroup(req), config.CONFIRMATION_TTL_SECONDS)); });
  app.post('/api/groups/:id/order', async (req, res) => { const b = PlaceBody.parse(req.body); res.json(placeResponse(await placeOrder(db, await openGroup(req), b.confirmationId, b.secondConfirmationId))); });
  app.get('/api/groups/:id/events', async (req, res) => {
    const a = await access(req);
    const sse = openSse(res);
    const push = async () => { try { sse.send({ type: 'group', data: await G.groupView(db, await access(req)) }); } catch { sse.end(); } };
    sse.onClose(subscribe(`group:${a.group.id}`, () => void push()));
    await push();
  });

  // --- Genie ---
  if (genie) {
    app.get('/api/conversations', withUser(db, async (req, _s, { profile }) => genie.listConversations(profile.id, z.string().trim().max(100).optional().parse(req.query.q))));
    app.get('/api/conversations/:id', withUser(db, async (req, _s, { profile }) => genie.getConversation(profile.id, param(req, 'id'))));
    app.delete('/api/conversations/:id', withUser(db, async (req, _s, { profile }) => genie.deleteConversation(profile.id, param(req, 'id'))));
    // Per user, not per address: a class or an automated grader can share one address.
    app.post('/api/chat', limiter(60_000, 30, (req) => bearer(req) ?? cookie(req, SESSION_COOKIE)), withUser(db, async (req, res, { profile }) => {
      const body = z.object({ message: z.string().trim().min(1).max(1000), conversationId: z.uuid().nullish(), replaceFrom: z.uuid().optional(), limits: ChatLimitsBody.optional() }).parse(req.body);
      const abort = new AbortController();
      const sse = openSse(res);
      sse.onClose(() => abort.abort());
      try { await genie.chat({ profile, message: body.message, conversationId: body.conversationId ?? null, replaceFrom: body.replaceFrom, limits: body.limits, emit: (e) => sse.send(e), signal: abort.signal }); } catch (e) { if (!abort.signal.aborted) sse.send({ type: 'error', message: toAppError(e).message }); }
      sse.end();
    }));
  }

  app.use('/api', () => { throw new AppError('NOT_FOUND', 'No such endpoint.'); });

  // --- Web app ---
  const web = path.resolve('dist/web');
  const noStore = new Set(['sw.js', 'index.html']);
  if (existsSync(web)) {
    // Scripts and styles have a Brotli copy from the build. Their names contain a hash, so they can be kept forever.
    app.get('/assets/:file', (req, res, next) => {
      const file = path.basename(param(req, 'file'));
      const br = path.join(web, 'assets', `${file}.br`);
      if (!/\.(js|css)$/.test(file) || !existsSync(br)) { next(); return; }
      res.vary('Accept-Encoding');
      if (!req.acceptsEncodings('br')) { next(); return; }
      res.type(path.extname(file)).set({ 'Content-Encoding': 'br', 'Cache-Control': 'public, max-age=31536000, immutable' }).sendFile(br, { cacheControl: false });
    });
    app.use(express.static(web, { index: false, setHeaders: (res, file) => { res.setHeader('Cache-Control', noStore.has(path.basename(file)) ? 'no-cache' : file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'); } }));
    app.get('/{*path}', (_req, res) => { res.set('Cache-Control', 'no-cache').sendFile(path.join(web, 'index.html')); });
  }

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) { next(err); return; }
    if (err instanceof z.ZodError) { res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: err.issues[0]?.message ?? 'Invalid input.', fields: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } }); return; }
    const status = (err as { status?: number; type?: string }).status;
    if (!(err instanceof AppError) && status && status >= 400 && status < 500) { res.status(status).json({ error: { code: 'VALIDATION_ERROR', message: 'The request could not be read.' } }); return; }
    const e = toAppError(err);
    res.status(e.status).json({ error: { code: e.code, message: e.message, ...e.details } });
  };
  app.use(onError);
  return app;
}
