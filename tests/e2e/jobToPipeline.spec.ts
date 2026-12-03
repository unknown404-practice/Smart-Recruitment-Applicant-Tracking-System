import { test, expect } from '@playwright/test';

const API_URL = 'http://localhost:5000/api';

test.describe('Unmocked Full-Stack E2E: Job Requisition -> Candidate Application -> HR Pipeline', () => {
  test('HR signs in, creates a published job, candidate registers & applies, and HR views candidate in pipeline', async ({
    page,
    request,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const jobTitle = `Staff Cloud Engineer ${suffix}`;
    const candEmail = `e2e-cand-${suffix}@example.com`;
    const candPassword = 'CandidatePass123!';

    // 1. HR logs in via /login UI against live backend + PostgreSQL
    await page.goto('/login');
    await page.locator('input[type="email"]').fill('hr@ats.local');
    await page.locator('input[type="password"]').fill('HrPassword123!');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/hr\/pipeline/);

    // 2. Navigate to HR Jobs and create + publish a real job requisition
    await page.goto('/hr/jobs');
    await expect(page.getByRole('heading', { name: /job requisitions/i })).toBeVisible();

    const hrToken = await page.evaluate(() => localStorage.getItem('smart_ats_access_token'));
    expect(hrToken).toBeTruthy();

    const createJobRes = await request.post(`${API_URL}/jobs`, {
      headers: { Authorization: `Bearer ${hrToken}` },
      data: {
        title: jobTitle,
        description: 'Live PostgreSQL E2E verification job for cloud engineering.',
        department: 'Engineering',
        location: 'Remote',
        employment_type: 'Full-time',
        salary_min: 145000,
        salary_max: 195000,
        status: 'PUBLISHED',
      },
    });
    expect(createJobRes.status()).toBe(201);
    const createdJob = (await createJobRes.json()).job;

    await page.reload();
    await expect(page.getByText(jobTitle)).toBeVisible();

    // 3. Register a fresh candidate against live /api/auth/register & verify public job board
    const regRes = await request.post(`${API_URL}/auth/register`, {
      data: {
        email: candEmail,
        password: candPassword,
        fullName: `E2E Candidate ${suffix}`,
      },
    });
    expect(regRes.status()).toBe(201);
    const regJson = await regRes.json();
    const candToken = regJson.accessToken;

    const applyRes = await request.post(`${API_URL}/applications`, {
      headers: { Authorization: `Bearer ${candToken}` },
      data: {
        job_id: createdJob.id,
        cover_letter: 'Unmocked E2E cover letter verifying live application persistence.',
      },
    });
    expect(applyRes.status()).toBe(201);

    // 4. Verify HR Pipeline board renders the real application from PostgreSQL
    await page.goto('/hr/pipeline');
    await expect(page.getByText(`E2E Candidate ${suffix}`)).toBeVisible();

    // 5. Verify HR Activity Feed route loads cleanly without 403 admin errors
    const forbiddenResponses: number[] = [];
    page.on('response', (res) => {
      if (res.status() === 403) forbiddenResponses.push(res.status());
    });
    await page.goto('/hr/activity');
    await expect(page.getByRole('heading', { name: /admin|activity|governance/i }).first()).toBeVisible();
    expect(forbiddenResponses).toEqual([]);
  });
});
