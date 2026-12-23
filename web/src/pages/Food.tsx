import { ArrowLeft, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { CUISINES, type DishView, type RestaurantView } from '../../../shared/types.ts';
import { MyCart, useMyCart } from '../components/cart.tsx';
import { DishCard } from '../components/dishes.tsx';
import { MenuView, RestaurantTile, type MenuData } from '../components/menu.tsx';
import { Page, PageHeader } from '../components/Shell.tsx';
import { useSurprise } from '../components/surprise.tsx';
import { Button, Chip, DishPhoto, Empty, Failed, Segmented, Skeleton, SkeletonRows } from '../components/ui.tsx';
import { useLoad } from '../lib/api.ts';
import { cn, plural } from '../lib/format.ts';
import { photoForCuisine } from '../lib/photos.ts';
import { useStore } from '../lib/store.tsx';

const PAGE = 12;
interface DishResult { dishes: DishView[]; total: number; warnings: string[]; noMatch?: { reasons: string[]; alternatives: DishView[] } }

function DishResults({ query, onMore }: { query: URLSearchParams; onMore: () => void }) {
  const { data, error, loading, reload } = useLoad<DishResult>(`/api/dishes?${query}`);
  const { cart } = useStore();
  const { add, change, busy, dialog } = useMyCart();
  if (error) return <Failed error={error} onRetry={reload} />;
  if (!data) return <div className="grid grid-cols-2 gap-4 md:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-72" />)}</div>;
  const list = data.dishes.length ? data.dishes : (data.noMatch?.alternatives ?? []);
  const inCart = new Map(cart?.items.map((i) => [i.dishId, i.quantity]));
  return (
    <div aria-busy={loading}>
      <p className="mb-4 text-soft" role="status">{data.dishes.length ? `${plural(data.total, 'dish', 'dishes')} that suit your diet, allergies and budget` : `${data.noMatch?.reasons.join(' ') ?? 'Nothing matched.'}${list.length ? ' These are safe for you:' : ''}`}</p>
      {data.warnings.map((w) => <p key={w} className="mb-4 rounded-xl bg-peach p-3">{w}</p>)}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{list.map((d) => <DishCard key={d.id} dish={d} onAdd={(x) => void add(x)} onChange={change} quantity={inCart.get(d.id)} busy={busy === d.id} />)}</div>
      {data.dishes.length < data.total && <div className="mt-8 text-center"><Button tone="outline" busy={loading} onClick={onMore}>Show more dishes</Button></div>}
      {dialog}
    </div>
  );
}
function RestaurantResults({ query, onMore, onReset }: { query: URLSearchParams; onMore: () => void; onReset: () => void }) {
  const { data, error, loading, reload } = useLoad<{ restaurants: RestaurantView[]; total: number }>(`/api/restaurants?${query}`);
  if (error) return <Failed error={error} onRetry={reload} />;
  if (!data) return <div className="grid gap-6 sm:grid-cols-2 md:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-64" />)}</div>;
  if (!data.restaurants.length) return <Empty title="No restaurant fits that" action={<Button tone="outline" onClick={onReset}>Clear filters</Button>}>Try another cuisine or a shorter search.</Empty>;
  return (
    <div aria-busy={loading}>
      <p className="mb-4 text-soft" role="status">{plural(data.total, 'restaurant')}</p>
      <ul className="grid gap-x-5 gap-y-8 sm:grid-cols-2 md:grid-cols-3">{data.restaurants.map((r) => <li key={r.id}><Link to={`/restaurants/${r.id}`} className="block rounded-2xl"><RestaurantTile restaurant={r} /></Link></li>)}</ul>
      {data.restaurants.length < data.total && <div className="mt-10 text-center"><Button tone="outline" busy={loading} onClick={onMore}>Show more restaurants</Button></div>}
    </div>
  );
}

