import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentEvent, ChatLimits, OrderConstraints, StoredCard, TraceEntry } from '../../../shared/types.ts';
import { api, ApiError, streamChat } from './api.ts';
import { useStore } from './store.tsx';
import { speak, stopSpeaking } from './voice.ts';

export interface ChatMessage { id: string; role: 'user' | 'assistant'; content: string; cards: StoredCard[]; trace: TraceEntry[]; pending?: boolean; failed?: boolean }

/**
 * One conversation with Genie. The chat screen and the Living Thali both use it, so both follow the same rules
 * and both keep the plate in step: every `cart` event replaces the cart in the store.
 */
export function useChat(id: string | null, onStarted: (conversationId: string) => void) {
  const { setCart, noteOrder } = useStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [awaiting, setAwaiting] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [constraints, setConstraints] = useState<OrderConstraints>({});
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  /** Limits changed in the bar since the last message. Only these are sent; the server already knows the rest. */
  const [changed, setChanged] = useState<ChatLimits>({});
  const current = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const started = useRef(onStarted);
  const pendingLimits = useRef(changed);
  useEffect(() => { started.current = onStarted; pendingLimits.current = changed; });

  const load = useCallback(async (conversationId: string) => {
    setLoading(true); setLoadError(null);
    try {
      const c = await api<{ awaiting: string | null; constraints: OrderConstraints; messages: ChatMessage[] }>(`/api/conversations/${conversationId}`);
      if (current.current === conversationId) { setMessages(c.messages); setConstraints(c.constraints); setAwaiting(c.awaiting !== null); }
    } catch (e) { if (current.current === conversationId) setLoadError(e as ApiError); } finally { setLoading(false); }
  }, []);
  // `current` already holds the id when this hook itself just created the conversation, so nothing is loaded twice.
  useEffect(() => {
    if (id === current.current) return;
    abort.current?.abort();
    current.current = id;
    setMessages([]); setSuggestions([]); setAwaiting(false); setLoadError(null); setConstraints({}); setChanged({});
    if (id) void load(id);
  }, [id, load]);
  useEffect(() => () => { abort.current?.abort(); stopSpeaking(); }, []);

  /** `replaceFrom` is the user message being edited or asked again. The server drops it and everything after it. */
  const send = useCallback(async (text: string, replaceFrom?: string) => {
    if (abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    const [askId, replyId] = [crypto.randomUUID(), crypto.randomUUID()];
    const startedIn = current.current;
    const limits = pendingLimits.current;
    stopSpeaking();
    setStreaming(true); setSuggestions([]); setAwaiting(false);
    setMessages((m) => { const cut = replaceFrom ? m.findIndex((x) => x.id === replaceFrom) : -1; return [...(cut < 0 ? m : m.slice(0, cut)), { id: askId, role: 'user', content: text, cards: [], trace: [] }, { id: replyId, role: 'assistant', content: '', cards: [], trace: [], pending: true }]; });
    const patch = (f: (m: ChatMessage) => ChatMessage) => setMessages((list) => list.map((m) => (m.id === replyId ? f(m) : m)));
    let spoken = '';
    const onEvent = (e: AgentEvent) => {
      if (controller.signal.aborted) return;
      switch (e.type) {
        case 'text': spoken += e.delta; patch((m) => ({ ...m, content: m.content + e.delta })); break;
        case 'tool': patch((m) => ({ ...m, trace: m.trace.some((t) => t.id === e.entry.id) ? m.trace.map((t) => (t.id === e.entry.id ? e.entry : t)) : [...m.trace, e.entry] })); break;
        case 'card': if (e.card.type === 'order') noteOrder(e.card.order); patch((m) => ({ ...m, cards: [...m.cards, e.card] })); break;
        case 'cart': setCart(e.cart); break;
        case 'error': patch((m) => ({ ...m, content: m.content || e.message, failed: true })); break;
        case 'done':
          setSuggestions(e.suggestions); setAwaiting(e.awaiting !== null); setConstraints(e.constraints); setChanged({});
          // The saved id, so this message can be edited without a reload.
          setMessages((list) => list.map((m) => (m.id === askId ? { ...m, id: e.userMessageId } : m)));
          if (!startedIn) { current.current = e.conversationId; started.current(e.conversationId); }
          if (localStorage.getItem('speak') === 'on') speak(spoken);
      }
    };
    try { await streamChat({ message: text, conversationId: startedIn, ...(replaceFrom ? { replaceFrom } : {}), ...(Object.keys(limits).length ? { limits } : {}) }, onEvent, controller.signal); } catch (e) {
      const message = e instanceof ApiError ? e.message : navigator.onLine ? 'The connection dropped. Send that again and I will pick it up.' : 'You are offline. Send that again once you are back.';
      if (!controller.signal.aborted) patch((m) => ({ ...m, content: m.content || message, failed: true }));
    } finally {
      patch((m) => ({ ...m, pending: false, content: m.content || (controller.signal.aborted ? 'Stopped.' : '') }));
      if (abort.current === controller) { abort.current = null; setStreaming(false); }
    }
  }, [noteOrder, setCart]);
  const stop = useCallback(() => abort.current?.abort(), []);
  const reload = useCallback(() => { if (current.current) void load(current.current); }, [load]);
  const setLimit = useCallback((l: ChatLimits) => setChanged((c) => ({ ...c, ...l })), []);
  return { messages, suggestions, awaiting, streaming, constraints, changed, setLimit, loadError, loading, reload, send, stop };
}
