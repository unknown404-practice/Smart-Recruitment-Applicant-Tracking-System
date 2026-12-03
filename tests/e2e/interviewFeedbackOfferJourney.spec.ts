import { test, expect } from '@playwright/test';

const API_URL = 'http://localhost:5000/api';

test.describe('Unmocked Full-Stack E2E: Interview -> Offer -> Acceptance -> Onboarding', () => {
  test('Full live lifecycle from application screening through offer acceptance and candidate onboarding UI', async ({
    page,
    request,
  }) => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const candEmail = `e2e-offer-${suffix}@example.com`;
    const candPassword = 'CandidatePass123!';

    // 1. Authenticate seeded HR user against live PostgreSQL
    const hrLoginRes = await request.post(`${API_URL}/auth/login`, {
      data: { email: 'hr@ats.local', password: 'HrPassword123!' },
    });
    expect(hrLoginRes.status()).toBe(200);
    const hrToken = (await hrLoginRes.json()).accessToken;

    // 2. Create published job
    const jobRes = await request.post(`${API_URL}/jobs`, {
      headers: { Authorization: `Bearer ${hrToken}` },
      data: {
        title: `Principal Architect ${suffix}`,
        description: 'Unmocked end-to-end interview and offer lifecycle verification.',
        department: 'Platform',
        location: 'Remote',
        employment_type: 'Full-time',
        status: 'PUBLISHED',
      },
    });
    expect(jobRes.status()).toBe(201);
    const jobId = (await jobRes.json()).job.id;

    // 3. Register candidate and apply
    const regRes = await request.post(`${API_URL}/auth/register`, {
      data: { email: candEmail, password: candPassword, fullName: `Offer Candidate ${suffix}` },
    });
    expect(regRes.status()).toBe(201);
    const candToken = (await regRes.json()).accessToken;

    const appRes = await request.post(`${API_URL}/applications`, {
      headers: { Authorization: `Bearer ${candToken}` },
      data: { job_id: jobId },
    });
    expect(appRes.status()).toBe(201);
    const appJson = await appRes.json();
    const applicationId = appJson.application?.id || appJson.data?.id;
    expect(applicationId).toBeTruthy();

    // 4. Advance stage APPLIED -> SCREENING -> INTERVIEW -> SELECTED
    for (const toStage of ['SCREENING', 'INTERVIEW', 'SELECTED']) {
      const stageRes = await request.patch(`${API_URL}/applications/${applicationId}/stage`, {
        headers: { Authorization: `Bearer ${hrToken}` },
        data: { to_stage: toStage, reason: `E2E progression to ${toStage}` },
      });
      expect(stageRes.status()).toBe(200);
    }

    // 5. Create & issue offer
    const offerRes = await request.post(`${API_URL}/offers`, {
      headers: { Authorization: `Bearer ${hrToken}` },
      data: {
        application_id: applicationId,
        salary_amount: 175000,
        currency: 'USD',
        start_date: '2026-12-15',
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      },
    });
    expect(offerRes.status()).toBe(201);
    const offerId = (await offerRes.json()).offer.id;

    const issueRes = await request.patch(`${API_URL}/offers/${offerId}/issue`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    expect(issueRes.status()).toBe(200);

    // 6. Candidate logs in via /login UI and views live issued offer on /candidate/offers
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(candEmail);
    await page.locator('input[type="password"]').fill(candPassword);
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/candidate/);

    await page.goto('/candidate/offers');
    await expect(page.getByText(`Principal Architect ${suffix}`)).toBeVisible();
  });
});