export function DiscoverPage() {
  const { me } = useStore();
  const surprise = useSurprise();
  const [params, setParams] = useSearchParams();
  const [limit, setLimit] = useState(PAGE);
  const get = (k: string) => params.get(k) ?? '';
  const [text, setText] = useState(get('q'));
  const view = get('view') === 'dishes' ? 'dishes' : 'restaurants';
  const patch = (p: Record<string, string>) => { setLimit(PAGE); setParams((old) => { const next = new URLSearchParams(old); for (const [k, v] of Object.entries(p)) if (v) next.set(k, v); else next.delete(k); return next; }, { replace: true }); };
  useEffect(() => { if (text === get('q')) return; const t = setTimeout(() => patch({ q: text }), 300); return () => clearTimeout(t); });

  const query = new URLSearchParams({ limit: String(limit) });
  for (const k of ['q', 'cuisine', 'min_rating']) if (get(k)) query.set(k, get(k));
  const sort = get('sort') || (view === 'dishes' ? 'relevance' : 'rating');
  query.set('sort', sort);
  if (view === 'restaurants' && get('open')) query.set('open_only', 'true');
  const sorts = view === 'dishes' ? [['relevance', 'Best match'], ['price', 'Lowest price'], ['rating', 'Top rated'], ['eta', 'Fastest']] : [['rating', 'Top rated'], ['distance', 'Nearest'], ['price', 'Lowest price']];
  const reset = () => { setText(''); setLimit(PAGE); setParams(view === 'dishes' ? { view } : {}, { replace: true }); };
  const browsing = !get('q') && !get('cuisine') && !get('min_rating') && !get('open') && !get('view');
  return (
    <Page className="max-w-6xl">
      <PageHeader title={`Eating in ${me?.city}`} action={<Button onClick={surprise.roll}>Surprise me</Button>} />
      <div className="relative"><Search className="absolute top-1/2 left-5 size-5 -translate-y-1/2 text-soft" aria-hidden /><label htmlFor="search" className="sr-only">Search restaurants and dishes</label><input id="search" type="search" className="field min-h-14 rounded-full pl-13 text-lg" placeholder="Biryani, dosa, a restaurant name" value={text} onChange={(e) => setText(e.target.value)} /></div>
      <div className="-mx-4 mt-7 flex gap-4 overflow-x-auto px-4 pt-1 pb-2 scrollbar-none sm:-mx-8 sm:px-8 lg:mx-0 lg:justify-between lg:px-1" role="group" aria-label="Cuisine">
        {CUISINES.map((c) => { const on = get('cuisine') === c; return (
          <button key={c} type="button" aria-pressed={on} onClick={() => patch({ cuisine: on ? '' : c })} className="group grid w-22 shrink-0 justify-items-center gap-2 rounded-2xl text-center text-sm font-medium lg:w-24">
            <span className={cn('katori block size-20 rounded-full p-1 transition lg:size-22', on && 'ring-3 ring-saffron')}><DishPhoto name={`${c} food`} src={photoForCuisine(c)} sizes="88px" className="size-full rounded-full transition duration-500 group-hover:rotate-6" /></span><span className={cn(on && 'font-bold text-ember')}>{c}</span>
          </button>); })}
      </div>
      {browsing && <Rows />}
      <h2 className="mt-12 mb-4 text-4xl">{browsing ? 'All kitchens' : 'Results'}</h2>
      <div className="mb-7 flex flex-wrap items-center gap-2">
        <div className="mr-auto"><Segmented label="Show" value={view} onChange={(v) => patch({ view: v === 'dishes' ? v : '', sort: '' })} options={[['restaurants', 'Restaurants'], ['dishes', 'Dishes']]} /></div>
        {view === 'restaurants' && <Chip active={get('open') === '1'} onClick={() => patch({ open: get('open') ? '' : '1' })}>Open now</Chip>}
        <Chip active={get('min_rating') === '4'} onClick={() => patch({ min_rating: get('min_rating') ? '' : '4' })}>Rated 4 and up</Chip>
        <label htmlFor="sort" className="sr-only">Sort by</label><select id="sort" value={sort} onChange={(e) => patch({ sort: e.target.value })} className="min-h-10 rounded-full border border-line bg-paper px-3 text-sm font-medium">{sorts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      {view === 'dishes' ? <DishResults query={query} onMore={() => setLimit(Math.min(100, limit + PAGE))} /> : <RestaurantResults query={query} onMore={() => setLimit(limit + PAGE)} onReset={reset} />}
      {surprise.node}
    </Page>
  );
}

/** Rows picked by plain rules on the server (time of day, speed, price, rating, past orders). No model is called. */
function Rows() {
  const { data, error, reload } = useLoad<{ key: string; title: string; note: string; dishes: DishView[] }[]>('/api/discover');
  const { cart } = useStore();
  const { add, change, busy, dialog } = useMyCart();
  const inCart = new Map(cart?.items.map((i) => [i.dishId, i.quantity]));
  if (error) return <div className="mt-8"><Failed error={error} onRetry={reload} /></div>;
  if (!data) return <div className="mt-10 grid grid-cols-2 gap-4 md:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-72 rounded-3xl" />)}</div>;
  return (
    <>
      {data.map((r) => (
        <section key={r.key} className="mt-10" aria-label={r.title}>
          <h2 className="text-3xl leading-none">{r.title}</h2><p className="mt-1 mb-3 text-soft">{r.note}</p>
          <ul tabIndex={0} aria-label={`${r.title}, scrolls sideways`} className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pt-1 pb-6 scrollbar-none sm:-mx-8 sm:scroll-px-8 sm:px-8">{r.dishes.map((d) => <li key={d.id} className="flex w-56 shrink-0 snap-start"><DishCard dish={d} className="w-full" onAdd={(x) => void add(x)} onChange={(id, q) => void change(id, q)} quantity={inCart.get(d.id)} busy={busy === d.id} /></li>)}</ul>
        </section>
      ))}
      {dialog}
    </>
  );
}

export function RestaurantPage() {
  const { id } = useParams();
  const { cart } = useStore();
  const { data, error, reload } = useLoad<MenuData>(`/api/restaurants/${id}`);
  const { add, change, busy, dialog } = useMyCart();
  return (
    <Page className="max-w-4xl">
      <Link to="/discover" className="mb-5 inline-flex min-h-11 items-center gap-2 font-medium text-soft hover:text-ink"><ArrowLeft className="size-5" aria-hidden />All restaurants</Link>
      {error ? <Failed error={error} onRetry={reload} /> : data ? <MenuView menu={data} cart={cart} add={(d) => void add(d)} change={change} busy={busy} /> : <><Skeleton className="mb-6 h-44" /><SkeletonRows rows={5} className="h-32" /></>}
      {dialog}
    </Page>
  );
}

export const CartPage = () => <Page><PageHeader title="Your cart" /><MyCart wide /></Page>;
