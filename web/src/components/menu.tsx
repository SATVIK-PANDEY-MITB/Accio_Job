import { Clock, MapPin, Search, Star } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { CartView, DishView, RestaurantView } from '../../../shared/types.ts';
import { cn, plural } from '../lib/format.ts';
import { photoForCuisine } from '../lib/photos.ts';
import { DishRow } from './dishes.tsx';
import { DishPhoto } from './ui.tsx';

export interface MenuData { restaurant: RestaurantView; dishes: (DishView & { blockedBy: string[] })[]; hiddenCount: number; warnings: string[] }

const Facts = ({ r }: { r: RestaurantView }) => (
  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] text-soft">
    <span className="inline-flex items-center gap-1 font-semibold text-ink"><Star className="size-4 fill-brass text-brass" aria-hidden /><span className="sr-only">Rated</span>{r.rating.toFixed(1)}</span>
    {r.travelMinutes !== null && <span className="inline-flex items-center gap-1"><Clock className="size-4" aria-hidden />{r.travelMinutes} min ride</span>}
    {r.distanceKm !== null && <span className="inline-flex items-center gap-1"><MapPin className="size-4" aria-hidden />{r.distanceKm} km</span>}
    <span aria-label={`Price level ${r.priceBand}`}>{'₹'.repeat(r.priceBand)}</span>
  </p>
);

/** Restaurant tile. Rendered inside a link or a button by the caller. */
export function RestaurantTile({ restaurant: r }: { restaurant: RestaurantView }) {
  return (
    <span className="group block text-left">
      <span className="relative block overflow-hidden rounded-3xl">
        <DishPhoto name={`${r.cuisine} food`} src={photoForCuisine(r.cuisine, r.id)} sizes="(min-width: 640px) 340px, 92vw" className={cn('aspect-[3/2] w-full transition duration-500 group-hover:scale-[1.03]', !r.isOpen && 'grayscale')} />
        {!r.isOpen && <span className="absolute inset-x-0 bottom-0 bg-night/90 px-3 py-1.5 text-sm font-semibold text-cream">Closed right now</span>}
      </span>
      <span className="mt-2.5 block font-display text-2xl leading-none font-bold [font-stretch:86%]">{r.name}</span>
      <span className="mb-0.5 block text-soft">{r.cuisine}</span>
      <Facts r={r} />
    </span>
  );
}

export function MenuView({ menu, cart, add, change, busy, memberId, extra }: { menu: MenuData; cart: CartView | null; add: (d: DishView) => void; change: (id: string, q: number) => void; busy: string | null; memberId?: string; extra?: (d: DishView) => ReactNode }) {
  const [q, setQ] = useState('');
  const { restaurant: r } = menu;
  const inCart = new Map(cart?.items.filter((i) => !memberId || i.memberId === memberId).map((i) => [i.dishId, i.quantity]));
  const match = menu.dishes.filter((d) => d.name.toLowerCase().includes(q.trim().toLowerCase()));
  const fits = match.filter((d) => !d.blockedBy.length);
  const blocked = match.filter((d) => d.blockedBy.length);
  const row = (d: (typeof match)[number]) => <DishRow key={d.id} dish={d} blockedBy={d.blockedBy} extra={extra?.(d)} onAdd={add} onChange={change} quantity={inCart.get(d.id)} busy={busy === d.id} />;
  return (
    <>
      <div className="mb-6 flex flex-col-reverse gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0"><h1 className="mb-1 headline text-[clamp(2.8rem,7vw,4.6rem)]">{r.name}</h1><p className="mb-2 text-lg text-soft">{r.cuisine}, {r.city}</p><Facts r={r} />{r.description && <p className="mt-3 max-w-prose">{r.description}</p>}</div>
        <DishPhoto name={`${r.cuisine} food`} src={photoForCuisine(r.cuisine, r.id)} sizes="(min-width: 640px) 200px, 92vw" className={cn('h-44 w-full shrink-0 rounded-3xl sm:size-48 sm:rounded-full', !r.isOpen && 'grayscale')} />
      </div>
      {!r.isOpen && <p className="mb-4 rounded-xl bg-chilli-pale p-4 font-medium text-chilli">{r.name} is closed and is not taking orders. You can still read the menu.</p>}
      {menu.warnings.map((w) => <p key={w} className="mb-4 rounded-xl bg-peach p-4">{w}</p>)}
      <div className="relative max-w-md"><Search className="absolute top-1/2 left-4 size-5 -translate-y-1/2 text-soft" aria-hidden /><label htmlFor="menu-search" className="sr-only">Search this menu</label><input id="menu-search" type="search" className="field pl-11" placeholder="Search this menu" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {!match.length && <p className="py-10 text-soft">Nothing on this menu matches “{q}”.</p>}
      <ul>{fits.map(row)}</ul>
      {blocked.length > 0 && (
        <details className="mt-4 border-t border-line pt-4" open={!fits.length}>
          <summary className="min-h-11 py-2 font-semibold underline decoration-line decoration-2 underline-offset-4">{plural(blocked.length, 'dish does', 'dishes do')} not suit your diet or allergies</summary>
          <ul>{blocked.map(row)}</ul>
        </details>
      )}
    </>
  );
}
