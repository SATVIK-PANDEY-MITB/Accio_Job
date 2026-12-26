import { ArrowLeft, Download, Trash2 } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { CITIES, type City, type MemoryView, type Profile, type TasteView } from '../../../shared/types.ts';
import { Heat } from '../components/art.tsx';
import { Genie } from '../components/Genie.tsx';
import { Logo } from '../components/Logo.tsx';
import { AllergenPicker, BudgetField, DietPicker, fromProfile, PlaceFields, toBody, type Preferences } from '../components/preferences.tsx';
import { LINKS, Page, PageHeader } from '../components/Shell.tsx';
import { Button, buttonClass, Dialog, DishPhoto, Failed, IconButton, Segmented, Skeleton } from '../components/ui.tsx';
import { api, ApiError, post, useLoad } from '../lib/api.ts';
import { cn, inr, plural } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';

/** Only paths inside this app are allowed as a redirect target. */
const safeNext = (v: string | null) => (v && /^\/(?!\/|\\)/.test(v) ? v : '/genie');
const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

function Split({ photo, alt, children }: { photo: string; alt: string; children: ReactNode }) {
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)]">
      <main className="flex flex-col px-4 py-6 sm:px-10"><Link to="/" aria-label="Twiggy Genie home" className="self-start"><Logo /></Link><div className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center py-10">{children}</div></main>
      <div className="relative hidden overflow-hidden bg-saffron lg:block"><div className="plate absolute top-1/2 left-[14%] aspect-square h-[78%] -translate-y-1/2 rounded-full p-[4%] shadow-float"><DishPhoto name={alt || 'Food on a plate'} src={`/dishes/${photo}.jpg`} sizes="60vw" eager className="size-full rounded-full" /></div><Genie decorative className="absolute bottom-6 left-6 w-40" /></div>
    </div>
  );
}

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { me, setMe } = useStore();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<'form' | 'guest' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const next = safeNext(params.get('next'));
  const signup = mode === 'signup';
  if (me && me.kind === 'member' && !busy) return <Navigate to={next} replace />;

  const enter = async (kind: 'form' | 'guest', go: () => Promise<Profile>) => {
    setBusy(kind); setError(null);
    try { const p = await go(); setMe(p); void navigate(p.onboarded ? next : `/welcome?next=${encodeURIComponent(next)}`, { replace: true }); } catch (e) { setError(message(e)); setBusy(null); }
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    void enter('form', () => post<Profile>(`/api/auth/${mode}`, f));
  };
  return (
    <Split photo={signup ? 'veg-thali' : 'masala-dosa'} alt={signup ? 'Vegetarian thali' : 'Masala dosa'}>
      <h1 className="headline text-[clamp(2.8rem,7vw,4.5rem)]">{signup ? 'Pull up a chair' : 'Good to see you again'}</h1>
      <p className="mt-2 text-lg text-soft">{signup ? 'An account keeps your diet, orders and favourites.' : 'Log in to pick up where you left off.'}</p>
      <form onSubmit={submit} className="mt-8 grid gap-4">
        {signup && <div><label htmlFor="name" className="mb-1.5 block font-semibold">Name</label><input id="name" name="name" className="field" required maxLength={80} autoComplete="name" /></div>}
        <div><label htmlFor="email" className="mb-1.5 block font-semibold">Email</label><input id="email" name="email" type="email" className="field" required autoComplete="email" /></div>
        <div><label htmlFor="password" className="mb-1.5 block font-semibold">Password</label><input id="password" name="password" type="password" className="field" required minLength={signup ? 8 : 1} aria-describedby={signup ? 'password-hint' : undefined} autoComplete={signup ? 'new-password' : 'current-password'} />{signup && <p id="password-hint" className="mt-1.5 text-sm text-soft">At least 8 characters.</p>}</div>
        {error && <p role="alert" className="rounded-xl bg-chilli-pale p-3 text-chilli">{error}</p>}
        <Button type="submit" busy={busy === 'form'} disabled={busy !== null}>{signup ? 'Create account' : 'Log in'}</Button>
      </form>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
        <p>{signup ? 'Already have an account?' : 'New here?'} <Link to={`/${signup ? 'login' : 'signup'}?next=${encodeURIComponent(next)}`} className="font-semibold underline underline-offset-4">{signup ? 'Log in' : 'Create an account'}</Link></p>
        {!me && <Button tone="outline" size="sm" busy={busy === 'guest'} disabled={busy !== null} onClick={() => void enter('guest', () => post<Profile>('/api/auth/guest'))}>Try as a guest</Button>}
      </div>
    </Split>
  );
}

