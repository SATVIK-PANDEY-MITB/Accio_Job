import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CartView, OrderView, Profile, DishView } from '../../../shared/types.ts';
import { api } from './api.ts';
import { STATUS_LABEL } from './format.ts';
import { chime } from './sound.ts';

interface Toast { id: number; message: string; tone: 'ok' | 'error'; action?: { label: string; run: () => void } }
interface Store {
  /** undefined while loading, null when signed out. */
  me: Profile | null | undefined;
  meError: boolean;
  setMe: (p: Profile | null) => void;
  reloadMe: () => void;
  cart: CartView | null;
  setCart: (c: CartView) => void;
  /** Newest known version of each order, kept fresh by the event stream. */
  orders: Record<string, OrderView>;
  noteOrder: (o: OrderView) => void;
  live: boolean;
  toasts: Toast[];
  toast: (message: string, tone?: Toast['tone'], action?: Toast['action']) => void;
  /** Up to three dishes set aside to look at side by side. Kept in memory only. */
  compare: DishView[];
  toggleCompare: (d: DishView) => void;
  clearCompare: () => void;
  online: boolean;
  theme: Theme;
  /** What the theme works out to right now, once the device setting is taken into account. */
  dark: boolean;
  setTheme: (t: Theme) => void;
  sounds: boolean;
  setSounds: (on: boolean) => void;
  dismiss: (id: number) => void;
}
export type Theme = 'light' | 'dark' | 'system';
const systemDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const remembered = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const remember = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage is blocked */ } };

const Ctx = createContext<Store | null>(null);
export const useStore = (): Store => { const s = useContext(Ctx); if (!s) throw new Error('StoreProvider is missing'); return s; };

export function StoreProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Profile | null | undefined>(undefined);
  const [meError, setMeError] = useState(false);
  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<Record<string, OrderView>>({});
  const [live, setLive] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [compare, setCompare] = useState<DishView[]>([]);
  const toggleCompare = useCallback((d: DishView) => setCompare((l) => (l.some((x) => x.id === d.id) ? l.filter((x) => x.id !== d.id) : [...l.slice(-2), d])), []);
  const clearCompare = useCallback(() => setCompare([]), []);
  const [online, setOnline] = useState(navigator.onLine);
  const [theme, setThemeState] = useState<Theme>(() => (remembered('theme') as Theme | null) ?? 'system');
  const [sounds, setSoundsState] = useState(() => remembered('sounds') === 'on');
  const nextId = useRef(1);
  const statuses = useRef(new Map<string, OrderView['status']>());

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((message: string, tone: Toast['tone'] = 'ok', action?: Toast['action']) => {
    const id = nextId.current++;
    setToasts((t) => [...t.filter((x) => x.message !== message).slice(-2), { id, message, tone, action }]);
    setTimeout(() => dismiss(id), tone === 'error' || action ? 7000 : 4000);
  }, [dismiss]);
  const noteOrder = useCallback((o: OrderView) => { statuses.current.set(o.id, o.status); setOrders((m) => ({ ...m, [o.id]: o })); }, []);

  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  const setTheme = useCallback((t: Theme) => { remember('theme', t); setThemeState(t); }, []);
  const setSounds = useCallback((on: boolean) => { remember('sounds', on ? 'on' : 'off'); setSoundsState(on); }, []);
  useEffect(() => {
    const apply = () => { const dark = theme === 'dark' || (theme === 'system' && systemDark()); setDark(dark); document.documentElement.dataset.theme = dark ? 'dark' : 'light'; document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#1b100b' : '#fbf4e6'); };
    apply();
    const media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => { const on = () => setOnline(true); const off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);

  const reloadMe = useCallback(() => { setMeError(false); api<Profile | null>('/api/me').then(setMeState, () => setMeError(true)); }, []);
  useEffect(reloadMe, [reloadMe]);
  const setMe = useCallback((p: Profile | null) => setMeState(p), []);

  // One event stream per signed-in user. The server sends the current state on every (re)connect, so nothing is missed.
  const userId = me?.id;
  useEffect(() => {
    setCart(null); setOrders({}); statuses.current.clear();
    if (!userId) return;
    const source = new EventSource('/api/events');
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.onmessage = (e: MessageEvent<string>) => {
      const event = JSON.parse(e.data) as { type: 'cart'; data: CartView } | { type: 'order'; data: OrderView };
      if (event.type === 'cart') { setCart(event.data); return; }
      const before = statuses.current.get(event.data.id);
      if (before && before !== event.data.status) chime(event.data.status);
      if (before && before !== event.data.status && event.data.status !== 'CANCELLED') toast(`${event.data.restaurantName}: ${STATUS_LABEL[event.data.status].toLowerCase()}`);
      noteOrder(event.data);
    };
    return () => { source.close(); setLive(false); };
  }, [userId, noteOrder, toast]);

  const value = useMemo<Store>(() => ({ me, meError, setMe, reloadMe, cart, setCart, orders, noteOrder, live, toasts, toast, dismiss, compare, toggleCompare, clearCompare, online, theme, dark, setTheme, sounds, setSounds }), [me, meError, setMe, reloadMe, cart, orders, noteOrder, live, toasts, toast, dismiss, compare, toggleCompare, clearCompare, online, theme, dark, setTheme, sounds, setSounds]);
  return <Ctx value={value}>{children}</Ctx>;
}
