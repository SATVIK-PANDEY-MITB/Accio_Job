import { Clock, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { CUISINES, type MealGoals, type WhatIfView } from '../../../shared/types.ts';
import { Genie } from '../components/Genie.tsx';
import { Plate, plateItems } from '../components/plate.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { buttonClass, Chip, Failed, Money, Segmented, Skeleton } from '../components/ui.tsx';
import { WhatIfOptions } from '../components/whatif.tsx';
import { ApiError, post } from '../lib/api.ts';
import { cn } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

function Slider({ id, label, value, off, rest, min, max, step, show, onChange }: { id: string; label: string; value: number | undefined; off: string; rest?: number; min: number; max: number; step: number; show: (v: number) => string; onChange: (v: number | undefined) => void }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3"><label htmlFor={id} className="font-semibold">{label}</label><output htmlFor={id} className={cn('figure text-xl', value === undefined && 'text-soft')}>{value === undefined ? off : show(value)}</output></div>
      <div className="flex items-center gap-2"><input id={id} type="range" min={min} max={max} step={step} value={value ?? rest ?? max} onChange={(e) => onChange(Number(e.target.value))} aria-valuetext={value === undefined ? off : show(value)} className={cn('h-9 min-w-0 flex-1', value === undefined && 'opacity-60')} />{value !== undefined && <button type="button" onClick={() => onChange(undefined)} className="min-h-9 text-sm linkish" aria-label={`Clear ${label.toLowerCase()}`}>Clear</button>}</div>
    </div>
  );
}

