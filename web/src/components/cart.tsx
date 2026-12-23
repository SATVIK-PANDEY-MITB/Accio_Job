import { ArrowRightLeft, Bookmark, Clock, Leaf, MapPin, TriangleAlert, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import type { CartView, OrderView, PreviewView } from '../../../shared/types.ts';
import { api, ApiError, post } from '../lib/api.ts';
import { cn, inr } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Swaps } from './dishes.tsx';
import { Checks } from './found.tsx';
import { Plate, plateItems, PlateTotals } from './plate.tsx';
import { Button, buttonClass, DietMark, Dialog, DishPhoto, Money, Skeleton, Stepper } from './ui.tsx';
import { useUndo } from './whatif.tsx';

const say = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

/** Cart changes for the personal cart (`/api/cart`) or a group cart (`/api/groups/:id`). All rules are checked by the server. */
export function useCartActions(base: string, onCart: (c: CartView) => void) {
  const { toast } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ dishId: string; name: string; message: string } | null>(null);

  const undo = useUndo();
  /** `instead` takes that dish off the plate in the same step, so the plate is never half changed. */
  const add = useCallback(async (dish: { id: string; name: string }, replaceCart = false, instead?: { dishId: string; quantity: number }) => {
    setBusy(dish.id);
    try {
      const c = await post<CartView>(`${base}/items`, { dishId: dish.id, quantity: instead?.quantity ?? 1, replaceCart, ...(instead && !replaceCart ? { replaceDishId: instead.dishId } : {}) });
      onCart(c); toast(`${dish.name} added`, 'ok', c.canUndo ? { label: 'Undo', run: () => void undo() } : undefined);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CART_RESTAURANT_CONFLICT' && !replaceCart) setConflict({ dishId: dish.id, name: dish.name, message: e.message.replace(/ Set replace_cart.*$/, '') });
      else toast(say(e), 'error');
    } finally { setBusy(null); }
  // `undo` is rebuilt on every render and only used after a click.
  }, [base, onCart, toast]);
  const change = useCallback(async (dishId: string, quantity: number) => {
    setBusy(dishId);
    try { onCart(await api<CartView>(`${base}/items/${dishId}`, { method: 'PATCH', body: { quantity } })); } catch (e) { toast(say(e), 'error'); } finally { setBusy(null); }
  }, [base, onCart, toast]);

  const dialog = (
    <Dialog open={conflict !== null} onClose={() => setConflict(null)} title="Start a new cart?" description={conflict?.message}>
      <p className="mb-5">Adding {conflict?.name} will empty the cart first.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button tone="outline" onClick={() => setConflict(null)}>Keep my cart</Button>
        <Button onClick={() => { const c = conflict!; setConflict(null); void add({ id: c.dishId, name: c.name }, true); }}>Start new cart</Button>
      </div>
    </Dialog>
  );
  return { add, change, busy, dialog };
}
export function useMyCart() {
  const { setCart } = useStore();
  return useCartActions('/api/cart', setCart);
}

