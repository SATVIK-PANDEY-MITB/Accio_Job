import { ArrowRight, Clock, Star, Store } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { CartView, MealMode, MealOption, WhatIfView } from '../../../shared/types.ts';
import { api, ApiError, post } from '../lib/api.ts';
import { cn, inr, plural } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Plate, type PlateItem } from './plate.tsx';
import { Button, Delta, DietMark } from './ui.tsx';

export const MODE_LABEL: Record<MealMode, string> = { value: 'Best value', fastest: 'Fastest', rated: 'Best rated', closest: 'Closest match', extra: 'One more dish' };
const items = (o: Pick<MealOption, 'lines'>): PlateItem[] => o.lines.map((l) => ({ dishId: l.dish.id, name: l.dish.name, vegType: l.dish.vegType, quantity: l.quantity, pricePaise: l.dish.pricePaise }));

/** Undo works on the server, so it survives a reload and re-checks every rule. */
export function useUndo() {
  const { setCart, toast } = useStore();
  return async () => { try { setCart(await post<CartView>('/api/cart/undo')); toast('Put back as it was'); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not undo that.', 'error'); } };
}

/** Puts a whole plate in the cart. The server checks every dish again and refuses if the cart moved on meanwhile. */
export function useApplyPlate() {
  const { setCart, toast } = useStore();
  const undo = useUndo();
  const [busy, setBusy] = useState<string | null>(null);
  const apply = async (key: string, body: { lines: { dishId: string; quantity: number }[]; expectedVersion?: number; budget?: number }, done = 'Your plate is updated'): Promise<boolean> => {
    setBusy(key);
    try { const c = await api<CartView>('/api/cart', { method: 'PUT', body }); setCart(c); toast(done, 'ok', c.canUndo ? { label: 'Undo', run: () => void undo() } : undefined); return true; } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not change your plate.', 'error'); return false; } finally { setBusy(null); }
  };
  return { apply, busy };
}

function Option({ option: o, view, onApply, busy, disabled }: { option: MealOption; view: WhatIfView; onApply: () => void; busy: boolean; disabled: boolean }) {
  return (
    <article className="flex min-w-0 flex-col rounded-3xl bg-paper p-4 shadow-lift sm:p-5" aria-label={o.modes.map((m) => MODE_LABEL[m]).join(' and ')}>
      <h3 className="text-2xl leading-none">{o.modes.map((m) => MODE_LABEL[m]).join(' and ')}</h3>
      <p className="mt-1.5 flex items-center gap-1.5 text-sm text-soft"><Store className="size-3.5 shrink-0" aria-hidden /><span className="truncate">{o.restaurantName}{o.sameRestaurant && ' (your kitchen)'}</span></p>
      <div className="mt-4 flex items-center gap-4">
        <Plate items={items(o)} totalPaise={o.totalPaise} limitPaise={view.goals.budgetPaise ?? null} still className="w-28 shrink-0" />
        <dl className="grid min-w-0 flex-1 gap-1.5 [&>div]:flex [&>div]:flex-wrap [&>div]:items-baseline [&>div]:justify-between [&>div]:gap-x-2">
          <div><dt className="sr-only">Price</dt><dd className="figure text-2xl">{inr(o.totalPaise)}</dd>{o.change && <dd><Delta value={o.change.pricePaise} unit="money" goodWhen="lower" /></dd>}</div>
          <div><dt className="sr-only">Delivery time</dt><dd className="inline-flex items-center gap-1"><Clock className="size-3.5 text-soft" aria-hidden />{o.etaMinutes} min</dd>{o.change && <dd><Delta value={o.change.etaMinutes} unit="min" goodWhen="lower" /></dd>}</div>
          <div><dt className="sr-only">Average dish rating</dt><dd className="inline-flex items-center gap-1"><Star className="size-3.5 fill-brass text-brass" aria-hidden />{o.averageRating.toFixed(1)}</dd>{o.change && <dd><Delta value={o.change.rating} unit="star" goodWhen="higher" /></dd>}</div>
        </dl>
      </div>
      <ul className="mt-4 grid gap-1.5 border-t border-line pt-3 text-[0.95rem]">
        {o.lines.map((l) => <li key={l.dish.id} className="flex items-start gap-2"><span className="pt-1"><DietMark type={l.dish.vegType} /></span><span className="min-w-0 flex-1">{l.quantity} × {l.dish.name}{l.replaces && <span className="block text-sm text-soft">instead of {l.replaces}</span>}{l.added && <span className="block text-sm text-leaf">added</span>}</span><span className="tabular-nums">{inr(l.lineTotalPaise)}</span></li>)}
      </ul>
      <p className="mt-3 text-sm text-soft">{o.why.join('. ')}.</p>
      <Button className="mt-4 w-full" busy={busy} disabled={disabled} onClick={onApply}>Use this plate</Button>
    </article>
  );
}

/** Options side by side. Nothing changes until "Use this plate" is pressed. */
export function WhatIfOptions({ view, onApplied, className }: { view: WhatIfView; onApplied?: () => void; className?: string }) {
  const { cart, online } = useStore();
  const { apply, busy } = useApplyPlate();
  const stale = cart !== null && cart.version !== view.cartVersion;
  const rules = [view.foodRules.diet === 'nonveg' ? null : view.foodRules.diet === 'veg' ? 'vegetarian' : view.foodRules.diet, ...view.foodRules.allergens.map((a) => `no ${a.replace('_', ' ')}`)].filter(Boolean);
  return (
    <section className={className} aria-label="What-if options">
      {view.options.length > 0 && <div className={cn('grid gap-4', view.options.length > 1 && 'md:grid-cols-2', view.options.length > 2 && '2xl:grid-cols-3')}>{view.options.map((o) => <Option key={o.id} option={o} view={view} busy={busy === o.id} disabled={busy !== null || stale || !online} onApply={() => void apply(o.id, { lines: o.lines.map((l) => ({ dishId: l.dish.id, quantity: l.quantity })), expectedVersion: view.cartVersion, ...(view.goals.budgetPaise ? { budget: view.goals.budgetPaise / 100 } : {}) }).then((ok) => { if (ok) onApplied?.(); })} />)}</div>}
      <div className="mt-4 grid gap-1.5 text-sm text-soft">
        {stale && <p className="font-semibold text-ember">Your plate has changed since these were worked out.</p>}
        {view.notes.map((n) => <p key={n}>{n}</p>)}
        <p>Compared {plural(view.considered.safeDishes, 'suitable dish', 'suitable dishes')} of {view.considered.dishes} in {plural(view.considered.restaurants, 'open kitchen')}{rules.length ? `. Always kept: ${rules.join(', ')}` : ''}.</p>
      </div>
    </section>
  );
}

/** The same options inside a chat reply. */
export function WhatIfCard({ view }: { view: WhatIfView }) {
  return (
    <section aria-label="What if">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1"><h3 className="text-2xl">{view.question}</h3><Link to="/what-if" className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold linkish">Open the explorer<ArrowRight className="size-4" aria-hidden /></Link></div>
      <WhatIfOptions view={view} />
    </section>
  );
}
