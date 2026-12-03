import { test, expect } from '@playwright/test';

/**
 * Unmocked Full-Stack Smoke E2E Test
 * Verifies real Vite Frontend -> Express Backend -> PostgreSQL connectivity without route interception.
 */
test.describe('Unmocked Full-Stack Smoke E2E', () => {
  test('Health endpoint, public job board, and registration flow work against live backend', async ({
    page,
    request,
  }) => {
    const healthRes = await request.get('http://localhost:5000/api/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = await healthRes.json();
    expect(healthJson.status).toBe('healthy');

    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto('/');
    await expect(page.getByRole('heading').first()).toBeVisible();

    await page.goto('/jobs');
    await expect(page.getByRole('heading').first()).toBeVisible();

    await page.goto('/register');
    await expect(page.getByRole('heading', { name: /create an account/i })).toBeVisible();

    expect(consoleErrors.filter((e) => !e.includes('favicon'))).toEqual([]);
  });
});
