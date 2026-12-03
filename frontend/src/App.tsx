import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ROUTES } from './constants/routes';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { NetworkStatusBanner } from './components/common/NetworkStatusBanner';
import { AppLayout } from './components/layout/AppLayout';
import { ProtectedRoute } from './components/auth/ProtectedRoute';

// Page Views
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { AcceptInvitePage } from './pages/AcceptInvitePage';
import { JobsPage } from './pages/JobsPage';
import { JobDetailPage } from './pages/JobDetailPage';
import { CandidateDashboardPage } from './pages/CandidateDashboardPage';
import { CandidateInterviewsPage } from './pages/CandidateInterviewsPage';
import { CandidateOffersPage } from './pages/CandidateOffersPage';
import { HrJobsPage } from './pages/hr/HrJobsPage';
import { HrPipelinePage } from './pages/hr/HrPipelinePage';
import { HrInterviewsPage } from './pages/hr/HrInterviewsPage';
import { HrOffersPage } from './pages/hr/HrOffersPage';
import { HrAnalyticsPage } from './pages/hr/HrAnalyticsPage';
import { AdminPage } from './pages/AdminPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ForbiddenPage } from './pages/ForbiddenPage';

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <NetworkStatusBanner />
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route element={<AppLayout />}>
                {/* Public Routes */}
                <Route path={ROUTES.HOME} element={<HomePage />} />
                <Route path={ROUTES.LOGIN} element={<LoginPage />} />
                <Route path={ROUTES.REGISTER} element={<RegisterPage />} />
                <Route path={ROUTES.ACCEPT_INVITE} element={<AcceptInvitePage />} />
                <Route path={ROUTES.JOBS} element={<JobsPage />} />
                <Route path={ROUTES.JOB_DETAIL} element={<JobDetailPage />} />
                <Route path={ROUTES.FORBIDDEN} element={<ForbiddenPage />} />

                {/* Candidate Portal (Candidate-only) */}
                <Route element={<ProtectedRoute allowedRoles={['CANDIDATE']} />}>
                  <Route path={ROUTES.CANDIDATE} element={<CandidateDashboardPage />} />
                  <Route path={ROUTES.CANDIDATE_INTERVIEWS} element={<CandidateInterviewsPage />} />
                  <Route path={ROUTES.CANDIDATE_OFFERS} element={<CandidateOffersPage />} />
                </Route>

                {/* HR Workspace Routes (HR, RECRUITER and ADMIN) */}
                <Route element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN', 'HR', 'RECRUITER']} />}>
                  <Route path={ROUTES.HR_JOBS} element={<HrJobsPage />} />
                  <Route path={ROUTES.HR_PIPELINE} element={<HrPipelinePage />} />
                  <Route path={ROUTES.HR_INTERVIEWS} element={<HrInterviewsPage />} />
                  <Route path={ROUTES.HR_OFFERS} element={<HrOffersPage />} />
                  <Route path={ROUTES.HR_ANALYTICS} element={<HrAnalyticsPage />} />
                  <Route path={ROUTES.HR_ACTIVITY} element={<AdminPage />} />
                </Route>

                {/* Admin Security Routes (ADMIN only) */}
                <Route element={<ProtectedRoute allowedRoles={['ADMIN', 'SUPER_ADMIN']} />}>
                  <Route path={ROUTES.ADMIN} element={<AdminPage />} />
                </Route>

                {/* Fallback 404 Route */}
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
};

export default App;
