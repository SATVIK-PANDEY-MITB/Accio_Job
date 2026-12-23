import { useState, type DragEvent, type ReactNode } from 'react';
import type { CartView, VegType } from '../../../shared/types.ts';
import { cn, inr } from '../lib/format.ts';
import { DietMark, DishPhoto, Money } from './ui.tsx';

/** One dish on the plate. Cart lines, planner lines and landing-page samples all fit this shape. */
export interface PlateItem { dishId: string; name: string; vegType: VegType; quantity: number; pricePaise: number; note?: string }
export const plateItems = (cart: CartView): PlateItem[] => cart.items.map((i) => ({ dishId: i.dishId, name: i.name, vegType: i.vegType, quantity: i.quantity, pricePaise: i.unitPricePaise, ...(i.memberName ? { note: i.memberName } : {}) }));

/** Rice, bread and one-dish meals sit in the middle of a thali. Everything else goes in bowls around it. */
const CENTRE = [/biryani|thali|dosa|bhature|khichdi|bowl|pav bhaji|idli|upma|paratha/i, /rice|noodles/i, /roll|salad/i];
const weight = (name: string) => { const i = CENTRE.findIndex((re) => re.test(name)); return i < 0 ? CENTRE.length : i; };
const MAX_BOWLS = 7;

export function layOut(items: PlateItem[]): { item: PlateItem; x: number; y: number; size: number }[] {
  if (!items.length) return [];
  if (items.length === 1) return [{ item: items[0]!, x: 50, y: 50, size: 60 }];
  if (items.length === 3) {
    const big = items.reduce((a, b) => (weight(b.name) < weight(a.name) ? b : a));
    const [left, right] = items.filter((i) => i !== big) as [PlateItem, PlateItem];
    return [{ item: big, x: 50, y: 64, size: 44 }, { item: left, x: 29, y: 31, size: 31 }, { item: right, x: 71, y: 31, size: 31 }];
  }
  const middle = items.reduce((a, b) => (weight(b.name) < weight(a.name) ? b : a));
  const rest = items.filter((i) => i !== middle).slice(0, MAX_BOWLS);
  const size = rest.length > 5 ? 23 : rest.length > 3 ? 26 : 29;
  const start = rest.length === 1 ? -40 : -90;
  return [{ item: middle, x: rest.length === 1 ? 40 : 50, y: rest.length === 1 ? 56 : 50, size: rest.length === 1 ? 50 : rest.length > 5 ? 38 : 40 },
    ...rest.map((item, i) => { const a = ((start + (360 / rest.length) * i) * Math.PI) / 180; const r = rest.length === 1 ? 31 : 32.5; return { item, x: 50 + r * Math.cos(a), y: 50 + r * Math.sin(a), size }; })];
}

const RING = 2 * Math.PI * 48.4;
/**
 * The Living Thali. It draws whatever the server says is in the cart, so chat, cart and plate cannot disagree.
 * The rim is the budget: it fills as money is spent and turns red past the limit.
 */
