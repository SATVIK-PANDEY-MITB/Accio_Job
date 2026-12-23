import { ask, expect, signIn, test } from './helpers.ts';

test('a new user goes from the landing page to a delivered order', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel(/craving/i).first().fill('A light meal in 40 minutes');
  await page.getByRole('button', { name: 'Ask Genie' }).click();
  await expect(page.getByRole('heading', { name: 'How do you eat?' })).toBeVisible();
  await page.getByText('No meat, fish or egg').click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Peanut' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Start ordering' }).click();

  // The craving typed on the landing page is asked straight away.
  await expect(page.locator('[data-role=user]')).toHaveText('A light meal in 40 minutes'); await expect(page.getByLabel('Message Genie')).toBeVisible();
  await expect(page.getByRole('article').first()).toBeVisible();
  await page.getByText('How Genie found this').first().click();
  await expect(page.getByText(/^Free of peanut/)).toBeVisible();
  await expect(page.getByRole('code').filter({ hasText: 'search_dishes' })).toBeVisible();

  await ask(page, 'order the first one');
  const preview = page.getByRole('article', { name: 'Order preview' });
  await expect(preview).toBeVisible();
  await expect.poll(async () => (await (await page.request.get('/api/orders')).json()).length).toBe(0);
  await preview.getByRole('button', { name: 'Yes, place it' }).click();

  // The card in the chat follows the order live, without a reload.
  const order = page.getByRole('article', { name: /^Order TG-/ });
  await expect(order).toBeVisible();
  await expect(order.locator('[aria-current=step]')).toContainText('Being prepared', { timeout: 12_000 });
  await expect(order.getByText('Enjoy your meal')).toBeVisible({ timeout: 15_000 });

  await page.reload();
  await expect(page.getByRole('article', { name: /^Order TG-/ }).getByText('Enjoy your meal')).toBeVisible();
  await ask(page, 'order my usual');
  await expect(page.getByRole('heading', { name: 'Your usual' })).toBeVisible();
});

test('an order can be cancelled while it is waiting, and tracked on its own page', async ({ page }) => {
  await signIn(page);
  await page.goto('/restaurants/R001');
  await page.getByRole('button', { name: /^Add / }).first().click();
  await page.goto('/cart');
  await page.getByRole('button', { name: /^Review order/ }).click();
  await page.getByRole('button', { name: 'Place order' }).click();
  await expect(page).toHaveURL(/\/orders\/TG-/);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page.getByRole('button', { name: 'Yes, cancel' }).click();
  await expect(page.getByRole('heading', { name: 'This order was cancelled' })).toBeVisible();
});
