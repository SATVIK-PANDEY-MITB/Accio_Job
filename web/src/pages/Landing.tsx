import { ArrowRight, LocateFixed, Mic, Star } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { CITIES, type City, type DishView, type Journey, type Meal, type Profile } from '../../../shared/types.ts';
import { Ingredient } from '../components/art.tsx';
import { Sieve } from '../components/found.tsx';
import { Genie, type Mood } from '../components/Genie.tsx';
import { Logo } from '../components/Logo.tsx';
import { Plate, type PlateItem } from '../components/plate.tsx';
import { Button, buttonClass, DietMark, DishPhoto, Money, Skeleton, ThemeButton } from '../components/ui.tsx';
import { ApiError, post, useLoad } from '../lib/api.ts';
import { cn, inr, plural } from '../lib/format.ts';
import { photoForCuisine } from '../lib/photos.ts';
import { useStore } from '../lib/store.tsx';
import { useSpeechInput } from '../lib/voice.ts';

interface Showcase { city: City; time: { meal: Meal; label: string }; picks: DishView[]; sample: { ask: string; journey: Journey; dishes: DishView[] }; plate: DishView[]; cuisines: { cuisine: string; kitchens: number; dishes: number }[] }
const CENTRES: Record<City, [number, number]> = { Bengaluru: [12.97, 77.59], Mumbai: [19.08, 72.88], Delhi: [28.61, 77.21], Hyderabad: [17.39, 78.49], Chennai: [13.08, 80.27], Pune: [18.52, 73.86] };