export function Plate({ items, totalPaise, limitPaise = null, className, selected, onSelect, onDropDish, children, still }: {
  items: PlateItem[]; totalPaise: number; limitPaise?: number | null; className?: string; selected?: string | null; onSelect?: (dishId: string) => void;
  /** Called with the dragged dish, and the dish it was dropped on, if any. */
  onDropDish?: (dishId: string, onto: string | null) => void; children?: ReactNode; still?: boolean;
}) {
  const [over, setOver] = useState<string | null>(null);
  const used = limitPaise ? Math.min(1, totalPaise / limitPaise) : 0;
  const tooMuch = limitPaise !== null && totalPaise > limitPaise;
  const placed = layOut(items);
  const hidden = items.length - placed.length;
  const drop = (onto: string | null) => (onDropDish ? {
    onDragOver: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(onto ?? 'plate'); }, onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => { e.preventDefault(); e.stopPropagation(); setOver(null); const id = e.dataTransfer.getData('text/dish'); if (id) onDropDish(id, onto); },
  } : {});
  return (
    <div data-plate className={cn('@container relative aspect-square w-full', className)} {...drop(null)}>
      <div className="plate absolute inset-0 rounded-full shadow-float" />
      <svg viewBox="0 0 100 100" className="absolute inset-0 size-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r="48.400" fill="none" stroke="#2b1710" strokeOpacity="0.14" strokeWidth="1.400" />
        {limitPaise !== null && <circle cx="50" cy="50" r="48.400" fill="none" stroke={tooMuch ? '#c0321f' : used > 0.85 ? '#e3a02a' : '#2f8a4c'} strokeWidth="1.700" strokeLinecap="round" strokeDasharray={RING} strokeDashoffset={RING * (1 - used)} className="transition-[stroke-dashoffset,stroke] duration-700 ease-out" />}
      </svg>
      <div className={cn('plate-well absolute inset-[6%] rounded-full transition-shadow', over === 'plate' && 'ring-4 ring-saffron')} />
      {!items.length && <div className="absolute inset-[14%] grid place-items-center rounded-full border-2 border-dashed border-[#2b1710]/25 text-center text-[#5a4336]">{children ?? <p className="max-w-[70%] text-[0.95rem] font-medium">Your plate is empty</p>}</div>}
      <ul aria-label="On your plate" className="contents">
        {placed.map(({ item, x, y, size }) => {
          const inner = (
            <>
              <span className="katori absolute inset-0 rounded-full shadow-[0_6px_14px_-4px_rgb(50_25_8/0.6)]" />
              <DishPhoto name={item.name} className="absolute inset-[5.500%] size-[89%] rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.2)]" />
              {item.quantity > 1 && <span className="figure absolute -top-[2%] -right-[2%] grid min-h-5 min-w-5 place-items-center rounded-full bg-night px-1 text-xs @min-[19rem]:min-h-7 @min-[19rem]:min-w-7 @min-[19rem]:text-sm text-cream ring-2 ring-[#ece7de]">×{item.quantity}</span>}
              <span className="absolute bottom-[4%] left-[10%] hidden place-items-center rounded-md bg-[#fffcf5] p-0.5 [--color-chilli:#a3271a] [--color-leaf:#1f6a3b] @min-[19rem]:grid"><DietMark type={item.vegType} /></span>
            </>
          );
          const box = cn('absolute rounded-full transition-[left,top,width,height] duration-500 ease-out', !still && 'animate-pop', selected === item.dishId && 'ring-4 ring-saffron', over === item.dishId && 'ring-4 ring-leaf');
          const style = { left: `${x - size / 2}%`, top: `${y - size / 2}%`, width: `${size}%`, height: `${size}%` };
          const label = `${item.quantity} × ${item.name}, ${inr(item.pricePaise * item.quantity)}${item.note ? `, for ${item.note}` : ''}`;
          return (
            <li key={item.dishId} className="contents">
              {onSelect ? <button type="button" className={cn(box, 'hover:z-10 hover:scale-[1.04]')} style={style} aria-label={label} aria-pressed={selected === item.dishId} onClick={() => onSelect(item.dishId)} draggable={!!onDropDish} onDragStart={(e) => { e.dataTransfer.setData('text/dish', item.dishId); e.dataTransfer.effectAllowed = 'move'; }} {...drop(item.dishId)}>{inner}</button>
                : <span className={box} style={style} role="img" aria-label={label}>{inner}</span>}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && <span className="figure absolute right-[4%] bottom-[8%] rounded-full bg-night px-3 py-1 text-cream">+{hidden} more</span>}
    </div>
  );
}

/** The three numbers that matter while a plate is being built. */
export function PlateTotals({ cart, className }: { cart: CartView; className?: string }) {
  const { limitPaise, overByPaise, exceeded } = cart.budget;
  return (
    <dl className={cn('grid grid-cols-3 gap-2 text-center', className)}>
      <div><dt className="text-sm text-soft">Total</dt><dd><Money paise={cart.totalPaise} className="text-2xl" /></dd></div>
      <div className="border-x border-line"><dt className="text-sm text-soft">{limitPaise === null ? 'Budget' : exceeded ? 'Over by' : 'Budget left'}</dt><dd className={cn(exceeded && 'text-chilli')}>{limitPaise === null ? <span className="figure text-2xl">None set</span> : <Money paise={exceeded ? overByPaise : limitPaise - cart.totalPaise} className="text-2xl" />}</dd></div>
      <div><dt className="text-sm text-soft">Arrives in</dt><dd className="figure text-2xl">{cart.etaMinutes === null ? 'No dish yet' : `${cart.etaMinutes} min`}</dd></div>
    </dl>
  );
}
