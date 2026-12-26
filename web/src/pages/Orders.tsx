import { ArrowLeft, Bell, BellOff, CircleX, Printer, Star, WifiOff } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import type { OrderView } from '../../../shared/types.ts';
import { clock } from '../components/cart.tsx';
import { Genie } from '../components/Genie.tsx';
import { CancelOrder, Timeline } from '../components/orders.tsx';
import { Reorder } from '../components/reorder.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { TrackingScene } from '../components/tracking.tsx';
import { Button, buttonClass, DishPhoto, Empty, Failed, IconButton, SkeletonRows } from '../components/ui.tsx';
import { api, ApiError, post, useLoad } from '../lib/api.ts';
import { cn, dateTime, inr, isActive, STATUS_LABEL } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

const HEADLINE: Record<OrderView['status'], string> = { PLACED: 'Waiting for the restaurant', ACCEPTED: 'The restaurant said yes', PREPARING: 'Your food is being made', OUT_FOR_DELIVERY: 'On its way to you', DELIVERED: 'Delivered. Enjoy!', CANCELLED: 'This order was cancelled' };
const useFresh = (o: OrderView | undefined): OrderView | undefined => { const { orders } = useStore(); return o && (orders[o.id] ?? o); };

/** Counts down on the simulator's own clock. The kitchen in this demo is much faster than the quoted time, and the text says so. */
function Eta({ order }: { order: OrderView }) {
  const seconds = useLoad<{ stageSeconds: number[] }>('/api/simulator').data?.stageSeconds.at(-1);
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = seconds === undefined ? null : Math.max(0, Math.round((Date.parse(order.placedAt) + seconds * 1000 - now) / 1000));
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
      <p role="timer"><span className="block text-sm text-soft">Arrives in, on the demo clock</span><span className="figure text-5xl leading-none">{left === null ? 'Checking' : left > 0 ? clock(left) : 'Any moment'}</span></p>
      <p className="max-w-xs text-sm text-soft">{order.restaurantName} quoted about {order.etaMinutes} minutes. The demo runs that in {seconds === undefined ? 'less time' : `${Math.round(seconds / 6) / 10} minutes`}, so you can watch every step.</p>
    </div>
  );
}

function Rate({ order }: { order: OrderView }) {
  const { noteOrder, toast } = useStore();
  const [rating, setRating] = useState(order.feedback?.rating ?? 0);
  const [busy, setBusy] = useState(false);
  if (order.feedback) return <p className="flex flex-wrap items-center gap-2"><span className="inline-flex" role="img" aria-label={`You rated this ${order.feedback.rating} of 5`}>{[1, 2, 3, 4, 5].map((n) => <Star key={n} className={cn('size-6', n <= order.feedback!.rating ? 'fill-brass text-brass' : 'text-line')} aria-hidden />)}</span><span className="text-soft">{order.feedback.comment ? `“${order.feedback.comment}”` : 'Thank you for rating this.'}</span></p>;
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true);
    const comment = String(new FormData(e.currentTarget).get('comment')).trim();
    try { noteOrder(await post<OrderView>(`/api/orders/${order.id}/feedback`, { rating, ...(comment ? { comment } : {}) })); toast('Thank you. Your rating is saved.'); } catch (err) { toast(err instanceof ApiError ? err.message : 'Could not save your rating.', 'error'); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => void send(e)} className="grid gap-3">
      <fieldset><legend className="mb-1 text-2xl font-display font-bold [font-stretch:88%]">How was it?</legend><div className="-ml-2 flex">{[1, 2, 3, 4, 5].map((n) => <label key={n} className="grid size-12 cursor-pointer place-items-center rounded-full has-focus-visible:outline-3 has-focus-visible:outline-saffron-deep"><input type="radio" name="rating" value={n} checked={rating === n} onChange={() => setRating(n)} className="sr-only" /><Star className={cn('size-7 transition', n <= rating ? 'fill-brass text-brass' : 'text-soft')} aria-hidden /><span className="sr-only">{n} of 5</span></label>)}</div></fieldset>
      {rating > 0 && <div className="flex animate-rise flex-wrap gap-2"><label htmlFor="comment" className="sr-only">Anything to add?</label><input id="comment" name="comment" className="field flex-1 basis-56" maxLength={500} placeholder="Anything to add? Only you can see this." /><Button type="submit" busy={busy}>Save rating</Button></div>}
    </form>
  );
}

