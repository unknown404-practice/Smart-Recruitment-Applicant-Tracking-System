export const ROUTES = {
  HOME: '/',
  LOGIN: '/login',
  REGISTER: '/register',
  ACCEPT_INVITE: '/accept-invite',
  JOBS: '/jobs',
  JOB_DETAIL: '/jobs/:id',
  CANDIDATE: '/candidate',
  CANDIDATE_INTERVIEWS: '/candidate/interviews',
  CANDIDATE_OFFERS: '/candidate/offers',
  HR_JOBS: '/hr/jobs',
  HR_PIPELINE: '/hr/pipeline',
  HR_INTERVIEWS: '/hr/interviews',
  HR_OFFERS: '/hr/offers',
  HR_ANALYTICS: '/hr/analytics',
  HR_ACTIVITY: '/hr/activity',
  ADMIN: '/admin',
  FORBIDDEN: '/403',
} as const;

export type AppRoute = (typeof ROUTES)[keyof typeof ROUTES];
