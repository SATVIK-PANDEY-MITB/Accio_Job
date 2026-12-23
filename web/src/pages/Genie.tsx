import { History, Plus, ShoppingBag } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Craving, DishView, MemoryView, Meal } from '../../../shared/types.ts';
import { useMyCart } from '../components/cart.tsx';
import { Composer, LimitsBar, Message } from '../components/chat.tsx';
import { DishCard } from '../components/dishes.tsx';
import { Genie } from '../components/Genie.tsx';
import { Logo } from '../components/Logo.tsx';
import { Conversations, conversationsChanged, openCart } from '../components/Shell.tsx';
import { useSurprise } from '../components/surprise.tsx';
import { Chip, Dialog, Failed, IconButton, Money, Skeleton, SkeletonRows } from '../components/ui.tsx';
import { useLoad } from '../lib/api.ts';
import { useChat } from '../lib/chat.ts';
import { plural } from '../lib/format.ts';
import { useStore } from '../lib/store.tsx';
import { stopSpeaking } from '../lib/voice.ts';

interface Recommendations { time: { meal: Meal; label: string }; usual: (DishView & { timesOrdered: number })[]; favourites: MemoryView[]; suggestions: DishView[] }
const PROMPTS: Record<Meal, string[]> = {
  breakfast: ['A light breakfast in 30 minutes', 'Kuch garam nashta chahiye, 200 ke andar', 'Idli or dosa near me'], lunch: ['Something spicy under ₹300', 'A light lunch', 'Kuch achha sa khana hai, 250 ke andar'],
  snack: ['Chaat for this evening', 'Kuch chatpata chahiye', 'A snack under ₹150'], dinner: ['Spicy dinner under ₹300, in 45 minutes', 'Comfort food for a tired evening', 'Aaj dinner mein kuch spicy, 300 ke andar'],
  late_night: ['A late night bite under ₹250', 'Kuch meetha chahiye', 'Something light, it is late'], dessert: ['Something sweet', 'Kuch meetha chahiye', 'Gulab jamun near me'],
};
const HEADING: Record<Meal, string> = { breakfast: 'Good for breakfast', lunch: 'Good for lunch', snack: 'Good for this evening', dinner: 'Good for dinner', late_night: 'Open late, good now', dessert: 'Something sweet' };

