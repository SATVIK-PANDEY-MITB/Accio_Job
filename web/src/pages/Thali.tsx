import { ArrowRight, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { CartView, DishView, RestaurantView, WhatIfView } from '../../../shared/types.ts';
import { Checkout, useMyCart } from '../components/cart.tsx';
import { Composer, RichText } from '../components/chat.tsx';
import { Swaps } from '../components/dishes.tsx';
import { FoundPanel } from '../components/found.tsx';
import { Genie } from '../components/Genie.tsx';
import type { MenuData } from '../components/menu.tsx';
import { Plate, plateItems, PlateTotals } from '../components/plate.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { Button, buttonClass, Chip, DietMark, DishPhoto, Failed, Segmented, SkeletonRows, Stepper } from '../components/ui.tsx';
import { useApplyPlate, useUndo, WhatIfOptions } from '../components/whatif.tsx';
import { api, post, useLoad } from '../lib/api.ts';
import { useChat } from '../lib/chat.ts';
import { cn, inr } from '../lib/format.ts';
import { photoForCuisine } from '../lib/photos.ts';
import { useStore } from '../lib/store.tsx';

type Course = 'all' | 'main' | 'side' | 'sweet';
const SWEET = /jamun|jalebi|rasmalai|kheer|halwa|custard|kulfi|brownie|chikki|barfi|ladoo|cake|ice cream/i;
const MAIN = /biryani|thali|dosa|bhature|khichdi|bowl|pav bhaji|idli|upma|rice|noodles|roll|curry|masala|paneer|chicken|mutton|dal|prawn|fish|crab/i;
const course = (name: string): Course => (SWEET.test(name) ? 'sweet' : MAIN.test(name) ? 'main' : 'side');

/** The shelf: the kitchen on the plate, or a choice of kitchens while the plate is empty. */
function Shelf({ cart, onAdd, busy }: { cart: CartView; onAdd: (d: DishView) => void; busy: string | null }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Course>('all');
  const kitchen = cart.restaurant?.id ?? picked;
  const kitchens = useLoad<{ restaurants: RestaurantView[] }>(kitchen ? null : '/api/restaurants?open_only=true&limit=12&sort=rating');
  const menu = useLoad<MenuData>(kitchen ? `/api/restaurants/${kitchen}` : null);
  if (!kitchen) {
    return (
      <section aria-label="Kitchens">
        <h2 className="mb-3 text-3xl">Pick a kitchen</h2><p className="mb-4 text-soft">One plate comes from one kitchen, so it all arrives together.</p>
        {kitchens.error ? <Failed error={kitchens.error} onRetry={kitchens.reload} /> : !kitchens.data ? <SkeletonRows rows={5} className="h-16" /> : (
          <ul className="divide-y divide-line border-y border-line">{kitchens.data.restaurants.map((r) => <li key={r.id}><button type="button" onClick={() => setPicked(r.id)} className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-sand/60"><DishPhoto name={`${r.cuisine} food`} src={photoForCuisine(r.cuisine, r.id)} sizes="52px" className="size-13 rounded-full" /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{r.name}</span><span className="block text-sm text-soft">{r.cuisine}, rated {r.rating.toFixed(1)}, {r.travelMinutes} min ride</span></span><ArrowRight className="size-5 text-soft" aria-hidden /></button></li>)}</ul>)}
      </section>
    );
  }
  if (menu.error) return <Failed error={menu.error} onRetry={menu.reload} />;
  if (!menu.data || menu.data.restaurant.id !== kitchen) return <SkeletonRows rows={6} className="h-16" />;
  const on = new Set(cart.items.map((i) => i.dishId));
  const fits = menu.data.dishes.filter((d) => !d.blockedBy.length);
  const list = fits.filter((d) => (tab === 'all' || course(d.name) === tab) && d.name.toLowerCase().includes(q.trim().toLowerCase()));
  const tabs = (['all', 'main', 'side', 'sweet'] as const).filter((t) => t === 'all' || fits.some((d) => course(d.name) === t));
  return (
    <section aria-label="Dishes to add">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-3xl leading-none">From {menu.data.restaurant.name}</h2>{!cart.restaurant && <button type="button" onClick={() => setPicked(null)} className="min-h-9 text-sm font-medium linkish">Other kitchens</button>}</div>
      <div className="mb-3 flex flex-wrap gap-2">
        {tabs.length > 2 && <Segmented label="Course" value={tab} onChange={setTab} options={tabs.map((t) => [t, { all: 'All', main: 'Mains', side: 'Sides', sweet: 'Sweet' }[t]] as const)} />}
        <div className="relative min-w-40 flex-1"><Search className="absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-soft" aria-hidden /><input type="search" aria-label="Search these dishes" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} className="field min-h-11 rounded-full pl-10" /></div>
      </div>
      <p className="mb-2 text-sm text-soft">Tap to add, or drag onto the plate. Drop on a bowl to replace it.</p>
      <ul className="grid max-h-[34rem] gap-1.5 overflow-y-auto pr-1 pb-2">
        {list.map((d) => (
          <li key={d.id}><button type="button" draggable={d.isOpen} disabled={!d.isOpen || busy !== null} onDragStart={(e) => { e.dataTransfer.setData('text/dish', d.id); e.dataTransfer.effectAllowed = 'copyMove'; }} onClick={() => onAdd(d)} aria-label={`Add ${d.name}, ${inr(d.pricePaise)}`}
            className={cn('flex w-full cursor-grab items-center gap-3 rounded-full border border-transparent bg-paper py-1 pr-4 pl-1 text-left transition hover:border-saffron active:cursor-grabbing disabled:opacity-60', busy === d.id && 'animate-shimmer')}>
            <span className="katori size-13 shrink-0 rounded-full p-0.5"><DishPhoto name={d.name} sizes="52px" className="size-full rounded-full" /></span>
            <span className="min-w-0 flex-1"><span className="flex items-start gap-1.5 leading-tight font-semibold"><DietMark type={d.vegType} />{d.name}</span><span className="text-sm text-soft">rated {d.rating.toFixed(1)}, spice {d.spiceLevel} of 5{on.has(d.id) && ', on your plate'}</span></span><span className="figure text-lg">{inr(d.pricePaise)}</span></button></li>
        ))}
      </ul>
      {!list.length && <p className="py-6 text-soft">Nothing here fits your food rules and this search.</p>}
    </section>
  );
}

/** One more dish from the same kitchen, worked out by the planner. Asked for by the user, never pushed. */
function FinishPlate({ cart }: { cart: CartView }) {
  const [want, setWant] = useState<'side' | 'sweet' | null>(null);
  const [view, setView] = useState<WhatIfView | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    setView(null); setError(false);
    if (!want) return;
    let current = true;
    const left = cart.budget.limitPaise === null ? undefined : cart.budget.limitPaise - cart.totalPaise;
    if (left !== undefined && left <= 0) { setError(true); return; }
    post<WhatIfView>('/api/what-if', { add: want, ...(left ? { addMaxPaise: left } : {}) }).then((v) => { if (current) setView(v); }, () => { if (current) setError(true); });
    return () => { current = false; };
  }, [want, cart.version, cart.budget.limitPaise, cart.totalPaise]);
  return (
    <section className="mt-8" aria-label="Finish the plate">
      <div className="flex flex-wrap items-center gap-2"><h2 className="mr-2 text-2xl">Something missing?</h2><Chip active={want === 'side'} onClick={() => setWant(want === 'side' ? null : 'side')}>Suggest a side</Chip><Chip active={want === 'sweet'} onClick={() => setWant(want === 'sweet' ? null : 'sweet')}>Suggest something sweet</Chip></div>
      {error && <p className="mt-3 text-soft">There is no room left in your budget for another dish.</p>}
      {want && !view && !error && <SkeletonRows rows={1} className="mt-4 h-52" />}
      {view && <WhatIfOptions view={view} className="mt-4" onApplied={() => setWant(null)} />}
    </section>
  );
}

const KEY = 'thali-chat';
/** Change the plate in words. It is the same Genie, tools and rules as the chat screen, with its own conversation. */
function TalkToPlate({ hasFood }: { hasFood: boolean }) {
  const [id, setId] = useState<string | null>(() => sessionStorage.getItem(KEY));
  const chat = useChat(id, useCallback((c: string) => { sessionStorage.setItem(KEY, c); setId(c); }, []));
  // A conversation deleted elsewhere cannot be continued.
  useEffect(() => { if (chat.loadError?.code === 'NOT_FOUND') { sessionStorage.removeItem(KEY); setId(null); } }, [chat.loadError]);
  const [asked, setAsked] = useState(false);
  const reply = asked ? chat.messages.findLast((m) => m.role === 'assistant') : undefined;
  const say = (t: string) => { setAsked(true); void chat.send(t); };
  const ideas = hasFood ? ['Make this meal cheaper', 'Add something sweet under ₹120', 'Make this suitable for two people', 'Replace the spiciest dish with something mild'] : ['Fill my plate for under ₹400', 'Something light for one', 'Kuch spicy chahiye 300 ke andar'];
  return (
    <section aria-label="Change the plate in words" className="mt-6">
      <Composer id="plate-message" compact onSend={say} onStop={chat.stop} streaming={chat.streaming} placeholder={hasFood ? 'Make it cheaper, swap the curry…' : 'What should go on it?'} />
      <div className="mt-3 flex flex-wrap gap-2">{(chat.suggestions.length && asked ? chat.suggestions : ideas).map((s) => <Chip key={s} disabled={chat.streaming} onClick={() => say(s)}>{s}</Chip>)}</div>
      {reply && (
        <div className="mt-5 grid gap-x-4 sm:grid-cols-[4rem_minmax(0,1fr)]" role="log" aria-live="polite" aria-busy={chat.streaming}>
          <Genie className="w-14 sm:w-16" mood={reply.pending ? (reply.trace.length ? 'searching' : 'thinking') : reply.cards.length ? 'recommending' : 'idle'} />
          <div className="min-w-0"><FoundPanel trace={reply.trace} pending={reply.pending} />{reply.content && <div className="text-lg"><RichText text={reply.content} /></div>}
            {reply.cards.map((c, i) => (c.type === 'whatif' ? <WhatIfOptions key={i} view={c.whatIf} className="mt-4" /> : c.type === 'dishes' ? <DropList key={i} dishes={c.dishes} /> : null))}
            {reply.cards.some((c) => c.type === 'preview' || c.type === 'order') && id && <Link to={`/genie/${id}`} className={cn(buttonClass('primary'), 'mt-4')}>Finish this in the chat</Link>}
          </div>
        </div>
      )}
    </section>
  );
}
function DropList({ dishes }: { dishes: DishView[] }) {
  const { add, busy, dialog } = useMyCart();
  return <><ul className="mt-3 flex flex-wrap gap-2">{dishes.map((d) => <li key={d.id}><button type="button" draggable onDragStart={(e) => e.dataTransfer.setData('text/dish', d.id)} disabled={busy !== null} onClick={() => void add(d)} aria-label={`Add ${d.name} from ${d.restaurantName}`} className="flex items-center gap-2.5 rounded-full border border-line bg-paper py-1 pr-4 pl-1 text-left hover:border-saffron"><DishPhoto name={d.name} sizes="40px" className="size-10 rounded-full" /><span className="leading-tight"><span className="block font-medium">{d.name}</span><span className="block text-sm text-soft">{d.restaurantName}</span></span><span className="figure">{inr(d.pricePaise)}</span></button></li>)}</ul>{dialog}</>;
}

export function ThaliPage() {
  const { cart, setCart, noteOrder, toast } = useStore();
  const { add, change, busy, dialog } = useMyCart();
  const { apply } = useApplyPlate();
  const undo = useUndo();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(null);
  const [swap, setSwap] = useState(false);
  const loaded = useRef(false);
  const line = cart?.items.find((i) => i.dishId === selected) ?? null;

  // A plate started on the landing page arrives as ?dishes=. An existing plate is never replaced without asking.
  const waiting = useMemo(() => (params.get('dishes') ?? '').split(',').filter((x) => /^D\d+$/.test(x)).slice(0, 10), [params]);
  const take = useCallback(() => { setParams({}, { replace: true }); void apply('landing', { lines: waiting.map((dishId) => ({ dishId, quantity: 1 })) }, 'Your plate is ready'); }, [apply, setParams, waiting]);
  useEffect(() => { if (cart && waiting.length && !cart.items.length && !loaded.current) { loaded.current = true; take(); } }, [cart, waiting, take]);

  if (!cart) return <Page><SkeletonRows rows={2} className="h-72" /></Page>;
  const drop = (dishId: string, onto: string | null) => {
    if (dishId === onto) return;
    const target = cart.items.find((i) => i.dishId === onto);
    const own = cart.items.find((i) => i.dishId === dishId);
    if (own) return; // already on the plate: use the quantity buttons
    void add({ id: dishId, name: 'Dish' }, false, target ? { dishId: target.dishId, quantity: target.quantity } : undefined);
  };
  const setBudget = async (rupees: number) => { try { setCart(await api<CartView>('/api/cart', { method: 'PUT', body: { lines: cart.items.map((i) => ({ dishId: i.dishId, quantity: i.quantity })), expectedVersion: cart.version, budget: rupees } })); } catch (e) { toast(e instanceof Error ? e.message : 'Could not set that budget.', 'error'); } };
  return (
    <Page className="max-w-7xl">
      <PageHeader title="Living Thali" action={<div className="flex flex-wrap gap-2"><Link to="/saved" className={buttonClass('outline', 'sm')}>Saved plates</Link><Link to="/what-if" className={buttonClass('outline', 'sm')}>What-if Explorer</Link></div>}>Build your order as a plate. Chat, cart and plate are always the same thing.</PageHeader>
      {waiting.length > 0 && cart.items.length > 0 && <div className="mb-6 flex flex-wrap items-center gap-3 rounded-2xl bg-peach p-4"><p className="mr-auto font-medium">You already have a plate. Replace it with the one you just made?</p><Button size="sm" tone="outline" onClick={() => setParams({}, { replace: true })}>Keep mine</Button><Button size="sm" onClick={take}>Replace it</Button></div>}
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <Plate items={plateItems(cart)} totalPaise={cart.totalPaise} limitPaise={cart.budget.limitPaise} selected={selected} onSelect={(d) => setSelected(selected === d ? null : d)} onDropDish={drop} className="mx-auto max-w-[36rem]"><p className="max-w-[70%] text-lg font-medium">Drag a dish here, tap one on the list, or just tell Genie</p></Plate>
          <div className="mx-auto mt-5 max-w-[36rem]">
            <PlateTotals cart={cart} />
            {line ? (
              <div className="mt-5 flex animate-rise flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl bg-paper p-4 shadow-lift" role="group" aria-label={line.name}>
                <p className="mr-auto min-w-0"><span className="flex items-start gap-1.5 text-lg leading-tight font-semibold"><span className="pt-0.5"><DietMark type={line.vegType} /></span>{line.name}</span><span className="text-sm text-soft">{inr(line.unitPricePaise)} each, spice {line.spiceLevel} of 5</span></p>
                <Stepper name={line.name} quantity={line.quantity} busy={busy === line.dishId} onChange={(q) => void change(line.dishId, q)} />
                <Button size="sm" tone="outline" onClick={() => setSwap(true)}>Swap it</Button><Button size="sm" tone="danger" onClick={() => void change(line.dishId, 0)} aria-label={`Take ${line.name} off the plate`}><Trash2 className="size-4" aria-hidden /></Button>
              </div>
            ) : cart.items.length > 0 && <p className="mt-4 text-center text-soft">Tap a bowl to change it.</p>}
            {cart.items.length > 0 && (
              <div className="mt-5 grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <label className="block"><span className="flex justify-between text-sm font-semibold"><span>Limit for this order</span>{cart.budget.limitPaise === null && <span className="font-normal text-soft">Not set yet</span>}</span>
                  <BudgetSlider key={cart.budget.limitPaise} value={cart.budget.limitPaise === null ? null : cart.budget.limitPaise / 100} min={Math.ceil(cart.totalPaise / 5000) * 50} onSet={(v) => void setBudget(v)} /></label>
                {cart.canUndo && <Button size="sm" tone="outline" onClick={() => void undo()}>Undo last change</Button>}
              </div>
            )}
            {cart.warnings.map((w) => <p key={w} className="mt-3 rounded-xl bg-peach p-3 text-sm">{w}</p>)}
            <TalkToPlate hasFood={cart.items.length > 0} />
            {cart.items.length > 0 && <Checkout className="mt-6" cart={cart} previewUrl="/api/orders/preview" orderUrl="/api/orders" onCart={setCart} onPlaced={(o) => { noteOrder(o); toast('Order placed'); void navigate(`/orders/${o.id}`); }} />}
          </div>
        </div>
        <div className="min-w-0"><Shelf cart={cart} onAdd={(d) => void add(d)} busy={busy} />{cart.items.length > 0 && <FinishPlate cart={cart} />}</div>
      </div>
      {line && <Swaps dishId={swap ? line.dishId : null} name={line.name} onClose={() => setSwap(false)} onPick={(d) => { setSwap(false); setSelected(null); void add(d, false, { dishId: line.dishId, quantity: line.quantity }); }} />}
      {dialog}
    </Page>
  );
}

/** Saves when the thumb is released, not on every step. The limit cannot go below what is already on the plate. */
function BudgetSlider({ value, min, onSet }: { value: number | null; min: number; onSet: (v: number) => void }) {
  const [draft, setDraft] = useState(value ?? min);
  const done = () => { if (draft !== value) onSet(draft); };
  return <span className="flex items-center gap-3"><input type="range" aria-label="Limit for this order in rupees" min={min} max={Math.max(2000, min + 500, value ?? 0)} step={50} value={draft} onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={done} onKeyUp={done} className="h-8 w-full" /><span className="figure w-16 text-right text-lg">{inr(draft * 100)}</span></span>;
}
