import { useCallback, useEffect, useState } from 'react';
import type { AgentEvent, ChatLimits } from '../../../shared/types.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown>;
  constructor(code: string, message: string, details: Record<string, unknown> = {}) { super(message); this.code = code; this.details = details; }
}

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } & Record<string, unknown> } | null;
  const { code = 'NETWORK', message = 'Something went wrong. Please try again.', ...details } = body?.error ?? {};
  return new ApiError(code, message, details);
}

/** Waits between tries while the server is still starting: about 15 seconds in all. */
const STARTING_WAITS = [1000, 2000, 4000, 8000];
/** 502, 503 and 504 without our own error body come from the host in front of the server, not from the server. */
const isStarting = (res: Response) => res.status >= 502 && res.status <= 504 && !(res.headers.get('content-type') ?? '').includes('json');

export async function api<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}, tries = 0): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: opts.method ?? 'GET', signal: opts.signal, ...(opts.body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(opts.body) }) });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new ApiError('OFFLINE', 'Could not reach Twiggy. Check your connection and try again.');
  }
  // Only reads are repeated. Repeating a write could do it twice.
  const wait = (opts.method ?? 'GET') === 'GET' && isStarting(res) ? STARTING_WAITS[tries] : undefined;
  if (wait !== undefined) {
    await new Promise((done) => setTimeout(done, wait));
    opts.signal?.throwIfAborted();
    return api<T>(path, opts, tries + 1);
  }
  if (!res.ok) throw await failure(res);
  return (res.status === 204 ? undefined : await res.json()) as T;
}
export const post = <T,>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });

export interface Loaded<T> { data: T | undefined; error: ApiError | null; loading: boolean; reload: () => void; set: (v: T) => void }
/** Loads JSON for a screen. Keeps the old data on screen while a changed path is loading. */
export function useLoad<T>(path: string | null): Loaded<T> {
  const [state, setState] = useState<{ data?: T; error: ApiError | null; loading: boolean }>({ error: null, loading: path !== null });
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (path === null) return;
    const abort = new AbortController();
    setState((s) => ({ ...s, error: null, loading: true }));
    api<T>(path, { signal: abort.signal }).then(
      (data) => { if (!abort.signal.aborted) setState({ data, error: null, loading: false }); },
      (error: ApiError) => { if (!abort.signal.aborted) setState((s) => ({ ...s, error, loading: false })); },
    );
    return () => abort.abort();
  }, [path, turn]);
  const reload = useCallback(() => setTurn((n) => n + 1), []);
  const set = useCallback((data: T) => setState({ data, error: null, loading: false }), []);
  return { data: state.data, error: state.error, loading: state.loading, reload, set };
}

/** Sends one chat message and reads the reply as server-sent events. EventSource cannot POST, so the stream is parsed here. */
export async function streamChat(body: { message: string; conversationId: string | null; replaceFrom?: string; limits?: ChatLimits }, onEvent: (e: AgentEvent) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!res.ok || !res.body) throw await failure(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) { const data = frame.split('\n').find((l) => l.startsWith('data: ')); if (data) onEvent(JSON.parse(data.slice(6)) as AgentEvent); }
  }
}
