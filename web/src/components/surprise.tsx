import { useCallback, useRef, useState } from 'react';
import type { DishView } from '../../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';
import { cn, inr } from '../lib/format.ts';
import { useMyCart } from './cart.tsx';
import { Heat } from './art.tsx';
import { Button, DietMark, Dialog, DishPhoto } from './ui.tsx';

type Pick = { dish: DishView; from: number; why: string } | null;
/** Surprise me: a covered plate, then a real dish under it. It adds nothing by itself. */
export function useSurprise() {
  const { add, busy, dialog } = useMyCart();
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState<Pick | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const seen = useRef<string[]>([]);
  const roll = useCallback(async () => {
    setOpen(true); setPick(undefined); setError(null);
    try {
      const [p] = await Promise.all([api<Pick>(`/api/surprise?not=${seen.current.slice(-20).join(',')}`), new Promise((r) => setTimeout(r, 500))]);
      if (p) seen.current.push(p.dish.id);
      setPick(p);
    } catch (e) { setError(e instanceof ApiError ? e.message : 'Could not pick a dish.'); }
  }, []);
  const node = (
    <>
      <Dialog open={open} onClose={() => setOpen(false)} title="Surprise me">
        <div className="relative mx-auto mb-5 aspect-square w-60" aria-live="polite">
          <div className="plate absolute inset-0 rounded-full shadow-float" />
          {pick && <DishPhoto name={pick.dish.name} sizes="240px" className="absolute inset-[7%] size-[86%] rounded-full" />}
          <svg viewBox="0 0 100 100" aria-hidden className={cn('absolute -inset-[3%] size-[106%] transition duration-700 ease-in-out', pick && '-translate-y-24 rotate-12 opacity-0')}><circle cx="50" cy="50" r="44" fill="#e3a02a" /><circle cx="50" cy="50" r="33" fill="none" stroke="#fff4e2" strokeOpacity="0.5" strokeWidth="1.500" /><path d="M24 36a30 30 0 0 1 17-14" stroke="#fff4e2" strokeWidth="4" strokeLinecap="round" fill="none" /><circle cx="50" cy="50" r="7" fill="#2b1710" /></svg>
        </div>
        {error && <p role="alert" className="text-center text-chilli">{error}</p>}
        {pick === null && <p className="text-center text-soft">Every good match has had its turn. Try again later, or loosen your budget.</p>}
        {pick && <div className="animate-rise text-center"><h3 className="flex items-center justify-center gap-2 text-3xl"><DietMark type={pick.dish.vegType} />{pick.dish.name}</h3><p className="mt-1 text-soft">{pick.dish.restaurantName}</p><p className="mt-2 flex flex-wrap items-center justify-center gap-x-4"><span className="figure text-2xl">{inr(pick.dish.pricePaise)}</span><span>rated {pick.dish.rating.toFixed(1)}</span><span>{pick.dish.etaMinutes} min</span><Heat level={pick.dish.spiceLevel} /></p><p className="mx-auto mt-3 max-w-sm text-sm text-soft">{pick.why}</p></div>}
        <div className="mt-6 flex flex-wrap justify-center gap-2"><Button tone="outline" onClick={() => void roll()} disabled={pick === undefined && !error}>Pick another</Button>{pick && <Button busy={busy === pick.dish.id} onClick={() => void add(pick.dish).then(() => setOpen(false))}>Put it on my plate</Button>}</div>
      </Dialog>
      {dialog}
    </>
  );
  return { roll: () => void roll(), node };
}