const STEPS = [['How do you eat?', 'Genie will never suggest anything outside this.'], ['Anything to avoid?', 'Dishes with these are hidden and blocked at checkout.'], ['Where and how much?', 'You can change this whenever you like.']] as const;
export function WelcomePage() {
  const { me, setMe } = useStore();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<Preferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (me === undefined) return null;
  if (me === null) return <Navigate to="/login" replace />;
  const chosen = CITIES.find((c) => c === params.get('city')) as City | undefined;
  const value = draft ?? { ...fromProfile(me), diet: me.onboarded ? me.diet : 'veg', ...(chosen && !me.onboarded && chosen !== me.city ? { city: chosen, address: '' } : {}) };
  const change = (p: Partial<Preferences>) => setDraft({ ...value, ...p });
  const finish = async (body: Preferences) => {
    setBusy(true); setError(null);
    try { setMe(await api<Profile>('/api/profile', { method: 'PATCH', body: toBody({ ...body, address: body.address || `City Centre, ${body.city}` }) })); void navigate(safeNext(params.get('next')), { replace: true }); } catch (err) { setError(message(err)); setBusy(false); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (step < 2) setStep(step + 1); else void finish(value); };
  return (
    <Split photo={['veg-thali', 'fruit-custard', 'butter-chicken'][step]!} alt="">
      <div className="mb-6 flex items-center gap-2" role="progressbar" aria-label={`Step ${step + 1} of 3`} aria-valuenow={step + 1} aria-valuemin={1} aria-valuemax={3}>
        {step > 0 && <IconButton label="Back" className="-ml-3" onClick={() => setStep(step - 1)}><ArrowLeft className="size-5" aria-hidden /></IconButton>}
        {STEPS.map((_, i) => <span key={i} className={cn('h-1.5 flex-1 rounded-full transition-colors', i <= step ? 'bg-saffron' : 'bg-sand')} />)}
      </div>
      <h1 className="headline text-[clamp(2.8rem,7vw,4.5rem)]">{STEPS[step]![0]}</h1>
      <p className="mt-2 mb-7 text-lg text-soft">{STEPS[step]![1]}</p>
      <form onSubmit={submit} className="grid gap-6">
        {step === 0 && <DietPicker value={value.diet} onChange={change} />}
        {step === 1 && <AllergenPicker value={value.allergens} onChange={change} />}
        {step === 2 && <><PlaceFields value={value} onChange={change} /><BudgetField value={value.budget} onChange={change} /></>}
        {error && <p role="alert" className="rounded-xl bg-chilli-pale p-3 text-chilli">{error}</p>}
        <Button type="submit" busy={busy} className="justify-self-start px-8">{step === 2 ? 'Start ordering' : step === 1 && !value.allergens.length ? 'No allergies' : 'Continue'}</Button>
      </form>
      {!me.onboarded && <p className="mt-8 border-t border-line pt-5 text-soft"><button type="button" disabled={busy} onClick={() => void finish({ ...value, diet: 'nonveg', allergens: [] })} className="min-h-11 font-semibold text-ink linkish">Skip and show me everything</button><span className="block text-sm">That means all food, including meat, and no allergy checks, until you set them in your profile.</span></p>}
    </Split>
  );
}

const Section = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => <section className="grid gap-x-10 gap-y-4 border-t border-line py-8 md:grid-cols-[14rem_minmax(0,1fr)]"><div><h2 className="text-3xl leading-none">{title}</h2>{hint && <p className="mt-1 text-sm text-soft">{hint}</p>}</div><div className="min-w-0">{children}</div></section>;

/** Counts of the user's own delivered orders, drawn as bars. Each bar's length is its count. */
function Bars({ title, rows }: { title: string; rows: { label: string; count: number }[] }) {
  const top = Math.max(1, ...rows.map((r) => r.count));
  if (!rows.length) return null;
  return <div><h3 className="mb-2 text-xl">{title}</h3><ul className="grid gap-2">{rows.map((r) => <li key={r.label} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_2rem] items-center gap-3 text-[0.95rem]"><span className="truncate" title={r.label}>{r.label}</span><span className="h-4 rounded-full bg-sand" aria-hidden><span className="block h-full rounded-full bg-saffron" style={{ width: `${(r.count / top) * 100}%` }} /></span><span className="figure text-right text-lg">{r.count}</span></li>)}</ul></div>;
}
function Taste() {
  const taste = useLoad<TasteView>('/api/taste');
  const memory = useLoad<MemoryView[]>('/api/memories');
  const { me, setMe, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const reload = () => { taste.reload(); memory.reload(); };
  const forget = async (m: MemoryView) => { try { await api(`/api/memories?${new URLSearchParams({ kind: m.kind, key: m.key })}`, { method: 'DELETE' }); reload(); } catch (e) { toast(message(e), 'error'); } };
  const reset = async () => { try { await api('/api/taste', { method: 'DELETE' }); reload(); toast('Genie has forgotten what you like'); } catch (e) { toast(message(e), 'error'); } };
  const learning = async (on: boolean) => { setBusy(true); try { setMe(await api<Profile>('/api/profile', { method: 'PATCH', body: { learning: on } })); reload(); } catch (e) { toast(message(e), 'error'); } finally { setBusy(false); } };
  const t = taste.data;
  const error = taste.error ?? memory.error;
  return (
    <div className={cn(busy && 'opacity-60')}>
      <label className="mb-6 flex cursor-pointer items-start gap-3"><input type="checkbox" checked={me!.learning} disabled={busy} onChange={(e) => void learning(e.target.checked)} className="mt-1 size-5 accent-saffron" /><span><span className="block font-semibold">Learn from my delivered orders</span><span className="text-sm text-soft">Turn this off and nothing new is remembered or used.</span></span></label>
      {error ? <Failed error={error} onRetry={reload} /> : !t || !memory.data ? <Skeleton className="h-40" /> : !t.learning ? null : !t.orders && !memory.data.length ? <p className="text-soft">Nothing yet. Once an order is delivered, Genie remembers it, so you can say “order my usual”.</p> : (
        <div className="grid gap-7">
          <dl className="flex flex-wrap gap-x-10 gap-y-3"><div><dt className="text-sm text-soft">Delivered orders</dt><dd className="figure text-3xl">{t.orders}</dd></div>{t.averageSpendPaise !== null && <div><dt className="text-sm text-soft">Usual spend</dt><dd className="figure text-3xl">{inr(t.averageSpendPaise)}</dd></div>}{t.averageSpice !== null && <div><dt className="text-sm text-soft">Usual spice</dt><dd className="flex items-center gap-2"><span className="figure text-3xl">{t.averageSpice}</span><Heat level={Math.round(t.averageSpice)} /></dd></div>}</dl>
          <Bars title="Cuisines" rows={t.cuisines} /><Bars title="Dishes" rows={t.dishes} /><Bars title="When you order" rows={t.hours} />
          {t.tryNext.length > 0 && <div><h3 className="mb-1 text-xl">You could try</h3><ul className="divide-y divide-line">{t.tryNext.map((n) => <li key={n.cuisine}><Link to={`/discover?cuisine=${encodeURIComponent(n.cuisine)}`} className="block py-2.5 hover:underline"><span className="font-semibold">{n.cuisine}</span><span className="block text-sm text-soft">{n.reason}</span></Link></li>)}</ul></div>}
          {memory.data.length > 0 && <details className="group"><summary className="min-h-11 py-2 font-semibold"><span className="linkish">Edit what Genie remembers</span></summary><ul className="divide-y divide-line">{memory.data.map((m) => <li key={`${m.kind}:${m.key}`} className="flex items-center justify-between gap-3 py-1"><span><span className="font-medium">{m.label}</span> <span className="text-sm text-soft">{m.kind}, {plural(m.count, 'order')}</span></span><IconButton label={`Forget ${m.label}`} onClick={() => void forget(m)}><Trash2 className="size-4" aria-hidden /></IconButton></li>)}</ul></details>}
          <Button tone="danger" size="sm" className="justify-self-start" onClick={() => void reset()}>Forget everything</Button>
        </div>
      )}
    </div>
  );
}

function YourData({ member }: { member: boolean }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const remove = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError(null);
    const password = member ? String(new FormData(e.currentTarget).get('password')) : undefined;
    try { await api('/api/me', { method: 'DELETE', body: { password } }); location.assign('/'); } catch (err) { setError(message(err)); setBusy(false); }
  };
  return (
    <div className="grid justify-items-start gap-3">
      <div className="flex flex-wrap gap-2">
        <a href="/api/me/export" download className={buttonClass('outline')}><Download className="size-5" aria-hidden />Download my data</a>
        <Button tone="outline" onClick={() => { setError(null); setOpen(true); }}><Trash2 className="size-5" aria-hidden />{member ? 'Delete my account' : 'Delete my guest data'}</Button>
      </div>
      <Link to="/privacy" className="inline-flex min-h-11 items-center linkish">How your data is used</Link>
      <Dialog open={open} onClose={() => setOpen(false)} title={member ? 'Delete your account?' : 'Delete your guest data?'} description="Your profile, orders, chats, saved plates, access tokens and groups you host are erased at once. This cannot be undone.">
        <form onSubmit={(e) => void remove(e)} className="grid gap-4">
          {member && <div><label htmlFor="delete-password" className="mb-1.5 block font-semibold">Your password</label><input id="delete-password" name="password" type="password" autoComplete="current-password" required className="field" /></div>}
          {error && <p role="alert" className="text-chilli">{error}</p>}
          <div className="flex justify-end gap-2"><Button tone="outline" onClick={() => setOpen(false)}>Keep it</Button><Button type="submit" tone="danger" busy={busy}>Delete everything</Button></div>
        </form>
      </Dialog>
    </div>
  );
}

export function ProfilePage() {
  const { me, setMe, toast, theme, setTheme, sounds, setSounds } = useStore();
  const [draft, setDraft] = useState<(Preferences & { name: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!me) return null;
  const value = draft ?? { ...fromProfile(me), name: me.name };
  const change = (p: Partial<Preferences & { name: string }>) => setDraft({ ...value, ...p });
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { setMe(await api<Profile>('/api/profile', { method: 'PATCH', body: { ...toBody(value), name: value.name } })); setDraft(null); toast('Profile saved'); } catch (err) { setError(message(err)); } finally { setBusy(false); }
  };
  // A full page load also drops everything this user had in memory.
  const logout = async () => { try { await post('/api/auth/logout'); location.assign('/'); } catch (e) { toast(message(e), 'error'); } };
  return (
    <Page>
      <PageHeader title="Your profile" action={<Button tone="outline" onClick={() => void logout()}>Log out</Button>}>{me.email ?? 'You are browsing as a guest. Create an account to keep your orders on other devices.'}</PageHeader>
      {me.kind !== 'member' && <Link to="/signup" className="mb-6 inline-block font-semibold underline underline-offset-4">Create an account</Link>}
      <nav aria-label="More" className="mb-8 grid grid-cols-2 gap-2 lg:hidden">{LINKS.filter(([to]) => !['/discover', '/thali', '/orders'].includes(to)).map(([to, label, Icon]) => <Link key={to} to={to} className={cn(buttonClass('outline'), 'justify-start px-3.5 text-sm')}><Icon className="size-5 shrink-0" />{label}</Link>)}</nav>
      <form onSubmit={(e) => void save(e)}>
        <Section title="Name"><label htmlFor="profile-name" className="sr-only">Name</label><input id="profile-name" className="field max-w-md" required maxLength={80} value={value.name} onChange={(e) => change({ name: e.target.value })} /></Section>
        <Section title="Diet" hint="Applies to search, the cart and checkout."><DietPicker value={value.diet} onChange={change} /></Section>
        <Section title="Allergies"><AllergenPicker value={value.allergens} onChange={change} /></Section>
        <Section title="Delivery"><PlaceFields value={value} onChange={change} /></Section>
        <Section title="Budget" hint="Going over it needs a second yes."><BudgetField value={value.budget} onChange={change} /></Section>
        <div className={cn('sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 border-t border-line bg-ivory py-4', !draft && !error && 'hidden')}>
          {error && <p role="alert" className="mr-auto text-chilli">{error}</p>}
          <Button tone="outline" onClick={() => { setDraft(null); setError(null); }}>Discard</Button><Button type="submit" busy={busy}>Save changes</Button>
        </div>
      </form>
      <Section title="Your taste" hint="Counted from your own delivered orders. Group orders are left out."><Taste /></Section>
      <Section title="Look and sound"><div className="grid justify-items-start gap-5"><Segmented label="Colours" value={theme} onChange={setTheme} options={[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]} /><label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={sounds} onChange={(e) => setSounds(e.target.checked)} className="size-5 accent-saffron" /><span className="font-semibold">Play a sound when an order moves on</span></label></div></Section>
      <Section title="Your data" hint="It belongs to you."><YourData member={me.kind === 'member'} /></Section>
    </Page>
  );
}
