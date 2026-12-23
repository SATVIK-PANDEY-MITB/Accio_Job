import { ArrowLeft, Check, Copy, Crown, Link2, Share2, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import type { CartView, Diet, GroupView, RestaurantView } from '../../../shared/types.ts';
import { CartLines, Checkout, useCartActions } from '../components/cart.tsx';
import { Avatar, BillSplit, FindForEveryone, GroupBudget, QrInvite, useVote, VoteButton } from '../components/group.tsx';
import { Logo } from '../components/Logo.tsx';
import { MenuView, RestaurantTile, type MenuData } from '../components/menu.tsx';
import { AllergenPicker, DietPicker } from '../components/preferences.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { Button, buttonClass, Dialog, Empty, Failed, SkeletonRows } from '../components/ui.tsx';
import { api, ApiError, post, useLoad } from '../lib/api.ts';
import { allergenLabel, cn, DIET_LABEL, inr, plural, time } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
interface GroupRow { id: string; name: string; status: GroupView['status']; expiresAt: string }
const STATUS: Record<GroupView['status'], string> = { open: 'Open', revoked: 'Closed by host', ordered: 'Order placed', expired: 'Expired' };

export function GroupsPage() {
  const { data, error, reload } = useLoad<GroupRow[]>('/api/groups');
  const { toast } = useStore();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try { const g = await post<{ groupId: string; invite: string }>('/api/groups', { name: String(f.get('name')), hours: Number(f.get('hours')) }); void navigate(`/groups/${g.groupId}`, { state: { invite: g.invite } }); } catch (err) { toast(message(err), 'error'); setBusy(false); }
  };
  return (
    <Page className="max-w-3xl">
      <PageHeader title="Order together">One cart, one delivery. Everyone picks their own food from their own phone, and you check out.</PageHeader>
      <form onSubmit={(e) => void create(e)} className="mb-10 grid gap-4 rounded-3xl bg-saffron p-5 text-char [&_.field]:bg-[#fffcf5] [&_.field]:text-char sm:grid-cols-[1fr_11rem_auto] sm:items-end sm:p-6">
        <div><label htmlFor="group-name" className="mb-1.5 block font-semibold">What is it for?</label><input id="group-name" name="name" className="field border-transparent" required maxLength={60} placeholder="Friday team lunch" /></div>
        <div><label htmlFor="hours" className="mb-1.5 block font-semibold">Link works for</label><select id="hours" name="hours" className="field border-transparent" defaultValue="3">{[1, 3, 6, 24].map((h) => <option key={h} value={h}>{plural(h, 'hour')}</option>)}</select></div>
        <Button type="submit" className="bg-char text-cream hover:bg-char/85" busy={busy}>Create group</Button>
      </form>
      <h2 className="mb-2 text-2xl">Your groups</h2>
      {error && <Failed error={error} onRetry={reload} />}
      {!data && !error && <SkeletonRows rows={2} className="h-16" />}
      {data?.length === 0 && <p className="text-soft">Groups you host in the last week show up here.</p>}
      <ul>{data?.map((g) => <li key={g.id}><Link to={`/groups/${g.id}`} className="flex items-center justify-between gap-4 border-b border-line py-4 hover:bg-sand/50"><span className="min-w-0 truncate font-display text-lg font-bold">{g.name}</span><span className={cn('shrink-0 text-sm font-semibold', g.status === 'open' ? 'text-leaf' : 'text-soft')}>{STATUS[g.status]}{g.status === 'open' && ` until ${time(g.expiresAt)}`}</span></Link></li>)}</ul>
    </Page>
  );
}

