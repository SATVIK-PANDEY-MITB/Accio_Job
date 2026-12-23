/**
 * Measures Core Web Vitals and download size in a real Chrome, on a slowed-down phone profile.
 * Usage: start the production build, then `node scripts/web-vitals.mjs http://localhost:8787`.
 * Each page is opened cold five times and the median is reported. Lab numbers: real users will differ.
 */
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:8787';
const RUNS = Number(process.env.RUNS ?? 5);
// The same throttling Lighthouse uses for "slow 4G" phones.
const PROFILES = {
  phone: { viewport: { width: 412, height: 823 }, cpu: 4, net: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 } },
  desktop: { viewport: { width: 1440, height: 900 }, cpu: 1, net: { offline: false, latency: 40, downloadThroughput: (10 * 1024 * 1024) / 8, uploadThroughput: (10 * 1024 * 1024) / 8 } },
};
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'chrome' });
const rows = [];
for (const [profile, p] of Object.entries(PROFILES)) for (const path of ['/', '/genie', '/thali']) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const context = await browser.newContext({ baseURL: base, viewport: p.viewport, serviceWorkers: 'block' });
    const page = await context.newPage();
    if (path !== '/') {
      await page.request.post('/api/auth/signup', { data: { name: 'Speed Test', email: `speed-${crypto.randomUUID()}@example.com`, password: 'speed-password-1' } });
      await page.request.patch('/api/profile', { data: { diet: 'veg', allergens: [], city: 'Bengaluru', budget: null } });
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', p.net);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.cpu });
    let bytes = 0; cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
    await page.addInitScript(() => {
      window.__v = { lcp: 0, cls: 0, tbt: 0, el: '' };
      new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__v.lcp = e.startTime; window.__v.el = `${e.element?.tagName ?? ''} ${(e.url || e.element?.textContent || '').slice(-40)}`; } }).observe({ type: 'largest-contentful-paint', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__v.cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__v.tbt += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true });
    });
    await page.goto(path); await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {}); await page.waitForTimeout(500);
    const v = await page.evaluate(() => ({ ...window.__v, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0, ttfb: performance.getEntriesByType('navigation')[0].responseStart }));
    runs.push({ ...v, kb: bytes / 1024 });
    await context.close();
  }
  const m = (k) => median(runs.map((r) => r[k]));
  rows.push({ profile, path, ttfbMs: Math.round(m('ttfb')), fcpMs: Math.round(m('fcp')), lcpMs: Math.round(m('lcp')), cls: Number(m('cls').toFixed(3)), blockingMs: Math.round(m('tbt')), downloadKb: Math.round(m('kb')), lcpElement: runs[0].el });
}
await browser.close();
console.table(rows);
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify({ measuredAt: new Date().toISOString(), runs: RUNS, profiles: PROFILES, rows }, null, 2));