/** The light on the table follows the clock in India: pale brass in the morning, tangerine by day, espresso after dark. */
type Light = 'morning' | 'day' | 'night';
function indiaHour() { return Number(new Date().toLocaleString('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' })); }
const lightAt = (h: number): Light => (h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 18 ? 'day' : 'night');
const greetingAt = (h: number) => (h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening');
const TABLE: Record<Light, string> = { morning: 'bg-[#f6cf7a] text-char', day: 'bg-[#f2651a] text-char', night: 'bg-night text-cream' };
const ASKS: Record<Light, [string, string][]> = {
  morning: [['Light breakfast', 'A light breakfast in 30 minutes'], ['Garam nashta', 'Kuch garam nashta chahiye, 200 ke andar'], ['South Indian', 'Idli or dosa near me']],
  day: [['Spicy lunch', 'Something spicy under ₹300'], ['Light lunch', 'A light meal in 40 minutes'], ['Chatpata', 'Kuch chatpata chahiye, 200 ke andar']],
  night: [['Spicy dinner', 'Aaj dinner mein kuch spicy, 300 ke andar'], ['Comfort food', 'Comfort food for a tired evening'], ['Kuch meetha', 'Kuch meetha chahiye']],
};
const toItem = (d: DishView): PlateItem => ({ dishId: d.id, name: d.name, vegType: d.vegType, quantity: 1, pricePaise: d.pricePaise });

/** Try the Living Thali without an account: real dishes and prices from one open kitchen. */
function TryPlate({ dishes, onOrder, busy }: { dishes: DishView[]; onOrder: (ids: string[]) => void; busy: boolean }) {
  const [on, setOn] = useState(() => dishes.slice(0, 3).map((d) => d.id));
  const [limit, setLimit] = useState(1000);
  const picked = on.map((id) => dishes.find((d) => d.id === id)!).filter(Boolean);
  const total = picked.reduce((s, d) => s + d.pricePaise, 0);
  const left = limit * 100 - total;
  const toggle = (id: string) => setOn((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  return (
    <div className="grid items-center gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      <Plate items={picked.map(toItem)} totalPaise={total} limitPaise={limit * 100} onSelect={toggle} onDropDish={(id) => { if (!on.includes(id) && dishes.some((d) => d.id === id)) toggle(id); }} className="mx-auto max-w-[30rem]" />
      <div>
        <h2 className="headline text-[clamp(2.6rem,5.5vw,4.4rem)]">Your cart is a plate</h2>
        <p className="mt-4 max-w-lg text-lg text-soft">Tap a bowl to add it or take it off. The rim is your budget, and it fills as you go. These are real dishes from {dishes[0]!.restaurantName}.</p>
        <ul className="mt-6 flex flex-wrap gap-2">{dishes.map((d) => { const has = on.includes(d.id); return <li key={d.id}><button type="button" aria-pressed={has} draggable onDragStart={(e) => e.dataTransfer.setData('text/dish', d.id)} onClick={() => toggle(d.id)} className={cn('flex min-h-12 items-center gap-2.5 rounded-full border-2 py-1 pr-4 pl-1 text-left transition', has ? 'border-ink bg-ink text-paper' : 'border-line bg-paper hover:border-ink/40')}><DishPhoto name={d.name} sizes="40px" className="size-10 rounded-full" /><span className="leading-tight font-medium">{d.name}</span><span className="figure">{inr(d.pricePaise)}</span></button></li>; })}</ul>
        <div className="mt-7 max-w-md"><label htmlFor="try-budget" className="flex justify-between font-semibold"><span>Budget</span><span className="figure text-xl">₹{limit.toLocaleString('en-IN')}</span></label><input id="try-budget" type="range" min={300} max={2000} step={50} value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="mt-2 h-8 w-full" /></div>
        <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-4"><p><span className="block text-sm text-soft">Total</span><Money paise={total} className="text-4xl leading-none" /></p><p className={cn(left < 0 && 'text-chilli')}><span className="block text-sm">{left < 0 ? 'Over by' : 'Left to spend'}</span><Money paise={Math.abs(left)} className="text-4xl leading-none" /></p><Button busy={busy} disabled={!picked.length} onClick={() => onOrder(on)}>Order this plate<ArrowRight className="size-5" aria-hidden /></Button></div>
      </div>
    </div>
  );
}

export function LandingPage() {
  const { me, setMe, toast, dark } = useStore();
  const navigate = useNavigate();
  const [hour] = useState(indiaHour);
  const light = lightAt(hour);
  // Dark mode always gets the after-dark table, whatever the time is.
  const table: Light = dark ? 'night' : light;
  const [city, setCity] = useState<City>(() => { const c = localStorage.getItem('city'); return CITIES.find((x) => x === c) ?? 'Bengaluru'; });
  const { data } = useLoad<Showcase>(`/api/showcase?city=${me?.onboarded ? me.city : city}`);
  const place = (me?.onboarded ? me.city : city) as City;
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const chooseCity = (c: City) => { localStorage.setItem('city', c); setCity(c); };
  // The coordinates stay in the browser. Only the name of the nearest city is used.
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => {
    const near = CITIES.map((c) => ({ c, d: Math.hypot(p.coords.latitude - CENTRES[c][0], p.coords.longitude - CENTRES[c][1]) })).sort((a, b) => a.d - b.d)[0]!;
    if (near.d > 1.2) toast(`Twiggy is not in your city yet. Showing ${near.c}, the nearest one.`); chooseCity(near.c);
  }, () => toast('Could not get your location. Pick a city instead.', 'error'), { timeout: 10_000 });

  const start = async (next: string) => {
    if (me) { void navigate(next); return; }
    setBusy(true);
    try { setMe(await post<Profile>('/api/auth/guest')); void navigate(`/welcome?next=${encodeURIComponent(next)}&city=${city}`); } catch (e) { toast(e instanceof ApiError ? e.message : 'Could not start. Please try again.', 'error'); setBusy(false); }
  };
  const ask = (q: string) => void start(q.trim() ? `/genie?q=${encodeURIComponent(q.trim())}` : '/genie');
  const voice = useSpeechInput({ lang: 'en-IN', onText: setText, onFinal: (t) => ask(t), onError: (m) => toast(m, 'error') });
  const mood: Mood = voice.listening ? 'listening' : busy ? 'searching' : text ? 'thinking' : 'idle';

  // Depth: the ingredients drift a few pixels against the pointer. Skipped for touch and for reduced motion (see styles.css).
  const move = (e: PointerEvent) => { if (e.pointerType !== 'mouse' || !stage.current) return; stage.current.style.setProperty('--mx', String(e.clientX / innerWidth - 0.5)); stage.current.style.setProperty('--my', String(e.clientY / innerHeight - 0.5)); };
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) { e.preventDefault(); field.current?.focus(); } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);

  const hero = (data?.plate ?? []).slice(0, 6);
  const shown = hero.find((d) => d.id === focus) ?? null;
  return (
    <div className="min-h-full overflow-x-clip">
      <section ref={stage} onPointerMove={move} data-light={table} className={cn('relative overflow-hidden', TABLE[table])}>
        <header className="relative z-20 mx-auto flex max-w-[90rem] items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <Link to="/" aria-label="Twiggy Genie home"><Logo animated className={cn(table === 'day' && '[&_.fill-saffron]:fill-cream')} /></Link>
          <nav aria-label="Account" className="flex items-center gap-1">
            <ThemeButton className="hover:bg-black/10" />
            {me ? <Link to="/genie" className={cn(buttonClass('dark', 'sm'), 'bg-char text-cream hover:bg-char/85', table === 'night' && 'bg-cream text-char hover:bg-cream/90')}>Open Genie</Link> : <><Link to="/login" className="inline-flex min-h-11 items-center px-3 font-semibold underline-offset-4 hover:underline">Log in</Link><Link to="/signup" className={cn(buttonClass('dark', 'sm'), 'bg-char text-cream hover:bg-char/85 max-sm:hidden', table === 'night' && 'bg-cream text-char hover:bg-cream/90')}>Sign up</Link></>}
          </nav>
        </header>
        <main className="relative z-10 mx-auto grid max-w-[90rem] items-center gap-x-6 px-4 pt-4 pb-14 sm:px-8 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,1fr)] lg:pt-2 lg:pb-20">
          <div className="min-w-0 lg:pb-6">
            <div className="flex items-center gap-x-1 sm:text-lg">
              <span><span className="max-[23.5rem]:sr-only">{greetingAt(hour)}{me?.kind === 'member' && me.name ? `, ${me.name.split(' ')[0]}` : ''}. </span>Eating in</span>
              {me?.onboarded ? <Link to="/profile" className="min-h-11 content-center px-1 font-bold underline underline-offset-4">{place}</Link> : (
                <><label htmlFor="city" className="sr-only">City</label><select id="city" value={city} onChange={(e) => chooseCity(e.target.value as City)} className="min-h-11 cursor-pointer bg-transparent px-1 font-bold underline underline-offset-4">{CITIES.map((c) => <option key={c} className="bg-paper text-ink">{c}</option>)}</select>
                  {'geolocation' in navigator && <button type="button" onClick={locate} aria-label="Find my city" title="Find my city" className="grid size-11 place-items-center rounded-full hover:bg-black/10"><LocateFixed className="size-5" aria-hidden /></button>}</>)}
            </div>
            <h1 className="headline mt-2 text-[clamp(3.3rem,9.2vw,8.2rem)] leading-[0.84]">Tell me what you’re craving. <span className={cn('block [font-stretch:75%]', table === 'night' ? 'text-saffron' : 'text-paper')}>I’ll handle the rest.</span></h1>
            <form onSubmit={(e: FormEvent) => { e.preventDefault(); ask(text); }} className="mt-7 flex max-w-2xl items-center gap-1 rounded-full bg-[#fffcf5] p-2 text-char shadow-float focus-within:outline-3 focus-within:outline-offset-2 focus-within:outline-current">
              <label htmlFor="craving" className="sr-only">What are you craving?</label>
              <input ref={field} id="craving" value={text} maxLength={300} aria-keyshortcuts="/" onChange={(e) => setText(e.target.value)} placeholder={voice.listening ? 'Listening…' : ASKS[light][0]![1]} className="min-h-13 min-w-0 flex-1 bg-transparent pl-4 text-lg outline-none placeholder:text-[#6b5346]" autoComplete="off" />
              <button type="button" onClick={voice.listening ? voice.stop : voice.start} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop listening' : 'Speak your craving'} title="Speak your craving" className={cn('grid size-12 shrink-0 place-items-center rounded-full transition', voice.listening ? 'bg-[#a3271a] text-white' : 'hover:bg-[#f4e8d2]')}><Mic className="size-5" aria-hidden /></button>
              <Button type="submit" busy={busy} aria-label="Ask Genie" className="min-h-13 rounded-full bg-char px-4 text-cream hover:bg-char/85 sm:px-6"><span className="max-sm:sr-only">Ask Genie</span><ArrowRight className="size-5" aria-hidden /></Button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick asks">{ASKS[light].map(([label, q]) => <button key={label} type="button" onClick={() => { setText(q); field.current?.focus(); }} className={cn('min-h-11 rounded-full border-2 px-4 font-semibold transition', table === 'night' ? 'border-cream/40 hover:border-cream' : 'border-char/45 hover:border-char')}>{label}</button>)}</div>
            <p className="mt-5 max-w-xl leading-relaxed">Every dish is checked against your diet, allergies and budget. Nothing is ordered until you say yes.</p>
          </div>

          <div className="relative mx-auto mt-28 w-[min(100%,33rem)] lg:mt-32 lg:w-full lg:max-w-[42rem]">
            <Ingredient kind="leaf" className="depth absolute -top-14 left-0 w-16 [--d:-34]" /><Ingredient kind="chilli" className="depth absolute -top-20 right-[24%] w-12 [--d:26] sm:top-[30%] sm:right-auto sm:-left-[13%] sm:w-20" /><Ingredient kind="anise" className="depth absolute -top-6 right-[6%] w-14 [--d:-22]" />
            <Ingredient kind="lemon" className="depth absolute right-0 bottom-[12%] w-16 [--d:40] max-sm:hidden sm:w-20" /><Ingredient kind="peppercorn" className="depth absolute bottom-[14%] left-0 w-12 max-sm:hidden [--d:-18]" /><Ingredient kind="onion" className="depth absolute top-[16%] -right-4 w-14 [--d:30] max-sm:hidden" />
            <Genie mood={mood} className="absolute -top-[23%] left-1/2 z-10 w-[31%] -translate-x-1/2 drop-shadow-[0_12px_18px_rgb(43_23_16/0.35)]" />
            {data ? <Plate items={hero.map(toItem)} totalPaise={0} className="[&_ul_span]:text-ink" selected={focus} onSelect={(id) => setFocus(focus === id ? null : id)} /> : <div className="plate aspect-square w-full rounded-full shadow-float"><span className="sr-only" role="status">Loading today’s dishes</span></div>}
            <div className="mt-4 flex min-h-14 items-center justify-center gap-3 text-center" aria-live="polite">
              {shown ? <button type="button" onClick={() => { setText(`${shown.name.replace(/ \(.*\)$/, '')} near me`); field.current?.focus(); }} className="flex min-h-12 items-center gap-2.5 rounded-full bg-[#fffcf5] px-5 font-semibold text-char shadow-lift"><span className="[&_svg]:text-[#1f6a3b]"><DietMark type={shown.vegType} /></span>{shown.name}<span className="figure text-lg">{inr(shown.pricePaise)}</span></button> : data && <p>On the table: {hero[0]?.restaurantName}, {place}. Tap a bowl.</p>}
            </div>
          </div>
        </main>
      </section>

      {data ? (
        <>
          <section className="mx-auto max-w-[90rem] px-4 pt-20 pb-4 sm:px-8" aria-labelledby="cuisines">
            <h2 id="cuisines" className="headline text-[clamp(2.6rem,5.5vw,4.4rem)]">Open in {place} now</h2>
            <ul className="-mx-4 mt-6 flex snap-x scroll-px-4 gap-4 overflow-x-auto px-4 pb-4 scrollbar-none sm:-mx-8 sm:scroll-px-8 sm:gap-6 sm:px-8">{data.cuisines.map((c) => (
              <li key={c.cuisine} className="w-36 shrink-0 snap-start sm:w-48 lg:w-auto lg:min-w-44 lg:max-w-60 lg:flex-1"><button type="button" onClick={() => void start(`/discover?cuisine=${encodeURIComponent(c.cuisine)}`)} className="group block w-full rounded-3xl text-left"><span className="katori block aspect-square w-full rounded-full p-1.5"><DishPhoto name={`${c.cuisine} food`} src={photoForCuisine(c.cuisine, '2')} sizes="190px" className="size-full rounded-full transition duration-500 group-hover:rotate-6" /></span><span className="mt-3 block font-display text-2xl leading-none font-bold [font-stretch:85%]">{c.cuisine}</span><span className="text-soft">{plural(c.kitchens, 'kitchen')}, {plural(c.dishes, 'dish', 'dishes')}</span></button></li>))}</ul>
          </section>

          {data.plate.length > 2 && <section className="mx-auto max-w-[80rem] px-4 py-20 sm:px-8"><TryPlate key={place} dishes={data.plate} busy={busy} onOrder={(ids) => void start(`/thali?dishes=${ids.join(',')}`)} /></section>}

          <section className="bg-night text-cream [--color-ink:#fff4e2] [--color-soft:#d3bcaa]">
            <div className="mx-auto grid max-w-[80rem] gap-x-16 gap-y-10 px-4 py-20 sm:px-8 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
              <div><h2 className="headline text-[clamp(2.6rem,5.5vw,4.4rem)]">See why it chose that</h2><p className="mt-4 max-w-md text-lg text-soft">Every answer opens up to show the search behind it. This one ran just now, on the {place} menu.</p><p className="mt-7 rounded-3xl rounded-bl-md bg-cream px-5 py-3.5 text-xl font-medium text-char">{data.sample.ask}</p></div>
              <div><Sieve journey={data.sample.journey} />{data.sample.dishes.length > 0 && <ul className="mt-7 grid gap-3 border-t border-cream/20 pt-5">{data.sample.dishes.map((d) => <li key={d.id} className="flex items-center gap-3"><DishPhoto name={d.name} sizes="56px" className="size-14 rounded-full" /><span className="min-w-0 flex-1"><span className="block font-semibold">{d.name}</span><span className="block truncate text-sm text-soft">{d.restaurantName}, {d.etaMinutes} min</span></span><span className="figure text-xl">{inr(d.pricePaise)}</span></li>)}</ul>}</div>
            </div>
          </section>

          <section className="mx-auto grid max-w-[80rem] gap-x-16 gap-y-10 px-4 py-20 sm:px-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <div>
              <h2 className="headline text-[clamp(2.6rem,5.5vw,4.4rem)]">Right for {data.time.label.toLowerCase()}</h2>
              <ol className="mt-6 divide-y divide-line border-y border-line">{data.picks.slice(0, 5).map((d) => <li key={d.id}><button type="button" onClick={() => ask(`${d.name.replace(/ \(.*\)$/, '')} near me`)} className="group flex w-full items-center gap-4 py-3 text-left"><DishPhoto name={d.name} sizes="64px" className="size-16 shrink-0 rounded-full transition group-hover:scale-105" /><span className="min-w-0 flex-1"><span className="flex items-start gap-2 text-lg leading-tight font-semibold"><span className="pt-0.5"><DietMark type={d.vegType} /></span>{d.name}</span><span className="block truncate text-soft">{d.restaurantName}</span></span><span className="hidden items-center gap-1 text-soft sm:inline-flex"><Star className="size-4 fill-brass text-brass" aria-hidden />{d.rating.toFixed(1)}</span><span className="figure text-xl">{inr(d.pricePaise)}</span></button></li>)}</ol>
            </div>
            <div className="grid content-start gap-8 lg:pt-3">{([['Ask what if', 'Cheaper, sooner, milder, or for five people. Compare real options before your cart changes.', '/what-if', 'Explore options'], ['Order together', 'Share a link or a QR code. Everyone picks for themselves, and Genie finds kitchens that suit you all.', '/groups', 'Start a group'], ['Bring your own AI', 'Every tool Genie uses is open to Claude or any MCP client, with a private token you control.', '/connect', 'Get a token']] as const).map(([title, body, to, cta]) => <div key={title}><h3 className="text-3xl leading-none">{title}</h3><p className="mt-2 mb-1.5 max-w-md text-soft">{body}</p><Link to={to} className="inline-flex min-h-11 items-center gap-2 font-semibold linkish">{cta}<ArrowRight className="size-4" aria-hidden /></Link></div>)}</div>
          </section>
        </>
      ) : <div className="mx-auto grid max-w-[80rem] gap-6 px-4 py-20 sm:px-8"><Skeleton className="h-14 w-80" /><Skeleton className="h-52" /></div>}
      <footer className="border-t border-line"><div className="mx-auto flex max-w-[90rem] flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-soft sm:px-8"><p>A competition project with simulated restaurants. No real food or payments.</p><nav aria-label="About" className="flex gap-6"><Link to="/privacy" className="linkish">Your data</Link><Link to="/credits" className="linkish">Photo credits</Link></nav></div></footer>
    </div>
  );
}
