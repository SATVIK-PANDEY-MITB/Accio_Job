import { Bike, ChefHat, CircleCheck, CircleX, ClipboardCheck, Home, ReceiptText, WifiOff } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ORDER_STAGES, type OrderView } from '../../../shared/types.ts';
import { ApiError, post } from '../lib/api.ts';
import { cn, inr, isActive, STATUS_LABEL, time } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, buttonClass, Dialog } from './ui.tsx';

const ICONS = { PLACED: ReceiptText, ACCEPTED: ClipboardCheck, PREPARING: ChefHat, OUT_FOR_DELIVERY: Bike, DELIVERED: Home };

export function Timeline({ order }: { order: OrderView }) {
  const at = new Map(order.timeline.map((t) => [t.status, t.at]));
  const now = ORDER_STAGES.indexOf(order.status as (typeof ORDER_STAGES)[number]);
  return (
    <ol className="grid grid-cols-5" aria-label="Order progress">
      {ORDER_STAGES.map((s, i) => {
        const Icon = ICONS[s];
        const done = Boolean(at.get(s));
        return (
          <li key={s} aria-current={i === now ? 'step' : undefined} className="relative grid justify-items-center gap-1.5 text-center">
            {i > 0 && <span aria-hidden className="absolute top-5 right-1/2 h-1 w-full -translate-y-1/2 overflow-hidden bg-sand"><span className={cn('block h-full bg-saffron transition-[width] duration-1000', done ? 'w-full' : 'w-0')} /></span>}
            <span className={cn('relative z-10 grid size-10 place-items-center rounded-full transition-colors duration-700', done ? 'bg-saffron text-char' : 'bg-sand text-soft', i === now && isActive(order.status) && 'ring-4 ring-peach')}><Icon className="size-5" aria-hidden /></span>
            <span className={cn('px-0.5 text-xs leading-tight sm:text-sm', done ? 'font-semibold' : 'text-soft')}>{STATUS_LABEL[s]}</span>
            <span className="text-xs text-soft tabular-nums">{at.get(s) ? time(at.get(s)!) : <span className="sr-only">Not yet</span>}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function CancelOrder({ order, onDone }: { order: OrderView; onDone: (o: OrderView) => void }) {
  const { toast } = useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!order.cancellable) return null;
  const cancel = async () => {
    setBusy(true);
    try { onDone(await post<OrderView>(`/api/orders/${order.id}/cancel`)); toast('Order cancelled'); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not cancel the order.', 'error'); } finally { setBusy(false); setOpen(false); }
  };
  return (
    <>
      <Button tone="danger" size="sm" onClick={() => setOpen(true)}>Cancel order</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Cancel this order?" description={`${order.restaurantName}, ${inr(order.totalPaise)}`}>
        <div className="flex justify-end gap-2"><Button tone="outline" onClick={() => setOpen(false)}>Keep it</Button><Button tone="danger" busy={busy} onClick={cancel}>Yes, cancel</Button></div>
      </Dialog>
    </>
  );
}

/** Order card inside the chat. It follows the live order, not the snapshot saved with the message. */
export function OrderCard({ order: saved }: { order: OrderView }) {
  const { orders, noteOrder, live } = useStore();
  const order = orders[saved.id] ?? saved;
  return (
    <article className="rounded-3xl bg-paper p-4 shadow-lift sm:p-6" aria-label={`Order ${order.id}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="text-2xl leading-none">{order.restaurantName}</h3><p className="text-sm text-soft">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p></div>
        <span className="figure text-2xl">{inr(order.totalPaise)}</span>
      </div>
      {order.status === 'CANCELLED' ? <p className="flex items-center gap-2 font-semibold text-chilli"><CircleX className="size-5" aria-hidden />Cancelled</p> : <Timeline order={order} />}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link to={`/orders/${order.id}`} className={buttonClass('outline', 'sm')}>Order details</Link>
        <CancelOrder order={order} onDone={noteOrder} />
        {isActive(order.status) && !live && <span className="inline-flex items-center gap-1.5 text-sm text-soft"><WifiOff className="size-4" aria-hidden />Reconnecting</span>}
        {order.status === 'DELIVERED' && <span className="inline-flex items-center gap-1.5 text-sm text-leaf"><CircleCheck className="size-4" aria-hidden />Enjoy your meal</span>}
      </div>
    </article>
  );
}
