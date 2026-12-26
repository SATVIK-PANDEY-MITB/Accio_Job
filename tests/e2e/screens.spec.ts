import AxeBuilder from '@axe-core/playwright';
import { ask, expect, noSideScroll, signIn, test } from './helpers.ts';

const check = async (page: Parameters<typeof noSideScroll>[0], name: string) => {
  await noSideScroll(page);
  // Let entrance animations finish: half-faded text would be measured as low contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map((v) => `${name}: ${v.id} ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
};

for (const [name, path] of [['login', '/login'], ['signup', '/signup'], ['credits', '/credits'], ['privacy', '/privacy'], ['missing page', '/nowhere']] as const)
  test(`public screen: ${name}`, async ({ page }) => { await page.goto(path); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await check(page, name); });

const settled = (page: Parameters<typeof noSideScroll>[0]) => page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
const oneDish = async (page: Parameters<typeof noSideScroll>[0]) => {
  const { dishes } = await (await page.request.get('/api/dishes?limit=1')).json();
  expect((await page.request.put('/api/cart', { data: { lines: [{ dishId: dishes[0].id, quantity: 2 }] } })).ok()).toBe(true);
};

// One test per screen, in both colour themes, so a failure names its screen.
for (const theme of ['light', 'dark'] as const) {
  test.describe(theme, () => {
    test.use({ colorScheme: theme });
    test('landing', async ({ page }) => { await page.goto('/'); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await check(page, 'landing'); });
    for (const path of ['/genie', '/discover', '/restaurants/R001', '/thali', '/what-if', '/saved', '/cart', '/orders', '/groups', '/profile', '/connect'])
      test(`screen ${path}`, async ({ page }) => {
        await signIn(page, { allergens: ['peanut'], budget: 600 });
        await oneDish(page);
        await page.goto(path); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await settled(page); await check(page, path);
      });
    test('chat with matches, a preview and what-if options', async ({ page }) => {
      await signIn(page, { allergens: ['peanut'], budget: 600 });
      await page.goto('/genie');
      await ask(page, 'something spicy under 300'); await expect(page.getByRole('heading', { name: 'Top matches' })).toBeVisible();
      await ask(page, 'order the first one'); await expect(page.getByRole('article', { name: 'Order preview' })).toBeVisible();
      await ask(page, 'make this meal cheaper'); await expect(page.getByRole('heading', { name: /^Your plate/ }).last()).toBeVisible(); await check(page, 'chat');
    });
    test('checkout', async ({ page }) => {
      await signIn(page, { budget: 600 }); await oneDish(page);
      await page.goto('/cart'); await page.getByRole('button', { name: /^Review order/ }).click(); await expect(page.getByRole('dialog')).toBeVisible(); await check(page, 'checkout');
    });
  });
}
