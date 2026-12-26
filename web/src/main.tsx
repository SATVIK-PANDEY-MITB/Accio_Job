import '@fontsource-variable/anek-latin/standard.css';
import '@fontsource-variable/anek-devanagari/wght.css';
import '@fontsource-variable/hanken-grotesk/wght.css';
import './styles.css';
import { lazy, StrictMode, Suspense, useEffect, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Outlet, Route, Routes, useLocation } from 'react-router';
import { Mark } from './components/Logo.tsx';
import { Toasts } from './components/ui.tsx';
import { StoreProvider, useStore } from './lib/store.tsx';
import { LandingPage } from './pages/Landing.tsx';

/** Every screen after the landing page is its own chunk, so a first visit downloads only what it shows. */
const screen = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const account = async () => { const m = await import('./pages/Account.tsx'); return { ...m, LoginPage: () => <m.AuthPage mode="login" />, SignupPage: () => <m.AuthPage mode="signup" /> }; };
const LoginPage = screen(account, 'LoginPage');
const SignupPage = screen(account, 'SignupPage');
const WelcomePage = screen(account, 'WelcomePage');
const ProfilePage = screen(account, 'ProfilePage');
const Shell = screen(() => import('./components/Shell.tsx'), 'Shell');
const connect = () => import('./pages/Connect.tsx');
const ConnectPage = screen(connect, 'ConnectPage');
const CreditsPage = screen(connect, 'CreditsPage');
const PrivacyPage = screen(connect, 'PrivacyPage');
const NotFoundPage = screen(connect, 'NotFoundPage');
const food = () => import('./pages/Food.tsx');
const DiscoverPage = screen(food, 'DiscoverPage');
const RestaurantPage = screen(food, 'RestaurantPage');
const CartPage = screen(food, 'CartPage');
const GeniePage = screen(() => import('./pages/Genie.tsx'), 'GeniePage');
const ThaliPage = screen(() => import('./pages/Thali.tsx'), 'ThaliPage');
const WhatIfPage = screen(() => import('./pages/WhatIf.tsx'), 'WhatIfPage');
const SavedPage = screen(() => import('./pages/Saved.tsx'), 'SavedPage');
const groups = () => import('./pages/Groups.tsx');
const GroupsPage = screen(groups, 'GroupsPage');
const GroupPage = screen(groups, 'GroupPage');
const JoinPage = screen(groups, 'JoinPage');
const orders = () => import('./pages/Orders.tsx');
const OrdersPage = screen(orders, 'OrdersPage');
const OrderPage = screen(orders, 'OrderPage');

const TITLES: [RegExp, string][] = [[/^\/genie/, 'Genie'], [/^\/discover/, 'Discover'], [/^\/restaurants/, 'Menu'], [/^\/cart/, 'Cart'], [/^\/thali/, 'Living Thali'], [/^\/what-if/, 'What-if Explorer'], [/^\/saved/, 'Saved plates'], [/^\/orders\/./, 'Track order'], [/^\/orders/, 'Orders'], [/^\/groups|^\/join/, 'Order together'], [/^\/profile/, 'Profile'], [/^\/connect/, 'Connect via MCP'], [/^\/login/, 'Log in'], [/^\/signup/, 'Sign up'], [/^\/welcome/, 'Your preferences'], [/^\/credits/, 'Photo credits'], [/^\/privacy/, 'Your data']];
/** New screen: set the title and start at the top. */
function RouteEffects() {
  const { pathname } = useLocation();
  // The chat manages its own scrolling, including the moment a new conversation gets its address.
  const place = pathname.startsWith('/genie') ? '/genie' : pathname;
  useEffect(() => { const t = TITLES.find(([re]) => re.test(place))?.[1]; document.title = t ? `${t} | Twiggy Genie` : 'Twiggy Genie'; window.scrollTo(0, 0); document.getElementById('main')?.scrollTo(0, 0); }, [place]);
  return null;
}
/** Group members need no account, so this screen has the app frame only for signed-in users. */
function MaybeShell() { const { me } = useStore(); if (me === undefined) return null; return me?.onboarded ? <Shell /> : <Outlet />; }

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <StoreProvider>
        <RouteEffects />
        <Suspense fallback={<div className="grid h-full place-items-center" role="status" aria-label="Loading"><Mark className="size-16 animate-shimmer" /></div>}><Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/welcome" element={<WelcomePage />} />
          <Route path="/join/:invite" element={<JoinPage />} />
          <Route path="/credits" element={<CreditsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route element={<MaybeShell />}><Route path="/groups/:id" element={<GroupPage />} /></Route>
          <Route element={<Shell />}>
            <Route path="/genie" element={<GeniePage />} />
            <Route path="/genie/:id" element={<GeniePage />} />
            <Route path="/discover" element={<DiscoverPage />} />
            <Route path="/restaurants/:id" element={<RestaurantPage />} />
            <Route path="/cart" element={<CartPage />} />
            <Route path="/thali" element={<ThaliPage />} />
            <Route path="/what-if" element={<WhatIfPage />} />
            <Route path="/saved" element={<SavedPage />} />
            <Route path="/orders" element={<OrdersPage />} />
            <Route path="/orders/:id" element={<OrderPage />} />
            <Route path="/groups" element={<GroupsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/connect" element={<ConnectPage />} />
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Routes></Suspense>
        <Toasts />
      </StoreProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Installable app: the worker keeps the app shell for offline use and never touches /api.
if (import.meta.env.PROD && 'serviceWorker' in navigator) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