/** Try other versions of the plate. Every number comes back from the server; the cart changes only through "Use this plate". */
export function WhatIfPage() {
  const { cart } = useStore();
  const [goals, setGoals] = useState<MealGoals>({});
  const [view, setView] = useState<WhatIfView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(0);
  const set = (p: Partial<MealGoals>) => setGoals((g) => Object.fromEntries(Object.entries({ ...g, ...p }).filter(([, v]) => v !== undefined)) as MealGoals);
  const version = cart?.version;
  const ready = Object.keys(goals).length > 0;
  useEffect(() => {
    if (version === undefined || !ready) { setView(null); return; }
    let current = true;
    setBusy(true); setError(null);
    // Wait for the slider to rest before asking.
    const t = setTimeout(() => { post<WhatIfView>('/api/what-if', goals).then((v) => { if (current) { setView(v); setBusy(false); } }, (e: ApiError) => { if (current) { setError(e); setBusy(false); } }); }, 280);
    return () => { current = false; clearTimeout(t); };
  }, [goals, version, ready, again]);

  if (!cart) return <Page><Skeleton className="h-96" /></Page>;
  const has = cart.items.length > 0;
  const people = goals.people ?? 1;
  const starts: [string, MealGoals][] = has
    ? [['Spend ₹100 less', { budgetPaise: Math.max(10_000, Math.floor((cart.totalPaise - 10_000) / 5000) * 5000) }], ['Get it 10 minutes sooner', { maxEtaMinutes: Math.max(15, (cart.etaMinutes ?? 45) - 10) }], ['Feed two people', { people: 2 }], ['Make it mild', { maxSpice: 2 }], ['Same food, other kitchens', { scope: 'other' }]]
    : [['Dinner under ₹300', { budgetPaise: 30_000 }], ['Here in 35 minutes', { maxEtaMinutes: 35 }], ['Four people, ₹1,200', { people: 4, budgetPaise: 120_000 }]];
  return (
    <Page className="max-w-7xl">
      <PageHeader title="What if?" action={<Link to="/thali" className={buttonClass('outline', 'sm')}>Back to the plate</Link>}>{has ? 'Move a control to see other versions of your plate. Your cart stays as it is until you choose one.' : 'Your plate is empty, so this starts from scratch. Set a limit and see complete meals.'}</PageHeader>
      <div className="mb-8 flex flex-wrap gap-2">{starts.map(([label, g]) => <Chip key={label} active={JSON.stringify(goals) === JSON.stringify(g)} onClick={() => setGoals(g)}>{label}</Chip>)}</div>
      <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="grid content-start gap-6 lg:sticky lg:top-6 lg:self-start">
          {has && <section aria-label="Your plate now" className="flex items-center gap-4 border-b border-line pb-6"><Plate items={plateItems(cart)} totalPaise={cart.totalPaise} limitPaise={cart.budget.limitPaise} still className="w-28 shrink-0" /><div><h2 className="text-xl">Now</h2><Money paise={cart.totalPaise} className="text-3xl" /><p className="flex flex-wrap gap-x-3 text-sm text-soft"><span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{cart.etaMinutes} min</span>{view?.current && <span className="inline-flex items-center gap-1"><Star className="size-3.5 fill-brass text-brass" aria-hidden />{view.current.averageRating.toFixed(1)}</span>}</p></div></section>}
          <Slider id="wi-budget" label="Budget" off="Any" min={100} max={3000} step={50} value={goals.budgetPaise === undefined ? undefined : goals.budgetPaise / 100} show={(v) => `₹${v.toLocaleString('en-IN')}`} onChange={(v) => set({ budgetPaise: v === undefined ? undefined : v * 100 })} />
          <Slider id="wi-time" label="Arrives within" off="Any" min={15} max={90} step={5} value={goals.maxEtaMinutes} show={(v) => `${v} min`} onChange={(v) => set({ maxEtaMinutes: v })} />
          <Slider id="wi-rating" label="Dish rating at least" off="3.5" rest={3.5} min={3} max={4.8} step={0.1} value={goals.minRating} show={(v) => v.toFixed(1)} onChange={(v) => set({ minRating: v })} />
          <div><p className="mb-1.5 font-semibold">People</p><Segmented label="People" value={String(people)} onChange={(v) => set({ people: v === '1' ? undefined : Number(v) })} options={['1', '2', '3', '4', '6', '8'].map((n) => [n, n] as const)} /></div>
          <div><p className="mb-1.5 font-semibold">Spice</p><Segmented label="Spice" value={goals.maxSpice !== undefined ? 'mild' : goals.minSpice !== undefined ? 'hot' : 'any'} onChange={(v) => set({ maxSpice: v === 'mild' ? 2 : undefined, minSpice: v === 'hot' ? 3 : undefined })} options={[['any', 'Any'], ['mild', 'Mild'], ['hot', 'Spicy']]} /></div>
          <div><label htmlFor="wi-cuisine" className="mb-1.5 block font-semibold">Cuisine</label><select id="wi-cuisine" className="field" value={goals.cuisine ?? ''} onChange={(e) => set({ cuisine: e.target.value || undefined })}><option value="">Any cuisine</option>{CUISINES.map((c) => <option key={c}>{c}</option>)}</select></div>
          {has && <div><p className="mb-1.5 font-semibold">Where</p><Segmented label="Where to look" value={goals.scope ?? 'any'} onChange={(v) => set({ scope: v === 'any' ? undefined : v })} options={[['any', 'Anywhere'], ['same', 'This kitchen'], ['other', 'Others']]} /></div>}
          <p className="text-sm text-soft">Your diet and allergies always apply here. They change only in your <Link to="/profile" className="linkish">profile</Link>.</p>
        </div>
        <div className={cn('min-w-0 transition-opacity', busy && view && 'opacity-55')} aria-busy={busy}>
          {error ? <Failed error={error} onRetry={() => setAgain((n) => n + 1)} /> : view ? <><h2 className="mb-4 text-4xl">{view.question}</h2><WhatIfOptions view={view} />{!view.options.length && <Genie mood="searching" decorative className="mt-6 w-32" />}</> : busy ? <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-96 rounded-3xl" /><Skeleton className="h-96 rounded-3xl" /></div> : <div className="grid justify-items-center gap-4 py-10 text-center"><Genie mood="idle" decorative className="w-44" /><p className="max-w-sm text-lg text-soft">Pick a question above, or move any control.</p></div>}
        </div>
      </div>
    </Page>
  );
}
