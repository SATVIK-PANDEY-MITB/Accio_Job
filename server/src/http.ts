import type { NextFunction, Request, Response } from 'express';
import type { Profile } from '../../shared/types.ts';
import { userForSession, userForToken } from './auth/users.ts';
import type { Db } from './db/client.ts';
import { AppError } from './errors.ts';

export const SESSION_COOKIE = 'tg_session';

export function cookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return undefined;
}
export const bearer = (req: Request): string | undefined => /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

export interface Auth { profile: Profile; via: 'session' | 'token' }
export async function authenticate(db: Db, req: Request): Promise<Auth | null> {
  const token = bearer(req);
  if (token) { const hit = await userForToken(db, token); return hit ? { profile: hit.profile, via: 'token' } : null; }
  const session = cookie(req, SESSION_COOKIE);
  if (session) { const profile = await userForSession(db, session); return profile ? { profile, via: 'session' } : null; }
  return null;
}

type Handler = (req: Request, res: Response, auth: Auth) => Promise<unknown>;
/** Route wrapper: signed-in users only. `sessionOnly` keeps bearer tokens away from account management. */
export const withUser = (db: Db, fn: Handler, opts: { sessionOnly?: boolean } = {}) => async (req: Request, res: Response): Promise<void> => {
  const auth = await authenticate(db, req);
  if (!auth) throw new AppError('UNAUTHORIZED', 'Please log in.');
  if (opts.sessionOnly && auth.via !== 'session') throw new AppError('FORBIDDEN', 'This action needs a browser login, not an access token.');
  const body = await fn(req, res, auth);
  if (!res.headersSent) { if (body === undefined) res.status(204).end(); else res.json(body); }
};

/** Cookies are sent automatically by browsers, so state-changing requests must come from our own origin. */
export const sameOrigin = (allowed: () => string[]) => (req: Request, _res: Response, next: NextFunction): void => {
  const origin = req.headers.origin;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !origin || bearer(req)) return next();
  const self = `${req.protocol}://${req.get('host')}`;
  if (origin === self || allowed().includes(origin)) return next();
  throw new AppError('FORBIDDEN', 'Cross-site request blocked.');
};

export interface Sse { send(event: unknown): void; onClose(fn: () => void): void; end(): void }
export function openSse(res: Response): Sse {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  const beat = setInterval(() => res.write(': ping\n\n'), 20_000);
  const closers: (() => void)[] = [() => clearInterval(beat)];
  // `res` closes when the client goes away; `req` closes as soon as its body has been read.
  res.on('close', () => closers.forEach((f) => f()));
  return { send: (e) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); }, onClose: (f) => closers.push(f), end: () => res.end() };
}
