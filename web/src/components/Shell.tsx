import { Bookmark, Compass, FlaskConical, MessageCircle, Plug, Plus, ReceiptText, Search, ShoppingBag, Trash2, UserRound, Users, WifiOff } from 'lucide-react';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { cn, plural } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { MyCart, useMyCart } from './cart.tsx';
import { CompareTray } from './dishes.tsx';
import { Genie } from './Genie.tsx';
import { Logo, Mark } from './Logo.tsx';
import { Button, buttonClass, Dialog, Money, Skeleton, ThemeButton } from './ui.tsx';

export interface Conversation { id: string; title: string; updatedAt: string }
const CHANGED = 'conversations-changed';
export const conversationsChanged = () => window.dispatchEvent(new Event(CHANGED));

export function Conversations({ onNavigate }: { onNavigate?: () => void }) {
  const [list, setList] = useState<Conversation[] | null>(null);
  const [q, setQ] = useState('');
  const { toast } = useStore();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    let current = true;
    const load = () => { api<Conversation[]>(`/api/conversations${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`).then((l) => { if (current) setList(l); }, () => { if (current) setList([]); }); };
    const wait = setTimeout(load, q ? 250 : 0);
    window.addEventListener(CHANGED, load);
    return () => { current = false; clearTimeout(wait); window.removeEventListener(CHANGED, load); };
  }, [q]);
  const remove = async (id: string) => {
    try { await api(`/api/conversations/${id}`, { method: 'DELETE' }); conversationsChanged(); if (pathname.endsWith(id)) void navigate('/genie'); } catch { toast('Could not delete that conversation.', 'error'); }
  };
  if (!list) return <div className="grid gap-2 px-3"><Skeleton className="h-8" /><Skeleton className="h-8" /></div>;
  if (!list.length && !q) return <p className="px-3 text-sm text-soft">Your chats with Genie will show up here.</p>;
  return (
    <>
      <div className="relative mb-1.5"><Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-soft" aria-hidden /><input type="search" aria-label="Search your chats" placeholder="Search chats" value={q} onChange={(e) => setQ(e.target.value)} className="min-h-10 w-full rounded-lg border border-line bg-transparent pr-2 pl-9 text-sm placeholder:text-soft" /></div>
      {!list.length && <p className="px-3 py-2 text-sm text-soft">No chat mentions “{q}”.</p>}
      <ul>
        {list.map((c) => (
          <li key={c.id} className="group relative">
            <NavLink to={`/genie/${c.id}`} onClick={onNavigate} className={({ isActive }) => cn('block truncate rounded-lg py-2 pr-10 pl-3 text-[0.95rem] hover:bg-sand', isActive && 'bg-sand font-semibold')}>{c.title}</NavLink>
            <button type="button" onClick={() => void remove(c.id)} aria-label={`Delete conversation: ${c.title}`} className="absolute top-0 right-0 grid size-10 place-items-center text-soft hover:text-chilli lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100"><Trash2 className="size-4" aria-hidden /></button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A steel plate with three bowls: the Living Thali, as an icon. */
export const ThaliIcon = ({ className }: { className?: string }) => <svg viewBox="0 0 24 24" aria-hidden className={className} fill="none" stroke="currentColor" strokeWidth="1.900"><circle cx="12" cy="12" r="10" /><circle cx="12" cy="7.200" r="2.600" /><circle cx="7.600" cy="14.400" r="2.600" /><circle cx="16.400" cy="14.400" r="2.600" /></svg>;

export const LINKS = [['/discover', 'Discover', Compass], ['/thali', 'Living Thali', ThaliIcon], ['/what-if', 'What-if Explorer', FlaskConical], ['/saved', 'Saved plates', Bookmark], ['/groups', 'Order together', Users], ['/orders', 'Orders', ReceiptText], ['/connect', 'Connect via MCP', Plug]] as const;

function Sidebar() {
  const { me } = useStore();
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-line lg:flex">
      <Link to="/" className="px-5 pt-5 pb-4" aria-label="Twiggy Genie home"><Logo /></Link>
      <div className="px-3"><Link to="/genie" className={cn(buttonClass('primary'), 'w-full')}><Plus className="size-5" aria-hidden />New conversation</Link></div>
      <nav aria-label="Main" className="mt-3 grid px-3">
        {LINKS.map(([to, label, Icon]) => <NavLink key={to} to={to} className={({ isActive }) => cn('flex min-h-10 items-center gap-3 rounded-xl px-3 font-medium hover:bg-sand', isActive && 'bg-sand font-semibold')}><Icon className="size-5" />{label}</NavLink>)}
      </nav>
      <h2 className="mt-5 mb-1.5 px-6 text-base text-soft">Earlier chats</h2>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3"><Conversations /></div>
      <div className="flex items-center border-t border-line pr-2">
        <Link to="/profile" className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-5 hover:underline">
          <span className="figure grid size-10 shrink-0 place-items-center rounded-full bg-peach text-lg text-ember">{me?.name.charAt(0).toUpperCase()}</span>
          <span className="min-w-0"><span className="block truncate font-semibold">{me?.name}</span><span className="block truncate text-sm text-soft">{me?.city}</span></span>
        </Link>
        <ThemeButton />
      </div>
    </aside>
  );
}

function MobileNav() {
  const item = 'grid min-h-14 flex-1 content-center justify-items-center gap-0.5 text-xs font-medium text-soft aria-[current=page]:text-ember';
  return (
    <nav aria-label="Main" className="flex shrink-0 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)] lg:hidden">
      <NavLink to="/genie" className={item}><MessageCircle className="size-5" aria-hidden />Genie</NavLink>
      <NavLink to="/discover" className={item}><Compass className="size-5" aria-hidden />Discover</NavLink>
      <NavLink to="/thali" className={item}><ThaliIcon className="size-5" />Thali</NavLink>
      <NavLink to="/orders" className={item}><ReceiptText className="size-5" aria-hidden />Orders</NavLink>
      <NavLink to="/profile" className={item}><UserRound className="size-5" aria-hidden />You</NavLink>
    </nav>
  );
}

const CART = 'open-cart';
export const openCart = () => window.dispatchEvent(new Event(CART));

/** Frame for every signed-in screen: sidebar, content, and the live plate beside the screens where food is chosen. */
export function Shell() {
  const { me, meError, reloadMe, cart, online } = useStore();
  const { pathname, search } = useLocation();
  const { add, dialog } = useMyCart();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => { const open = () => setDrawer(true); window.addEventListener(CART, open); return () => window.removeEventListener(CART, open); }, []);
  if (meError) return <div className="grid h-full place-items-center p-6 text-center"><div><Genie mood="searching" decorative className="mx-auto mb-4 w-36" /><h1 className="mb-2 text-4xl">Twiggy is not answering</h1><p className="mb-5 text-soft">Check your connection, then try again.</p><Button onClick={reloadMe}>Try again</Button></div></div>;
  if (me === undefined) return <div className="grid h-full place-items-center" role="status" aria-label="Loading"><Mark className="size-16 animate-shimmer" /></div>;
  if (me === null) return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
  if (!me.onboarded) return <Navigate to={`/welcome?next=${encodeURIComponent(pathname + search)}`} replace />;
  const choosing = /^\/(genie|discover|restaurants)/.test(pathname);
  const count = cart?.itemCount ?? 0;
  const pill = count > 0 && !/^\/(cart|groups|thali|genie|what-if|profile|connect)/.test(pathname);
  return (
    <div className="flex h-dvh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-60 focus:m-2 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-3 focus:text-paper">Skip to content</a>
      {!online && <p role="status" className="flex items-center justify-center gap-2 bg-night px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 text-sm font-medium text-cream"><WifiOff className="size-4" aria-hidden />You are offline. Nothing will be ordered until you reconnect.</p>}
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main id="main" tabIndex={-1} className="relative min-w-0 flex-1 overflow-y-auto focus:outline-none"><Suspense fallback={<Page><Skeleton className="mb-6 h-12 w-64" /><Skeleton className="h-80" /></Page>}><Outlet /></Suspense></main>
        {choosing && (
          <aside aria-label="Your cart" className="hidden w-[22rem] shrink-0 flex-col overflow-y-auto border-l border-line bg-paper p-5 xl:flex">
            <div className="mb-4 flex items-center justify-between"><h2 className="text-3xl leading-none">Your plate</h2>{count > 0 && <Link to="/thali" className="text-sm font-medium linkish">Open the thali</Link>}</div>
            <MyCart />
          </aside>
        )}
      </div>
      {pill && (
        <button type="button" onClick={() => setDrawer(true)} aria-label={`Cart, ${plural(count, 'item')}`} className={cn('fixed right-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex min-h-13 animate-rise items-center gap-3 rounded-full bg-night py-2 pr-5 pl-4 font-semibold text-cream shadow-float ring-1 ring-cream/15 lg:right-6 lg:bottom-6', choosing && 'xl:hidden')}>
          <ShoppingBag className="size-5 text-saffron" aria-hidden />{count}<Money paise={cart!.totalPaise} className="text-xl" />
        </button>
      )}
      <MobileNav />
      <Dialog open={drawer} onClose={() => setDrawer(false)} title="Your plate" side="right"><MyCart onNavigate={() => setDrawer(false)} /></Dialog>
      <CompareTray onAdd={(d) => void add(d)} />{dialog}
    </div>
  );
}

export function PageHeader({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <header className="mb-7 flex flex-wrap items-end justify-between gap-4"><div className="max-w-2xl"><h1 className="headline text-[clamp(2.6rem,6vw,4rem)]">{title}</h1>{children && <p className="mt-3 text-lg text-soft">{children}</p>}</div>{action}</header>;
}
export const Page = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn('mx-auto w-full max-w-5xl animate-rise px-4 pt-6 pb-28 sm:px-8 sm:pt-9', className)}>{children}</div>;