function Invite({ group, first }: { group: GroupView; first: string | null }) {
  const { toast } = useStore();
  const [invite, setInvite] = useState(first);
  const [busy, setBusy] = useState(false);
  const url = invite ? `${location.origin}/join/${invite}` : null;
  const rotate = async () => { setBusy(true); try { setInvite((await post<{ invite: string }>(`/api/groups/${group.id}/invite`)).invite); toast(invite ? 'New link ready. The old one no longer works.' : 'Invite link ready'); } catch (e) { toast(message(e), 'error'); } finally { setBusy(false); } };
  const copy = async () => { try { await navigator.clipboard.writeText(url!); toast('Link copied'); } catch { toast('Could not copy. Select the link and copy it.', 'error'); } };
  return (
    <div className="mb-8 rounded-3xl bg-peach p-4 sm:p-5">
      {url
        ? <><label htmlFor="invite" className="mb-1.5 block font-semibold">Send this link to your group</label><div className="flex flex-wrap gap-2"><input id="invite" readOnly value={url} onFocus={(e) => e.target.select()} className="field min-w-0 flex-1 basis-56 border-transparent" /><Button onClick={() => void copy()}><Copy className="size-4" aria-hidden />Copy</Button><QrInvite url={url} />{'share' in navigator && <Button tone="outline" onClick={() => { navigator.share({ title: group.name, text: `Add your food to ${group.name}`, url }).catch(() => {}); }}><Share2 className="size-4" aria-hidden />Share</Button>}</div><button type="button" onClick={() => void rotate()} disabled={busy} className="mt-2 min-h-9 text-sm underline underline-offset-4">Turn this link off and make a new one</button></>
        : <div className="flex flex-wrap items-center justify-between gap-3"><p>For safety, invite links are shown only once. A new link replaces the old one.</p><Button busy={busy} onClick={() => void rotate()}><Link2 className="size-4" aria-hidden />Get a new link</Button></div>}
    </div>
  );
}