export function CartLines({ cart, change, busy, canEdit = () => true, onSwap }: { cart: CartView; change: (dishId: string, q: number) => void; busy: string | null; canEdit?: (memberId: string | null) => boolean; onSwap?: (line: { dishId: string; name: string; quantity: number }) => void }) {
  return (
    <ul className="grid gap-4">
      {cart.items.map((i) => (
        <li key={i.itemId} className="flex animate-rise gap-3">
          <span className="katori size-14 shrink-0 rounded-full p-0.5"><DishPhoto name={i.name} sizes="56px" className="size-full rounded-full" /></span>
          <div className="min-w-0 flex-1">
            <p className="flex items-start gap-1.5 leading-snug font-semibold"><span className="pt-0.5"><DietMark type={i.vegType} /></span>{i.name}</p>
            {i.memberName && <p className="text-sm text-soft">for {i.memberName}</p>}
            <div className="mt-1.5 flex items-center justify-between gap-2">
              {canEdit(i.memberId) ? <span className="flex items-center gap-1"><Stepper name={i.name} quantity={i.quantity} busy={busy === i.dishId} onChange={(q) => change(i.dishId, q)} />{onSwap && <button type="button" onClick={() => onSwap(i)} aria-label={`Swap ${i.name}`} title="Swap this dish" className="grid size-9 place-items-center rounded-full text-soft hover:bg-sand hover:text-ink"><ArrowRightLeft className="size-4" aria-hidden /></button>}</span> : <span className="text-soft">× {i.quantity}</span>}
              <Money paise={i.lineTotalPaise} className="text-lg" />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}

const secondsLeft = (iso: string) => Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000));
export function useCountdown(iso: string | null): number {
  const [left, setLeft] = useState(() => (iso ? secondsLeft(iso) : 0));
  useEffect(() => { if (!iso) return; setLeft(secondsLeft(iso)); const t = setInterval(() => setLeft(secondsLeft(iso)), 1000); return () => clearInterval(t); }, [iso]);
  return left;
}
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

type PlaceResponse = { placed: true; order: OrderView } | { placed: false; secondConfirmationId: string; reasons: string[]; totalPaise: number };
/** Preview, approval and (for large orders) a second approval. Confirmation ids stay in memory and are useless once the cart changes. */
export function Checkout({ cart, previewUrl, orderUrl, onPlaced, onCart, className }: { cart: CartView; previewUrl: string; orderUrl: string; onPlaced: (o: OrderView) => void; onCart: (c: CartView) => void; className?: string }) {
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [second, setSecond] = useState<{ id: string; reasons: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { online } = useStore();
  const left = useCountdown(preview?.expiresAt ?? null);
  const stale = preview !== null && preview.cart.version !== cart.version;
  const close = () => { setPreview(null); setSecond(null); };

  const review = async () => {
    setBusy(true); setError(null); setSecond(null);
    try { const p = await post<PreviewView>(previewUrl); setPreview(p); onCart(p.cart); } catch (e) { setError(say(e)); setPreview(null); } finally { setBusy(false); }
  };
  const place = async () => {
    setBusy(true); setError(null);
    try {
      const r = await post<PlaceResponse>(orderUrl, { confirmationId: preview!.confirmationId, ...(second ? { secondConfirmationId: second.id } : {}) });
      if (r.placed) { close(); onPlaced(r.order); } else setSecond({ id: r.secondConfirmationId, reasons: r.reasons });
    } catch (e) { setError(say(e)); close(); } finally { setBusy(false); }
  };

  return (
    <div className={className}>
      {error && <p role="alert" className="mb-3 flex gap-2 rounded-xl bg-chilli-pale p-3 text-sm text-chilli"><TriangleAlert className="size-4 shrink-0 translate-y-0.5" aria-hidden />{error}</p>}
      <Button className="w-full" busy={busy && !preview} disabled={!online} onClick={review}>Review order, {inr(cart.totalPaise)}</Button>
      {!online && <p className="mt-2 text-center text-sm text-soft">You are offline. Checkout opens again when you reconnect.</p>}
      <Dialog open={preview !== null} onClose={close} title={second ? 'Are you sure?' : 'Check your order'} description={second ? undefined : `From ${preview?.cart.restaurant?.name ?? ''}`}>
        {preview && !second && (
          <>
            <ul className="divide-y divide-line border-y border-line">
              {preview.cart.items.map((i) => <li key={i.itemId} className="flex justify-between gap-3 py-2.5"><span>{i.quantity} × {i.name}{i.memberName && <span className="text-soft"> ({i.memberName})</span>}</span><span className="tabular-nums">{inr(i.lineTotalPaise)}</span></li>)}
            </ul>
            <p className="flex justify-between py-3 figure text-2xl"><span>Total</span><span>{inr(preview.cart.totalPaise)}</span></p>
            <p className="flex gap-2 text-soft"><MapPin className="size-5 shrink-0" aria-hidden />{preview.address}</p>
            <p className="mt-1.5 flex gap-2 text-soft"><Clock className="size-5 shrink-0" aria-hidden />About {preview.cart.etaMinutes} minutes</p>
            <h3 className="mt-5 mb-2.5 text-xl">Checked just now</h3>
            <Checks checks={preview.checks} />
          </>
        )}
        {second && preview && <p className="text-lg">You are about to pay <strong>{inr(preview.cart.totalPaise)}</strong>.</p>}
        {(second?.reasons ?? preview?.secondConfirmationReasons ?? []).map((r) => <p key={r} className="mt-3 rounded-xl bg-peach p-3">{r}</p>)}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          {preview && !stale && left > 0 && <span className="mr-auto text-sm text-soft tabular-nums max-sm:basis-full">Price held for {clock(left)}</span>}
          {stale || left === 0
            ? <><p className="mr-auto text-sm text-chilli">{stale ? 'The cart changed since this preview.' : 'This preview has expired.'}</p><Button busy={busy} onClick={review}>Preview again</Button></>
            : <><Button tone="outline" onClick={close}>Not yet</Button><Button busy={busy} disabled={!online} onClick={place}>{second ? `Yes, pay ${inr(preview!.cart.totalPaise)}` : 'Place order'}</Button></>}
        </div>
      </Dialog>
    </div>
  );
}

function SavePlate({ suggested }: { suggested: string }) {
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true);
    const f = new FormData(e.currentTarget);
    try { await post('/api/saved-meals', { name: String(f.get('name')), collection: String(f.get('collection')) || undefined }); toast('Plate saved'); setOpen(false); } catch (err) { toast(say(err), 'error'); } finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium linkish" onClick={() => setOpen(true)}><Bookmark className="size-4" aria-hidden />Save plate</button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Save this plate" description="Prices, opening hours and your food rules are checked again whenever you bring it back.">
        <form onSubmit={(e) => void save(e)} className="grid gap-4">
          <div><label htmlFor="plate-name" className="mb-1.5 block font-semibold">Name</label><input id="plate-name" name="name" className="field" required maxLength={60} defaultValue={suggested} /></div>
          <div><label htmlFor="plate-collection" className="mb-1.5 block font-semibold">Collection</label><input id="plate-collection" name="collection" className="field" maxLength={40} list="collections" defaultValue="My plates" /><datalist id="collections">{['My plates', 'Weeknight dinners', 'Office lunch', 'Cheat day'].map((c) => <option key={c} value={c} />)}</datalist></div>
          <Button type="submit" busy={busy}>Save plate</Button>
        </form>
      </Dialog>
    </>
  );
}

/** The live personal cart, used by the right panel, the mobile drawer and the cart page. */
export function MyCart({ onNavigate, wide }: { onNavigate?: () => void; wide?: boolean }) {
  const { cart, setCart, noteOrder, toast } = useStore();
  const { add, change, busy, dialog } = useMyCart();
  const undo = useUndo();
  const navigate = useNavigate();
  const [swap, setSwap] = useState<{ dishId: string; name: string; quantity: number } | null>(null);
  if (!cart) return <div className="grid gap-4" role="status" aria-label="Loading cart"><Skeleton className="mx-auto aspect-square w-56 rounded-full" /><Skeleton className="h-16" /><Skeleton className="h-12" /></div>;
  const undoButton = cart.canUndo && <button type="button" onClick={() => void undo()} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium linkish"><Undo2 className="size-4" aria-hidden />Undo</button>;
  if (!cart.restaurant || !cart.items.length) {
    return (
      <div className="grid justify-items-center gap-4 pb-6 text-center">
        <Plate items={[]} totalPaise={0} className="max-w-60" />
        <p className="max-w-60 text-soft">Ask Genie for something, or pick a dish from a menu.</p>
        <div className="flex flex-wrap items-center justify-center gap-3"><Link to="/thali" onClick={onNavigate} className={buttonClass('outline', 'sm')}>Build a thali</Link>{undoButton}</div>
      </div>
    );
  }
  const clear = async () => { try { const c = await api<CartView>('/api/cart', { method: 'DELETE' }); setCart(c); toast('Cart emptied', 'ok', c.canUndo ? { label: 'Undo', run: () => void undo() } : undefined); } catch (e) { toast(say(e), 'error'); } };
  return (
    <div className={cn('grid gap-5', wide && 'lg:grid-cols-[minmax(0,1fr)_23rem] lg:gap-14')}>
      <div className={cn(wide && 'lg:order-2')}>
        <Plate items={plateItems(cart)} totalPaise={cart.totalPaise} limitPaise={cart.budget.limitPaise} className={cn('mx-auto', wide ? 'max-w-xs' : 'max-w-56')} />
        <PlateTotals cart={cart} className="mt-4" />
      </div>
      <div className="grid content-start gap-5">
        <div className="flex items-baseline justify-between gap-3 border-t border-line pt-4 lg:data-[wide=true]:border-t-0 lg:data-[wide=true]:pt-0" data-wide={wide}>
          <Link to={`/restaurants/${cart.restaurant.id}`} onClick={onNavigate} className="min-w-0 truncate font-semibold linkish">{cart.restaurant.name}</Link>
          <button type="button" onClick={() => void clear()} className="min-h-9 shrink-0 text-sm text-soft underline underline-offset-4 hover:text-chilli">Empty cart</button>
        </div>
        <CartLines cart={cart} change={(id, q) => void change(id, q)} busy={busy} onSwap={setSwap} />
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1"><SavePlate suggested={cart.items.slice(0, 2).map((i) => i.name.replace(/ \(.*\)$/, '')).join(' and ').slice(0, 60)} /><Link to="/what-if" onClick={onNavigate} className="inline-flex min-h-9 items-center text-sm font-medium linkish">Try what-if</Link>{undoButton}</div>
        <div className="grid gap-3 border-t border-line pt-4">
          {cart.warnings.map((w) => <p key={w} className="flex gap-2 rounded-xl bg-peach p-3 text-sm"><TriangleAlert className="size-4 shrink-0 translate-y-0.5" aria-hidden />{w}</p>)}
          {!cart.restaurant.isOpen && <p className="flex gap-2 rounded-xl bg-chilli-pale p-3 text-sm text-chilli"><Leaf className="size-4 shrink-0" aria-hidden />This restaurant is closed right now.</p>}
          <p className="text-sm text-soft">Menu prices only. No delivery fee is charged.</p>
          <Checkout cart={cart} previewUrl="/api/orders/preview" orderUrl="/api/orders" onCart={setCart} onPlaced={(o) => { noteOrder(o); toast('Order placed'); onNavigate?.(); void navigate(`/orders/${o.id}`); }} />
        </div>
      </div>
      <Swaps dishId={swap?.dishId ?? null} name={swap?.name ?? ''} onClose={() => setSwap(null)} onPick={(d) => { const s = swap!; setSwap(null); void add(d, false, { dishId: s.dishId, quantity: s.quantity }); }} />
      {dialog}
    </div>
  );
}
