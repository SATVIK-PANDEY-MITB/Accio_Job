import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { SavedMealView } from '../../../shared/types.ts';
import { Plate } from '../components/plate.tsx';
import { MealCheckList } from '../components/reorder.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { Button, buttonClass, Dialog, Empty, Failed, IconButton, SkeletonRows } from '../components/ui.tsx';
import { useApplyPlate } from '../components/whatif.tsx';
import { api, useLoad } from '../lib/api.ts';
import { cn, inr } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

function Saved({ meal, onGone }: { meal: SavedMealView; onGone: () => void }) {
  const { cart, toast } = useStore();
  const { apply, busy } = useApplyPlate();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { check } = meal;
  const missing = check.lines.filter((l) => l.problem).length;
  const remove = async () => { try { await api(`/api/saved-meals/${meal.id}`, { method: 'DELETE' }); onGone(); } catch { toast('Could not delete that plate.', 'error'); } };
  return (
    <li className="flex items-center gap-4 border-b border-line py-4 sm:gap-6">
      <Plate items={check.lines.map((l) => ({ dishId: l.dishId, name: l.name, vegType: l.dish?.vegType ?? 'veg', quantity: l.quantity, pricePaise: l.pricePaise ?? l.pricePaiseThen }))} totalPaise={0} still className={cn('w-24 shrink-0 sm:w-32', !check.ready.length && 'opacity-60 grayscale')} />
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-2xl leading-tight">{meal.name}</h3><p className="truncate text-soft">{check.restaurantName}</p>
        <p className={cn('text-sm font-medium', !check.ready.length ? 'text-chilli' : missing || check.totalPaise !== check.totalPaiseThen ? 'text-ember' : 'text-leaf')}>{!check.ready.length ? check.problems[0] ?? 'Not available right now' : missing ? `${missing} of ${check.lines.length} not available` : check.totalPaise !== check.totalPaiseThen ? `Price changed from ${inr(check.totalPaiseThen)}` : 'All available'}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><Button size="sm" tone={check.ready.length ? 'primary' : 'outline'} onClick={() => setOpen(true)}>{check.ready.length ? `Use, ${inr(check.totalPaise)}` : 'See why'}</Button></div>
      </div>
      <IconButton label={`Delete ${meal.name}`} onClick={() => void remove()} className="text-soft hover:text-chilli"><Trash2 className="size-4" aria-hidden /></IconButton>
      <Dialog open={open} onClose={() => setOpen(false)} title={meal.name} description="Checked just now against today’s menu and your food rules.">
        <MealCheckList check={check} />
        {check.ready.length > 0 && Boolean(cart?.items.length) && <p className="mt-3 text-sm text-soft">This replaces what is on your plate now. You can undo it.</p>}
        <div className="mt-5 flex justify-end gap-2"><Button tone="outline" onClick={() => setOpen(false)}>Close</Button>{check.ready.length > 0 && <Button busy={busy !== null} onClick={() => void apply(meal.id, { lines: check.ready }).then((ok) => { if (ok) void navigate('/thali'); })}>Put it on my plate</Button>}</div>
      </Dialog>
    </li>
  );
}

export function SavedPage() {
  const { data, error, reload } = useLoad<SavedMealView[]>('/api/saved-meals');
  const groups = [...new Set(data?.map((m) => m.collection))].map((name) => [name, data!.filter((m) => m.collection === name)] as const);
  return (
    <Page className="max-w-4xl">
      <PageHeader title="Saved plates">Meals you want again. Each one is checked against today’s menu before it goes back on your plate.</PageHeader>
      {error && <Failed error={error} onRetry={reload} />}
      {!data && !error && <SkeletonRows rows={3} className="h-32" />}
      {data?.length === 0 && <Empty title="Nothing saved yet" action={<Link to="/thali" className={buttonClass()}>Build a thali</Link>}>Fill your plate, then choose “Save plate” under it.</Empty>}
      {groups.map(([name, meals]) => <section key={name} className="mb-10"><h2 className="text-3xl">{name}</h2><ul>{meals.map((m) => <Saved key={m.id} meal={m} onGone={reload} />)}</ul></section>)}
    </Page>
  );
}
