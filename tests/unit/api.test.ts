import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, post } from '../../web/src/lib/api.ts';

const starting = () => new Response('Bad Gateway', { status: 502, headers: { 'content-type': 'text/plain' } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('requests while the server is starting', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => { vi.useFakeTimers(); fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('asks again until the server answers', async () => {
    fetchMock.mockResolvedValueOnce(starting()).mockResolvedValueOnce(starting()).mockResolvedValueOnce(json({ ok: true }));
    const result = api('/api/showcase');
    await vi.runAllTimersAsync();
    expect(await result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it('gives up after four more tries', async () => {
    fetchMock.mockImplementation(async () => starting());
    const result = expect(api('/api/showcase')).rejects.toMatchObject({ code: 'NETWORK' });
    await vi.runAllTimersAsync(); await result;
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
  it('never repeats a request that changes something', async () => {
    fetchMock.mockImplementation(async () => starting());
    await expect(post('/api/orders')).rejects.toMatchObject({ code: 'NETWORK' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('does not repeat an error that our own server sent', async () => {
    fetchMock.mockImplementation(async () => json({ error: { code: 'BUSY', message: 'Busy' } }, 503));
    await expect(api('/api/me')).rejects.toMatchObject({ code: 'BUSY' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('stops when the screen is closed', async () => {
    fetchMock.mockImplementation(async () => starting());
    const abort = new AbortController();
    const result = expect(api('/api/showcase', { signal: abort.signal })).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(500); abort.abort();
    await vi.runAllTimersAsync(); await result;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
