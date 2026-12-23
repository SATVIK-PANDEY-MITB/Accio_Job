import { ask, expect, signIn, test } from './helpers.ts';

test('orders over ₹2,000 need a second yes', async ({ page }) => {
  await signIn(page);
  await page.goto('/restaurants/R001');
  await page.getByRole('button', { name: /^Add / }).first().click();
  const cart = page.getByRole('complementary', { name: 'Your cart' });
  const more = cart.getByRole('button', { name: /^One more/ });
  for (let i = 2; i <= 9; i++) { await more.click(); await expect(cart.getByRole('group', { name: /^Quantity/ })).toContainText(String(i)); }
  await cart.getByRole('button', { name: /^Review order/ }).click();
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page.getByRole('heading', { name: 'Are you sure?' })).toBeVisible();
  expect((await (await page.request.get('/api/orders')).json()).length).toBe(0);
  await page.getByRole('button', { name: /^Yes, pay ₹/ }).click();
  await expect(page).toHaveURL(/\/orders\/TG-/);
});

test('a cart changed after the preview cannot be ordered with the old approval', async ({ page }) => {
  await signIn(page);
  await page.goto('/restaurants/R001');
  await page.getByRole('button', { name: /^Add / }).first().click();
  await page.getByRole('button', { name: /^Review order/ }).click();
  await expect(page.getByRole('button', { name: 'Place order' })).toBeVisible();
  const cart = await (await page.request.get('/api/cart')).json();
  await page.request.patch(`/api/cart/items/${cart.items[0].dishId}`, { data: { quantity: 3 } });
  await expect(page.getByText('The cart changed since this preview.')).toBeVisible();
  await page.getByRole('button', { name: 'Preview again' }).click();
  await expect(page.getByRole('dialog').getByText(/^3 × /)).toBeVisible();
});

test('a second restaurant asks before replacing the cart', async ({ page }) => {
  await signIn(page);
  await page.goto('/restaurants/R001');
  await page.getByRole('button', { name: /^Add / }).first().click();
  await expect(page.getByRole('button', { name: /^Review order/ })).toBeVisible();
  const other = (await (await page.request.get('/api/restaurants?open_only=true&limit=5')).json()).restaurants.find((r: { id: string }) => r.id !== 'R001');
  await page.goto(`/restaurants/${other.id}`);
  await page.getByRole('button', { name: /^Add / }).first().click();
  await expect(page.getByRole('heading', { name: 'Start a new cart?' })).toBeVisible();
  await page.getByRole('button', { name: 'Start new cart' }).click();
  await expect(page.getByRole('complementary', { name: 'Your cart' }).getByRole('link', { name: other.name })).toBeVisible();
});

test('chat keeps the limits when the request changes, and "no" orders nothing', async ({ page }) => {
  await signIn(page, { budget: 500 });
  await page.goto('/genie');
  await ask(page, 'Kuch spicy chahiye 250 ke andar');
  await expect(page.getByRole('article').first()).toBeVisible();
  await ask(page, 'pehla wala order karo');
  await expect(page.getByRole('article', { name: 'Order preview' })).toBeVisible();
  await page.getByRole('button', { name: 'Nahi, ruko' }).click();
  await expect(page.getByText('Koi baat nahi, order nahi kiya.')).toBeVisible();
  expect((await (await page.request.get('/api/orders')).json()).length).toBe(0);
  await expect(page.getByRole('button', { name: 'Yes, place it' })).toHaveCount(0);
});