function GroupMenu({ group, base, onCart }: { group: GroupView; base: string; onCart: (c: CartView) => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const vote = useVote(base);
  const id = group.cart.restaurant?.id ?? chosen;
  const me = group.members.find((m) => m.id === group.memberId)!;
  const list = useLoad<{ restaurants: RestaurantView[] }>(id ? null : `${base}/restaurants?limit=24`);
  const menu = useLoad<MenuData>(id ? `${base}/restaurants/${id}` : null);
  const actions = useCartActions(base, onCart);
  if (!id) {
    if (list.error) return <Failed error={list.error} onRetry={list.reload} />;
    if (!list.data) return <SkeletonRows rows={3} className="h-40" />;
    return <><FindForEveryone group={group} base={base} onChoose={setChosen} onVote={vote} /><h2 className="mt-8 text-3xl">All open kitchens in {group.city}</h2><p className="mb-5 text-soft">Vote for a favourite. The first dish anyone adds settles it for the whole group.</p><ul className="grid gap-x-5 gap-y-8 sm:grid-cols-2">{list.data.restaurants.map((r) => <li key={r.id}><button type="button" onClick={() => setChosen(r.id)} className="block w-full rounded-2xl"><RestaurantTile restaurant={r} /></button><div className="mt-2"><VoteButton group={group} kind="restaurant" id={r.id} name={r.name} onVote={vote} /></div></li>)}</ul></>;
  }
  if (menu.error) return <Failed error={menu.error} onRetry={menu.reload} />;
  if (!menu.data || menu.data.restaurant.id !== id) return <SkeletonRows rows={4} className="h-32" />;
  return (
    <>
      {!group.cart.restaurant && <button type="button" onClick={() => setChosen(null)} className="mb-4 inline-flex min-h-11 items-center gap-2 font-medium text-soft hover:text-ink"><ArrowLeft className="size-5" aria-hidden />Other restaurants</button>}
      <MenuView menu={menu.data} cart={group.cart} memberId={me.id} add={(d) => void actions.add(d)} change={(d, q) => void actions.change(d, q)} busy={actions.busy} extra={(d) => <div className="mt-2"><VoteButton group={group} kind="dish" id={d.id} name={d.name} onVote={vote} /></div>} />
      {actions.dialog}
    </>
  );
}

export function GroupPage() {
  const { id } = useParams();
  const base = `/api/groups/${id}`;
  const state = useLocation().state as { invite?: string } | null;
  const { me, toast, noteOrder } = useStore();
  const navigate = useNavigate();
  const [group, setGroup] = useState<GroupView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [closing, setClosing] = useState(false);
  const { change, busy } = useCartActions(base, () => {});
  const load = useCallback(() => { setError(null); api<GroupView>(base).then(setGroup, setError); }, [base]);
  // Every change by anyone in the group arrives here as a full, fresh view.
  useEffect(() => {
    load();
    const source = new EventSource(`${base}/events`);
    source.onmessage = (e: MessageEvent<string>) => setGroup((JSON.parse(e.data) as { data: GroupView }).data);
    return () => source.close();
  }, [base, load, me?.id]);
  const onCart = useCallback((cart: CartView) => setGroup((g) => (g && cart.version >= g.cart.version ? { ...g, cart, members: g.members.map((m) => ({ ...m, subtotalPaise: cart.items.filter((i) => i.memberId === m.id).reduce((s, i) => s + i.lineTotalPaise, 0), itemCount: cart.items.filter((i) => i.memberId === m.id).reduce((s, i) => s + i.quantity, 0) })) } : g)), []);
  const close = async () => { try { await api(base, { method: 'DELETE' }); setClosing(false); load(); } catch (e) { toast(message(e), 'error'); } };

  if (error) return <Page className="max-w-3xl"><Failed error={error} onRetry={load} /></Page>;
  if (!group) return <Page><SkeletonRows /></Page>;
  const open = group.status === 'open';
  return (
    <Page className="max-w-6xl">
      {!me && <Link to="/" className="mb-6 inline-block"><Logo /></Link>}
      <PageHeader title={group.name} action={group.isHost && open && <Button tone="danger" size="sm" onClick={() => setClosing(true)}>Close group</Button>}>{open ? `Hosted by ${group.hostName}. Open until ${time(group.expiresAt)}.` : { ordered: 'The order is placed. Thank you, everyone.', revoked: 'The host closed this group.', expired: 'This group has expired.', open: '' }[group.status]}</PageHeader>
      {group.isHost && open && <Invite group={group} first={state?.invite ?? null} />}
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 max-lg:order-2">{open ? <GroupMenu group={group} base={base} onCart={onCart} /> : <Empty title={STATUS[group.status]} action={me ? <Link to={group.isHost && group.status === 'ordered' ? '/orders' : '/groups'} className={buttonClass()}>{group.isHost && group.status === 'ordered' ? 'Track the order' : 'Start another group'}</Link> : undefined} />}</div>
        <aside aria-label="Group cart" className="grid content-start gap-6 lg:sticky lg:top-6 lg:self-start">
          <section className="rounded-3xl bg-paper p-5 shadow-lift">
            <h2 className="mb-3 text-2xl">{plural(group.members.length, 'person', 'people')}</h2>
            <ul className="grid gap-3">{group.members.map((m) => <li key={m.id} className="flex items-center gap-3"><Avatar id={m.id} name={m.name} /><span className="min-w-0 flex-1"><span className="flex items-center gap-1.5 truncate font-semibold">{m.name}{m.id === group.memberId && <span className="font-normal text-soft">(you)</span>}{m.isHost && <Crown className="size-4 text-saffron-deep" aria-label="Host" />}</span><span className="block text-sm text-soft">{m.foodRules ? `${DIET_LABEL[m.foodRules.diet]}${m.foodRules.allergens.length ? `, no ${m.foodRules.allergens.map((a) => allergenLabel(a).toLowerCase()).join(', ')}` : ''}` : open && !m.itemCount ? 'Still choosing' : plural(m.itemCount, 'item')}</span></span><span className="font-semibold tabular-nums">{inr(m.subtotalPaise)}</span></li>)}</ul>
            <p className="mt-4 flex gap-2 text-sm text-soft"><ShieldCheck className="size-4 shrink-0 translate-y-0.5 text-leaf" aria-hidden />Your diet and allergies are shown only to you.</p>
            {group.votes.length > 0 && <div className="mt-4 border-t border-line pt-4"><h3 className="mb-2 text-xl">Votes</h3><ul className="grid gap-2">{[...group.votes].sort((a, b) => b.count - a.count).slice(0, 6).map((v) => <li key={v.kind + v.key} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate">{v.label}</span><span className="text-sm font-semibold text-soft">{plural(v.count, 'vote')}</span></li>)}</ul></div>}
            {open && (group.isHost ? <div className="mt-4 border-t border-line pt-4"><GroupBudget key={group.budgetPaise} group={group} base={base} /></div> : group.budgetPaise !== null && <p className="mt-4 border-t border-line pt-4 text-sm">Budget for the whole order: <strong>{inr(group.budgetPaise)}</strong></p>)}
          </section>
          {group.cart.items.length > 0 && (
            <section className="rounded-3xl bg-paper p-5 shadow-lift">
              <h2 className="mb-4 text-2xl">{group.cart.restaurant?.name}</h2>
              <CartLines cart={group.cart} change={(d, q) => void change(d, q)} busy={busy} canEdit={(memberId) => open && memberId === group.memberId} />
              <p className="mt-4 flex justify-between border-t border-line pt-3 figure text-2xl"><span>Total</span><span>{inr(group.cart.totalPaise)}</span></p>
              {group.isHost && open && <Checkout className="mt-4" cart={group.cart} previewUrl={`${base}/preview`} orderUrl={`${base}/order`} onCart={onCart} onPlaced={(o) => { noteOrder(o); toast('Group order placed'); void navigate(`/orders/${o.id}`); }} />}
              {!group.isHost && open && <p className="mt-3 flex items-center gap-2 text-sm text-soft"><Check className="size-4" aria-hidden />{group.hostName} will check out for everyone.</p>}
              {group.members.length > 1 && <BillSplit group={group} />}
            </section>
          )}
        </aside>
      </div>
      <Dialog open={closing} onClose={() => setClosing(false)} title="Close this group?" description="The link stops working and nobody can add food."><div className="flex justify-end gap-2"><Button tone="outline" onClick={() => setClosing(false)}>Keep it open</Button><Button tone="danger" onClick={() => void close()}>Close group</Button></div></Dialog>
    </Page>
  );
}

export function JoinPage() {
  const { invite } = useParams();
  const { data, error, loading } = useLoad<{ groupId: string; name: string; hostName: string; city: string; expiresAt: string }>(`/api/invites/${invite}`);
  const { me } = useStore();
  const navigate = useNavigate();
  const [form, setForm] = useState<{ name?: string; diet?: Diet; allergens?: string[] }>({});
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const value = { name: form.name ?? (me?.kind === 'member' ? me.name : ''), diet: form.diet ?? me?.diet ?? 'veg', allergens: form.allergens ?? [...(me?.allergens ?? []), ...(me?.untrackedAllergens ?? [])] };
  const join = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setFailed(null);
    try { const { groupId } = await post<{ groupId: string }>(`/api/invites/${invite}/join`, value); void navigate(`/groups/${groupId}`, { replace: true }); } catch (err) { setFailed(message(err)); setBusy(false); }
  };
  return (
    <main className="mx-auto max-w-2xl px-4 py-6 sm:px-8">
      <Link to="/" aria-label="Twiggy Genie home"><Logo /></Link>
      {loading && <div className="mt-12"><SkeletonRows /></div>}
      {error && <Empty title="This invite does not work" action={<Link to="/" className={buttonClass()}>Go to Twiggy Genie</Link>}>{error.message}</Empty>}
      {data && (
        <form onSubmit={(e) => void join(e)} className="mt-10 grid gap-7">
          <div><h1 className="headline text-[clamp(2.8rem,8vw,4.5rem)]">{data.name}</h1><p className="mt-2 text-lg text-soft">{data.hostName} is ordering in {data.city}. Join, add your food, and {data.hostName} will check out. Open until {time(data.expiresAt)}.</p></div>
          <div><label htmlFor="join-name" className="mb-1.5 block font-semibold">Your name</label><input id="join-name" className="field max-w-sm" required maxLength={40} value={value.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><h2 className="mb-2 text-lg">How do you eat?</h2><DietPicker value={value.diet} onChange={(p) => setForm({ ...form, ...p })} /></div>
          <div><h2 className="mb-2 text-lg">Allergies</h2><AllergenPicker value={value.allergens} onChange={(p) => setForm({ ...form, ...p })} /></div>
          <p className="text-sm text-soft">The group sees your name and what you order. Your diet and allergies stay private.</p>
          {failed && <p role="alert" className="rounded-xl bg-chilli-pale p-3 text-chilli">{failed}</p>}
          <Button type="submit" busy={busy} className="justify-self-start px-8">Join the group</Button>
        </form>
      )}
    </main>
  );
}
