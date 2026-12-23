import { Clock, Heart, QrCode, Star } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { encode } from 'uqr';
import type { GroupFit, GroupView } from '../../../shared/types.ts';
import { api, ApiError, post, useLoad } from '../lib/api.ts';
import { cn, inr, plural } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { Button, Dialog, DishPhoto, Failed, Segmented, SkeletonRows } from './ui.tsx';

const FACES = ['bg-[#ffd9bd] text-[#8a2f00]', 'bg-[#dcebd2] text-[#1f6a3b]', 'bg-[#f8dc9a] text-[#5f3f00]', 'bg-[#fadfd6] text-[#8c2015]', 'bg-[#e6dccf] text-[#4a2c1d]'];
/** The colour comes from the member id, so a person keeps it on every screen. */
export function Avatar({ id, name, className }: { id: string; name: string; className?: string }) {
  const n = [...id].reduce((s, c) => s + c.charCodeAt(0), 0) % FACES.length;
  return <span aria-hidden className={cn('figure grid size-10 shrink-0 place-items-center rounded-full text-lg', FACES[n], className)}>{name.charAt(0).toUpperCase()}</span>;
}

/** Drawn in the browser: the invite link is never sent to a QR service. Always dark on light, so cameras can read it. */
export function QrInvite({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const { d, size } = useMemo(() => { const q = encode(url, { border: 2 }); return { size: q.size, d: q.data.flatMap((row, y) => row.flatMap((on, x) => (on ? [`M${x} ${y}h1v1h-1z`] : []))).join('') }; }, [url]);
  return (
    <>
      <Button tone="outline" onClick={() => setOpen(true)}><QrCode className="size-4" aria-hidden />QR code</Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Scan to join" description="Point a phone camera at this. Turning the link off also turns this code off."><svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code for the invite link" className="mx-auto w-full max-w-72 rounded-2xl" shapeRendering="crispEdges"><path d={`M0 0h${size}v${size}H0z`} fill="#fffcf5" /><path d={d} fill="#2b1710" /></svg></Dialog>
    </>
  );
}

export function useVote(base: string) {
  const { toast } = useStore();
  return (kind: 'restaurant' | 'dish', key: string) => { post(`${base}/votes`, { kind, key }).catch((e: unknown) => toast(e instanceof ApiError ? e.message : 'Could not save your vote.', 'error')); };
}
export function VoteButton({ group, kind, id, name, onVote }: { group: GroupView; kind: 'restaurant' | 'dish'; id: string; name: string; onVote: (kind: 'restaurant' | 'dish', id: string) => void }) {
  const v = group.votes.find((x) => x.kind === kind && x.key === id);
  return <button type="button" aria-pressed={v?.mine ?? false} aria-label={`Vote for ${name}, ${plural(v?.count ?? 0, 'vote')}`} onClick={() => onVote(kind, id)} className={cn('inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold transition', v?.mine ? 'border-saffron bg-peach text-ember' : 'border-line bg-paper hover:border-ink/40')}><Heart className={cn('size-4', v?.mine && 'fill-current')} aria-hidden />{v?.count ?? 0}</button>;
}

/** Kitchens where every member has something safe. The server compares food rules; the browser only gets the result. */
export function FindForEveryone({ group, base, onChoose, onVote }: { group: GroupView; base: string; onChoose: (id: string) => void; onVote: (kind: 'restaurant' | 'dish', id: string) => void }) {
  const [open, setOpen] = useState(false);
  const { data, error, loading, reload } = useLoad<GroupFit>(open ? `${base}/fit` : null);
  // Someone joining changes the answer.
  useEffect(() => { if (open) reload(); }, [open, group.members.length, group.budgetPaise, reload]);
  if (!open) return <Button onClick={() => setOpen(true)}>Find something for everyone</Button>;
  return (
    <section aria-label="Find something for everyone" className="mb-10" aria-busy={loading}>
      <h2 className="text-3xl">Something for everyone</h2>
      {error ? <Failed error={error} onRetry={reload} /> : !data ? <SkeletonRows rows={3} /> : <>
        <p className="mt-1 mb-4 text-soft">{data.restaurants[0]?.everyone ? `Checked ${plural(data.checkedRestaurants, 'open kitchen')} against ${data.members === 1 ? 'your food rules' : `the food rules of all ${data.members} people`}. Nobody sees whose rules they are.` : data.restaurants.length ? 'No open kitchen suits every single person. These come closest.' : 'No open kitchen fits the group and its budget right now.'}</p>
        <ul className="border-t border-line">{data.restaurants.map((r) => (
          <li key={r.id} className="grid gap-3 border-b border-line py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0"><h3 className="text-2xl leading-tight">{r.name}</h3><p className="flex flex-wrap gap-x-3 text-soft"><span>{r.cuisine}</span><span className="inline-flex items-center gap-1"><Star className="size-4 fill-brass text-brass" aria-hidden />{r.rating.toFixed(1)}</span><span className="inline-flex items-center gap-1"><Clock className="size-4" aria-hidden />{r.travelMinutes} min ride</span>{r.cheapestTotalPaise !== null && <span>from {inr(r.cheapestTotalPaise)} for {plural(data.members, 'person', 'people')}</span>}</p>
              {r.safeForAll.length > 0 && <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold text-leaf">Safe to share</span>{r.safeForAll.map((d) => <span key={d.id} className="inline-flex items-center gap-1.5"><DishPhoto name={d.name} sizes="28px" className="size-7 rounded-full" />{d.name}</span>)}</p>}
              {r.mine.length > 0 && <p className="mt-1 text-sm text-soft">Good for you: {r.mine.map((d) => d.name).join(', ')}</p>}</div>
            <div className="flex gap-2"><VoteButton group={group} kind="restaurant" id={r.id} name={r.name} onVote={onVote} /><Button size="sm" onClick={() => onChoose(r.id)}>See menu</Button></div>
          </li>))}</ul></>}
    </section>
  );
}

export function GroupBudget({ group, base }: { group: GroupView; base: string }) {
  const { toast } = useStore();
  const [text, setText] = useState(group.budgetPaise ? String(group.budgetPaise / 100) : '');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => { setBusy(true); try { await api(`${base}/budget`, { method: 'PATCH', body: { budget: value ? Number(value) : null } }); toast(value ? 'Group budget set' : 'Group budget removed'); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not set the budget.', 'error'); } finally { setBusy(false); } };
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(text); }}>
      <label htmlFor="group-budget" className="mb-1.5 block text-sm font-semibold">Budget for the whole order</label>
      <div className="flex gap-2"><div className="relative min-w-0 flex-1"><span aria-hidden className="absolute top-1/2 left-4 -translate-y-1/2 text-soft">₹</span><input id="group-budget" className="field pl-8" inputMode="numeric" maxLength={6} value={text} placeholder="No limit" onChange={(e) => setText(e.target.value.replace(/\D/g, ''))} /></div><Button type="submit" tone="outline" busy={busy}>Set</Button></div>
    </form>
  );
}

/** Splits to the paisa. What does not divide evenly goes to the host, so the shares always add up to the total. */
export function splitEqually(totalPaise: number, members: { id: string; isHost: boolean }[]): Map<string, number> {
  const share = Math.floor(totalPaise / members.length);
  return new Map(members.map((m) => [m.id, share + (m.isHost ? totalPaise - share * members.length : 0)]));
}
export function BillSplit({ group }: { group: GroupView }) {
  const [mode, setMode] = useState<'items' | 'equal'>('items');
  const equal = splitEqually(group.cart.totalPaise, group.members);
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="text-xl">Split the bill</h3><Segmented label="How to split" value={mode} onChange={setMode} options={[['items', 'By items'], ['equal', 'Equally']]} /></div>
      <ul className="grid gap-1.5">{group.members.map((m) => <li key={m.id} className="flex justify-between gap-3"><span className="truncate">{m.name}</span><span className="tabular-nums">{inr(mode === 'items' ? m.subtotalPaise : equal.get(m.id)!)}</span></li>)}</ul>
      <p className="mt-2 text-sm text-soft">For settling up among yourselves. Twiggy does not collect money.</p>
    </div>
  );
}
