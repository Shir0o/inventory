// The features the inventory cannot ship without: only invited people get in,
// and handing literature out at an event lowers the stock count by that much.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { createUser, listDocs, reset, setDoc, signInAs } from './local-firebase.js';

const { projectId, firestoreDatabaseId } = JSON.parse(
  readFileSync(new URL('../firebase-applet-config.json', import.meta.url), 'utf8'),
);
const API_KEY = 'local-check';
const HELPER = { email: 'alex.sample@example.com', password: randomUUID(), displayName: 'Alex Sample' };
const STRANGER = { email: 'blair.sample@example.com', password: randomUUID(), displayName: 'Blair Sample' };
// The site shows booklets under the titles it knows.
const TITLE = 'Basic Elements of the Christian Life, vol. 1';

const seed = (path, data) => setDoc(projectId, path, data, firestoreDatabaseId);

test.beforeAll(async () => {
  await reset(projectId, firestoreDatabaseId);
  await createUser(projectId, { ...STRANGER, verified: true });
  const uid = await createUser(projectId, { ...HELPER, verified: true });
  await seed(`authorized_emails/${HELPER.email}`, { email: HELPER.email });
  await seed(`users/${uid}`, { uid, email: HELPER.email, displayName: HELPER.displayName, role: 'admin' });
  await seed('inventory/sample-booklet', {
    sku: 'BKL-001-EN',
    title: TITLE,
    category: 'Booklet',
    language: 'English',
    stockLevel: 40,
    status: 'Healthy',
  });
  // Without this the site adds its September 18 delivery to an empty inventory.
  await seed('audit_logs/september-delivery', {
    action: 'DELIVERY_RECEIVED',
    targetId: 'delivery',
    targetType: 'inventory',
    details: 'Delivery check-in: 124 units',
    timestamp: new Date(),
    metadata: { delta: 124, occurredAt: '2026-09-18' },
  });
});

test('signed out, the site offers Google sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /sign in/i }).first()).toBeVisible();
  await expect(page.getByText(TITLE)).toHaveCount(0);
});

test('someone who was not invited sees no records', async ({ page }) => {
  await signInAs(page, API_KEY, STRANGER);
  await page.goto('/');
  await expect(page.getByText('awaiting administrator authorization')).toBeVisible();
  await page.getByRole('button', { name: 'Literature', exact: true }).click();
  await expect(page.getByText(TITLE)).toHaveCount(0);
});

// Shows in the job log what the page held when a check failed.
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) console.log(await page.locator('body').innerText());
});

async function startCount(page) {
  // The stock list has to be in before a count starts.
  await page.getByRole('button', { name: 'Literature', exact: true }).click();
  await expect(page.getByText(TITLE).first()).toBeVisible();
  await page.getByRole('button', { name: 'Start a count' }).first().click();
  await page.getByPlaceholder(/Search in English or Spanish/).fill(TITLE);
}

test('literature given out at an event comes off the shelf and into the history', async ({ page }) => {
  await signInAs(page, API_KEY, HELPER);
  await page.goto('/');
  await startCount(page);

  // Take 10 of 40, bring 4 back: 6 were given out.
  await expect(page.getByText('40', { exact: true }).first()).toBeVisible();
  await page.locator('input[type=number]').first().fill('10');
  await page.getByRole('button', { name: 'Continue to count →' }).click();
  await page.locator('input[type=number]').first().fill('4');
  await page.getByRole('button', { name: 'Review →' }).click();
  await page.getByRole('button', { name: 'Post count' }).click();
  await expect(page.getByText(/Count posted/).first()).toBeVisible();

  // The shelf count is right after a reload, so it reached the database.
  await page.reload();
  await startCount(page);
  await expect(page.getByText('34', { exact: true }).first()).toBeVisible();

  // The history has it too.
  await expect.poll(async () => JSON.stringify(await listDocs(projectId, 'audit_logs', firestoreDatabaseId))).toContain('COUNT_POSTED');
});