function Welcome({ onSay }: { onSay: (t: string) => void }) {
  const { me, cart } = useStore();
  const { data, error, reload } = useLoad<Recommendations>('/api/recommendations');
  const { data: cravings, error: noCravings } = useLoad<Craving[]>('/api/cravings');
  const { add, change, busy, dialog } = useMyCart();
  const surprise = useSurprise();
  const inCart = new Map(cart?.items.map((i) => [i.dishId, i.quantity]));
  const usual = data?.usual ?? [];
  const picks = [...usual, ...(data?.suggestions ?? []).filter((s) => !usual.some((u) => u.id === s.id))].slice(0, 6);
  return (
    <div className="pt-2 sm:pt-6">
      <div className="flex items-end gap-3 sm:gap-6">
        <div className="min-w-0 flex-1"><h1 className="headline text-[clamp(2.7rem,7.5vw,4.75rem)]">{me?.kind === 'member' ? `${me.name.split(' ')[0]}, what are you craving?` : 'What are you craving?'}</h1></div>
        <Genie className="-mb-1 w-24 shrink-0 sm:w-36" />
      </div>
      <p className="mt-4 max-w-xl text-lg text-soft">Say it your way, in English, Hindi or Hinglish. I check your diet, allergies and budget, and I never order without your yes.</p>
      <div className="mt-6 flex flex-wrap gap-2">
        {usual.length > 0 && <Chip onClick={() => onSay('Order my usual')}>Order my usual</Chip>}
        {(data ? PROMPTS[data.time.meal] : PROMPTS.lunch).map((p) => <Chip key={p} onClick={() => onSay(p)}>{p}</Chip>)}
        <Chip className="border-saffron bg-saffron text-char hover:bg-saffron-deep" onClick={surprise.roll}>Surprise me</Chip>
      </div>
      {!noCravings && (
        <section className="mt-9" aria-label="Cravings">
          <h2 className="mb-2 text-3xl">Or start from a craving</h2>
          <ul className="grid gap-x-8 sm:grid-cols-2">{!cravings && Array.from({ length: 8 }, (_, i) => <li key={i} className="border-b border-line py-2.5"><Skeleton className="h-[3.1rem]" /></li>)}{cravings?.map((c) => <li key={c.key} className="border-b border-line"><button type="button" onClick={() => onSay(c.ask)} className="group grid w-full gap-0.5 py-2.5 text-left"><span className="font-display text-xl leading-tight font-bold [font-stretch:88%] group-hover:text-ember">{c.label}</span><span className="text-sm text-soft">{c.rule}</span></button></li>)}</ul>
        </section>
      )}
      <section className="mt-10" aria-label="Recommendations">
        <h2 className="mb-3 text-3xl">{usual.length ? 'Your usuals and more' : data ? HEADING[data.time.meal] : 'Good right now'}</h2>
        {error && <Failed error={error} onRetry={reload} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {!data && !error && Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-72 rounded-3xl" />)}
          {picks.map((d) => <DishCard key={d.id} dish={d} onAdd={(x) => void add(x)} onChange={(id, q) => void change(id, q)} quantity={inCart.get(d.id)} busy={busy === d.id} />)}
        </div>
        {data && !picks.length && <p className="text-soft">Nothing open near you fits your diet and budget right now. Tell me what you want and I will look further.</p>}
      </section>
      {dialog}{surprise.node}
    </div>
  );
}

export function GeniePage() {
  const { id = null } = useParams();
  const [query, setQuery] = useSearchParams();
  const navigate = useNavigate();
  const { cart, toast } = useStore();
  const chat = useChat(id, useCallback((c: string) => { void navigate(`/genie/${c}`, { replace: true }); }, [navigate]));
  const { messages, suggestions, awaiting, streaming, send } = chat;
  const [history, setHistory] = useState(false);
  const [speaking, setSpeaking] = useState(() => localStorage.getItem('speak') === 'on');
  const log = useRef<HTMLDivElement>(null);

  // A craving typed on the landing page arrives as ?q= and is sent once.
  useEffect(() => { const q = query.get('q'); if (q && !id) { setQuery({}, { replace: true }); void send(q); } }, [query, id, send, setQuery]);
  // The latest question stays at the top, so its answer reads from the start however long it is.
  useEffect(() => { if (messages.length) [...(log.current?.querySelectorAll('[data-role=user]') ?? [])].at(-1)?.scrollIntoView({ block: 'start' }); }, [messages, suggestions]);
  useEffect(() => { if (!streaming && messages.length) conversationsChanged(); }, [streaming, messages.length]);

  const toggleSpeaking = (on: boolean) => { localStorage.setItem('speak', on ? 'on' : 'off'); setSpeaking(on); if (!on) stopSpeaking(); toast(on ? 'I will read replies aloud' : 'Reading aloud is off'); };
  const lastAsk = messages.findLastIndex((m) => m.role === 'user');
  // Placing an order is never repeated by "ask again".
  const canRepeat = !streaming && lastAsk >= 0 && !messages.slice(lastAsk).some((m) => m.cards.some((c) => c.type === 'order'));
  const count = cart?.itemCount ?? 0;
  return (
    <div className="mx-auto flex min-h-full max-w-5xl flex-col px-4 sm:px-8">
      <header className="sticky top-0 z-20 -mx-4 flex items-center border-b border-line bg-ivory px-4 py-1.5 sm:-mx-8 sm:px-8 xl:hidden">
        <Link to="/" aria-label="Twiggy Genie home" className="mr-auto lg:invisible"><Logo className="text-xl [&_svg]:size-8 max-[24rem]:[&>span:last-child]:sr-only" /></Link>
        {count > 0 && <button type="button" onClick={openCart} aria-label={`Cart, ${plural(count, 'item')}`} className="flex min-h-10 items-center gap-2 rounded-full bg-night px-3.5 text-cream"><ShoppingBag className="size-4 text-saffron" aria-hidden />{count}<Money paise={cart!.totalPaise} className="text-lg" /></button>}
        <IconButton label="Earlier chats" className="lg:hidden" onClick={() => setHistory(true)}><History className="size-5" aria-hidden /></IconButton>
        <IconButton label="New conversation" className="lg:hidden" onClick={() => void navigate('/genie')}><Plus className="size-5" aria-hidden /></IconButton>
      </header>
      <div ref={log} className="flex-1 pt-6 pb-6" role="log" aria-live="polite" aria-busy={streaming}>
        {chat.loadError && <Failed error={chat.loadError} onRetry={id ? chat.reload : undefined} />}
        {chat.loading && <SkeletonRows rows={3} />}
        {!id && !messages.length && !query.get('q') && <Welcome onSay={(t) => void send(t)} />}
        <div className="grid gap-7">{messages.map((m, i) => (
          <Message key={m.id} message={m} last={i === messages.length - 1} awaiting={awaiting && !streaming && i === messages.length - 1} replies={suggestions} onSay={(t) => void send(t)}
            onEdit={canRepeat && i === lastAsk ? (t) => void send(t, m.id) : undefined} onAgain={canRepeat && i === messages.length - 1 && m.role === 'assistant' ? () => void send(messages[lastAsk]!.content, messages[lastAsk]!.id) : undefined} />))}</div>
        {suggestions.length > 0 && !streaming && <div className="mt-5 flex animate-rise flex-wrap gap-2 sm:pl-22">{suggestions.map((s) => <Chip key={s} onClick={() => void send(s)}>{s}</Chip>)}</div>}
      </div>
      <div className="sticky bottom-0 z-10 -mx-4 border-t border-line bg-ivory px-4 pt-2.5 pb-3 sm:-mx-8 sm:px-8 sm:pb-5">
        <LimitsBar constraints={chat.constraints} changed={chat.changed} onChange={chat.setLimit} />
        <Composer onSend={(t) => void send(t)} onStop={chat.stop} streaming={streaming} speaking={speaking} onSpeaking={toggleSpeaking} />
      </div>
      <Dialog open={history} onClose={() => setHistory(false)} title="Earlier chats" side="left"><Conversations onNavigate={() => setHistory(false)} /></Dialog>
    </div>
  );
}
