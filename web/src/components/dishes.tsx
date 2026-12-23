import { ArrowRightLeft, Clock, Plus, Scale, Star, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { DishView, Substitute } from '../../../shared/types.ts';
import { useLoad } from '../lib/api.ts';
import { allergenLabel, cn, inr } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Heat } from './art.tsx';
import { Button, buttonClass, Delta, DietMark, Dialog, DishPhoto, Failed, IconButton, SkeletonRows, Stepper } from './ui.tsx';

function Facts({ dish }: { dish: DishView }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
      <span className="inline-flex items-center gap-1"><Star className="size-3.5 fill-brass text-brass" aria-hidden /><span className="sr-only">Rated</span>{dish.rating.toFixed(1)}</span>
      {dish.etaMinutes !== null && <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{dish.etaMinutes} min</span>}
      <Heat level={dish.spiceLevel} />
    </p>
  );
}

interface AddProps { onAdd: (d: DishView) => void; onChange?: (dishId: string, q: number) => void; quantity?: number; busy?: boolean }
const AddControl = ({ dish, onAdd, onChange, quantity, busy }: AddProps & { dish: DishView }) => quantity && onChange
  ? <Stepper name={dish.name} quantity={quantity} busy={busy} onChange={(q) => onChange(dish.id, q)} />
  : <Button size="sm" busy={busy} disabled={!dish.isOpen} onClick={() => onAdd(dish)} aria-label={`Add ${dish.name} from ${dish.restaurantName}`}>{!busy && <Plus className="size-4" aria-hidden />}{dish.isOpen ? 'Add' : 'Closed'}</Button>;

function CompareToggle({ dish }: { dish: DishView }) {
  const { compare, toggleCompare } = useStore();
  const on = compare.some((d) => d.id === dish.id);
  return <IconButton label={on ? `Stop comparing ${dish.name}` : `Compare ${dish.name}`} aria-pressed={on} onClick={() => toggleCompare(dish)} className={cn('size-10 rounded-full text-soft', on && 'bg-ink text-paper hover:bg-ink')}><Scale className="size-4" aria-hidden /></IconButton>;
}