export function OrderPage() {
  const { id } = useParams();
  const { data, error, reload } = useLoad<OrderView>(`/api/orders/${id}`);
  const { live, noteOrder, sounds, setSounds } = useStore();
  const order = useFresh(data);
  // After a dropped connection the live stream only sends new changes, so read the order once more.
  useEffect(() => { if (live && id) api<OrderView>(`/api/orders/${id}`).then(noteOrder, () => {}); }, [live, id, noteOrder]);
  return (
    <Page className="max-w-4xl">
      <Link to="/orders" className="mb-4 inline-flex print:hidden min-h-11 items-center gap-2 font-medium text-soft hover:text-ink"><ArrowLeft className="size-5" aria-hidden />All orders</Link>
      {error && <Failed error={error} onRetry={reload} />}
      {!order && !error && <SkeletonRows />}
      {order && (
        <>
          <PageHeader title={HEADLINE[order.status]} action={order.status !== 'CANCELLED' && (isActive(order.status) ? <IconButton label={sounds ? 'Turn order sounds off' : 'Play a sound when the status changes'} aria-pressed={sounds} onClick={() => setSounds(!sounds)}>{sounds ? <Bell className="size-5" aria-hidden /> : <BellOff className="size-5" aria-hidden />}</IconButton> : <Genie mood="celebrating" className="w-24" />)}>{isActive(order.status) ? undefined : `${order.restaurantName}, ${dateTime(order.placedAt)}`}</PageHeader>
          {isActive(order.status) && !live && <p role="status" className="mb-4 flex items-center gap-2 rounded-xl bg-peach p-3"><WifiOff className="size-4" aria-hidden />Connection lost. Reconnecting, and your order carries on.</p>}
          {order.status === 'CANCELLED' ? <p className="mb-8 flex items-center gap-3 rounded-2xl bg-chilli-pale p-5 font-medium text-chilli"><CircleX className="size-6" aria-hidden />Nothing will be delivered for this order.</p> : <><TrackingScene status={order.status} className="mb-6 print:hidden" />{isActive(order.status) && <Eta order={order} />}<div className="mt-8 mb-10" aria-live="polite"><Timeline order={order} /></div></>}
          {order.status === 'DELIVERED' && !order.groupId && <div className="mb-8 border-t border-line pt-6 print:hidden"><Rate order={order} /></div>}
          <p className="mb-4 hidden text-lg print:block">Twiggy Genie receipt. {order.restaurantName}, {dateTime(order.placedAt)}. Simulated order, no payment was taken.</p>
          <ul className="border-t border-line">{order.items.map((i, n) => <li key={n} className="flex items-center gap-3 border-b border-line py-3"><DishPhoto name={i.name} sizes="56px" className="size-14 rounded-full" /><span className="min-w-0 flex-1">{i.quantity} × {i.name}{i.memberName && <span className="block text-sm text-soft">for {i.memberName}</span>}</span><span className="tabular-nums">{inr(i.unitPricePaise * i.quantity)}</span></li>)}</ul>
          <p className="figure flex justify-between py-4 text-3xl"><span>Total</span><span>{inr(order.totalPaise)}</span></p>
          <dl className="mb-6 grid gap-x-8 gap-y-3 text-soft sm:grid-cols-2"><div><dt className="text-sm">Delivering to</dt><dd className="text-ink">{order.address}</dd></div><div><dt className="text-sm">Order number</dt><dd className="text-ink">{order.id}</dd></div></dl>
          <div className="flex flex-wrap gap-2 print:hidden"><Button tone="outline" onClick={() => print()}><Printer className="size-5" aria-hidden />Print receipt</Button><CancelOrder order={order} onDone={noteOrder} />{!isActive(order.status) && !order.groupId && <Reorder orderId={order.id} />}</div>
        </>
      )}
    </Page>
  );
}

function OrderRow({ saved }: { saved: OrderView }) {
  const o = useFresh(saved)!;
  return (
    <li><Link to={`/orders/${o.id}`} className="flex items-center gap-4 border-b border-line py-4 hover:bg-sand/50">
      <DishPhoto name={o.items[0]?.name ?? o.cuisine} sizes="72px" className="size-18 rounded-full" />
      <span className="min-w-0 flex-1"><span className="block truncate font-display text-2xl leading-tight font-bold [font-stretch:88%]">{o.restaurantName}</span><span className="block truncate text-soft">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</span><span className="text-sm text-soft">{dateTime(o.placedAt)}</span></span>
      <span className="shrink-0 text-right"><span className="figure block text-xl">{inr(o.totalPaise)}</span><span className={cn('text-sm font-semibold', o.status === 'CANCELLED' ? 'text-chilli' : o.status === 'DELIVERED' ? 'text-leaf' : 'text-ember')}>{STATUS_LABEL[o.status]}</span></span>
    </Link></li>
  );
}
export function OrdersPage() {
  const { data, error, reload } = useLoad<OrderView[]>('/api/orders');
  return (
    <Page className="max-w-4xl">
      <PageHeader title="Your orders" />
      {error && <Failed error={error} onRetry={reload} />}
      {!data && !error && <SkeletonRows />}
      {data?.length === 0 && <Empty mood="tracking" title="No orders yet" action={<Link to="/genie" className={buttonClass()}>Ask Genie</Link>}>Your first one will show up here, with live tracking.</Empty>}
      {data && data.length > 0 && <ul className="border-t border-line">{data.map((o) => <OrderRow key={o.id} saved={o} />)}</ul>}
    </Page>
  );
}
