import { RotateCcw, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { MealCheck } from '../../../shared/types.ts';
import { useLoad } from '../lib/api.ts';
import { cn, inr } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Dialog, Failed, SkeletonRows } from './ui.tsx';
import { useApplyPlate } from './whatif.tsx';

/** What changed since a meal was last eaten or saved. Dishes that cannot be ordered are named with the reason. */
export function MealCheckList({ check: c }: { check: MealCheck }) {
  const change = c.totalPaise - c.lines.filter((l) => !l.problem).reduce((s, l) => s + l.pricePaiseThen * l.quantity, 0);
  return (
    <div>
      <ul className="divide-y divide-line border-y border-line">
        {c.lines.map((l) => (
          <li key={l.dishId} className="flex items-start justify-between gap-3 py-2.5">
            <span className={cn(l.problem && 'text-soft')}><span className={cn(l.problem && 'line-through')}>{l.quantity} × {l.name}</span>{l.problem && <span className="block text-sm text-chilli">{l.problem}</span>}</span>
            <span className="shrink-0 text-right tabular-nums">{l.pricePaise === null ? 'Off the menu' : inr(l.pricePaise * l.quantity)}{l.pricePaise !== null && l.pricePaise !== l.pricePaiseThen && <span className="block text-sm text-ember">was {inr(l.pricePaiseThen * l.quantity)}</span>}</span>
          </li>
        ))}
      </ul>
      {[...c.problems, ...c.warnings].map((p) => <p key={p} className="mt-3 flex gap-2 rounded-xl bg-peach p-3 text-sm"><TriangleAlert className="size-4 shrink-0 translate-y-0.5" aria-hidden />{p}</p>)}
      {c.ready.length > 0 && <p className="figure flex justify-between pt-3 text-2xl"><span>Today</span><span>{inr(c.totalPaise)}</span></p>}
      {c.ready.length > 0 && change !== 0 && <p className="text-sm text-soft">{inr(Math.abs(change))} {change > 0 ? 'more' : 'less'} than before for the same dishes.</p>}
    </div>
  );
}

/** Order again: today's menu is checked first, the plate is replaced only on a tap, and checkout still asks for a fresh yes. */
export function Reorder({ orderId }: { orderId: string }) {
  const [open, setOpen] = useState(false);
  const { cart } = useStore();
  const { data, error, reload } = useLoad<MealCheck>(open ? `/api/orders/${orderId}/reorder` : null);
  const { apply, busy } = useApplyPlate();
  const navigate = useNavigate();
  return (
    <>
      <Button tone="outline" size="sm" onClick={() => setOpen(true)}><RotateCcw className="size-4" aria-hidden />Order again</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Order this again?" description="Checked against today’s menu, prices and your food rules.">
        {error ? <Failed error={error} onRetry={reload} /> : !data ? <SkeletonRows rows={2} className="h-12" /> : <>
          <MealCheckList check={data} />
          {data.ready.length > 0 && Boolean(cart?.items.length) && <p className="mt-3 text-sm text-soft">This replaces what is on your plate now. You can undo it.</p>}
          <div className="mt-5 flex justify-end gap-2"><Button tone="outline" onClick={() => setOpen(false)}>Not now</Button>{data.ready.length > 0 && <Button busy={busy !== null} onClick={() => void apply('again', { lines: data.ready }).then((ok) => { if (ok) { setOpen(false); void navigate('/thali'); } })}>Put it on my plate</Button>}</div>
        </>}
      </Dialog>
    </>
  );
}