/** A dish as it would sit on the table: a bowl cut off by the edge of the card, with the price in the open space. */
export function DishCard({ dish, index, className, ...add }: { dish: DishView; index?: number; className?: string } & AddProps) {
  // Rating and time are already on the card, so only the other reasons are repeated.
  const why = dish.reason?.split(' · ').filter((r) => !/^(rated|about)\b/.test(r)).join(', ');
  return (
    <article draggable onDragStart={(e) => { e.dataTransfer.setData('text/dish', dish.id); e.dataTransfer.effectAllowed = 'copyMove'; }} className={cn('group relative flex min-w-0 flex-col overflow-hidden rounded-3xl bg-paper p-4 shadow-lift', className)}>
      <div className="relative h-32">
        <span className="katori absolute -top-9 -right-9 size-42 rounded-full p-1.5 shadow-float transition-transform duration-500 group-hover:-rotate-6"><DishPhoto name={dish.name} sizes="170px" className="size-full rounded-full" /></span>
        {index !== undefined && <span className="figure relative block text-3xl leading-none text-ember" aria-label={`Option ${index}`}>{index}</span>}
        <span className="figure absolute bottom-1 left-0 rounded-lg bg-paper pr-2 text-2xl leading-none">{inr(dish.pricePaise)}</span>
      </div>
      <div className="mt-2 flex flex-1 flex-col gap-1.5">
        <h3 className="flex items-start gap-1.5 text-xl leading-[1.1]"><span className="pt-0.5"><DietMark type={dish.vegType} /></span>{dish.name}</h3>
        <Link to={`/restaurants/${dish.restaurantId}`} className="truncate text-sm text-soft hover:text-ink hover:underline">{dish.restaurantName}</Link>
        <Facts dish={dish} />
        {why && <p className="text-sm text-leaf first-letter:uppercase">{why}</p>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-2"><AddControl dish={dish} {...add} /><CompareToggle dish={dish} /></div>
      </div>
    </article>
  );
}

/** Menu row, used on restaurant menus. */
export function DishRow({ dish, blockedBy, extra, ...add }: { dish: DishView; blockedBy?: string[]; extra?: ReactNode } & AddProps) {
  const blocked = Boolean(blockedBy?.length);
  return (
    <li className="flex gap-4 border-b border-line py-5 last:border-0">
      <div className={cn('min-w-0 flex-1', blocked && 'opacity-80')}>
        <h3 className="flex items-start gap-2 text-2xl leading-[1.1]"><span className="pt-1"><DietMark type={dish.vegType} /></span>{dish.name}</h3>
        <p className="figure my-1 text-xl">{inr(dish.pricePaise)}</p>
        <Facts dish={dish} />
        <p className="mt-1.5 text-sm text-soft">{dish.allergens.length ? `Contains ${dish.allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}` : 'No listed allergens'}{dish.jainFriendly && <span className="text-leaf">. Jain friendly</span>}</p>
        {blocked && <p className="mt-1.5 text-sm font-medium text-chilli">{blockedBy!.join(' ')}</p>}
        {!blocked && extra}
      </div>
      <div className="flex w-28 shrink-0 flex-col items-center gap-2 sm:w-32">
        <span className="katori block aspect-square w-full rounded-full p-1"><DishPhoto name={dish.name} className={cn('size-full rounded-full', blocked && 'grayscale')} /></span>
        {!blocked && <AddControl dish={dish} {...add} />}
      </div>
    </li>
  );
}

/** Similar dishes for one the user cannot or does not want to have, with the real differences. */
export function Swaps({ dishId, name, onPick, onClose }: { dishId: string | null; name: string; onPick: (d: DishView) => void; onClose: () => void }) {
  const { data, error, reload } = useLoad<{ dish: DishView; substitutes: Substitute[] }>(dishId ? `/api/dishes/${dishId}/substitutes` : null);
  const list = data?.substitutes;
  return (
    <Dialog open={dishId !== null} onClose={onClose} title={`Instead of ${name}`} description="Closest dishes that fit your food rules. Differences are measured against it.">
      {error ? <Failed error={error} onRetry={reload} /> : !list ? <SkeletonRows rows={3} /> : !list.length ? <p className="text-soft">Nothing similar fits your food rules in an open kitchen right now.</p> : (
        <ul className="divide-y divide-line">
          {list.map((s) => (
            <li key={s.dish.id} className="flex items-center gap-3 py-3">
              <span className="katori size-16 shrink-0 rounded-full p-0.5"><DishPhoto name={s.dish.name} className="size-full rounded-full" /></span>
              <div className="min-w-0 flex-1"><p className="flex items-start gap-1.5 leading-snug font-semibold"><span className="pt-0.5"><DietMark type={s.dish.vegType} /></span>{s.dish.name}</p><p className="truncate text-sm text-soft">{s.sameRestaurant ? 'Same kitchen' : s.dish.restaurantName}</p>
                <p className="flex flex-wrap gap-x-3"><Delta value={s.change.pricePaise} unit="money" goodWhen="lower" /><Delta value={s.change.etaMinutes} unit="min" goodWhen="lower" /><Delta value={s.change.rating} unit="star" goodWhen="higher" />{s.change.spice !== 0 && <Delta value={s.change.spice} unit="spice" goodWhen="neither" />}</p></div>
              <Button size="sm" tone="outline" onClick={() => onPick(s.dish)} aria-label={`Use ${s.dish.name} instead`}><ArrowRightLeft className="size-4" aria-hidden />Use</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Dishes set aside for comparing. The best value in each row is marked by comparing the numbers, nothing else. */
export function CompareTray({ onAdd }: { onAdd: (d: DishView) => void }) {
  const { compare, toggleCompare, clearCompare } = useStore();
  const [open, setOpen] = useState(false);
  if (!compare.length) return null;
  const best = (f: (d: DishView) => number | null, low: boolean) => { const v = compare.map(f).filter((x) => x !== null); return v.length > 1 && new Set(v).size > 1 ? (low ? Math.min(...v) : Math.max(...v)) : null; };
  const rows: [string, (d: DishView) => ReactNode, ((d: DishView) => number | null)?, boolean?][] = [
    ['Price', (d) => <span className="figure text-xl">{inr(d.pricePaise)}</span>, (d) => d.pricePaise, true], ['Arrives in', (d) => (d.etaMinutes === null ? 'Not known' : `${d.etaMinutes} min`), (d) => d.etaMinutes, true], ['Dish rating', (d) => d.rating.toFixed(1), (d) => d.rating, false],
    ['Spice', (d) => <Heat level={d.spiceLevel} />], ['Contains', (d) => (d.allergens.length ? d.allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ') : 'No listed allergens')], ['Jain friendly', (d) => (d.jainFriendly ? 'Yes' : 'No')], ['Kitchen', (d) => d.restaurantName],
  ];
  return (
    <>
      <div className="fixed bottom-24 left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 animate-rise items-center gap-3 rounded-full bg-night py-1.5 pr-1.5 pl-3 text-cream shadow-float lg:bottom-6">
        <span className="flex -space-x-3">{compare.map((d) => <DishPhoto key={d.id} name={d.name} className="size-9 rounded-full ring-2 ring-night" />)}</span>
        <button type="button" className={cn(buttonClass('primary', 'sm'), 'rounded-full')} disabled={compare.length < 2} onClick={() => setOpen(true)}>{compare.length < 2 ? 'Pick one more' : `Compare ${compare.length}`}</button>
        <IconButton label="Clear comparison" className="size-10 rounded-full hover:bg-white/10" onClick={clearCompare}><X className="size-4" aria-hidden /></IconButton>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Side by side" wide>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Dish comparison">
          <table className="w-full min-w-[30rem] table-fixed text-left">
            <thead><tr><td className="w-24" />{compare.map((d) => <th key={d.id} scope="col" className="p-2 align-bottom"><span className="katori mb-2 block size-24 rounded-full p-1"><DishPhoto name={d.name} className="size-full rounded-full" /></span><span className="flex items-start gap-1.5 font-display text-xl leading-[1.05]"><DietMark type={d.vegType} />{d.name}</span></th>)}</tr></thead>
            <tbody>{rows.map(([label, show, num, low]) => { const win = num ? best(num, Boolean(low)) : null; return <tr key={label} className="border-t border-line align-top"><th scope="row" className="py-2.5 text-sm font-medium text-soft">{label}</th>{compare.map((d) => <td key={d.id} className={cn('p-2.5', win !== null && num!(d) === win && 'bg-leaf-pale font-semibold text-leaf')}>{show(d)}{win !== null && num!(d) === win && <span className="sr-only"> best of these</span>}</td>)}</tr>; })}
              <tr className="border-t border-line"><td />{compare.map((d) => <td key={d.id} className="p-2.5"><div className="flex flex-wrap gap-2"><Button size="sm" disabled={!d.isOpen} onClick={() => { onAdd(d); setOpen(false); }} aria-label={`Add ${d.name} from ${d.restaurantName}`}>Add</Button><Button size="sm" tone="ghost" onClick={() => { toggleCompare(d); if (compare.length < 3) setOpen(false); }}>Remove</Button></div></td>)}</tr></tbody>
          </table>
        </div>
      </Dialog>
    </>
  );
}
