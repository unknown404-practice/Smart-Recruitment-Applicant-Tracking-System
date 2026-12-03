import React, { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ROUTES } from '../constants/routes';
import { Mail, Lock, ShieldCheck, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button, Input, Modal, Badge, Logo } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { SPRING_GENTLE } from '../components/animations';

export const LoginPage: React.FC = () => {
  const [role, setRole] = useState<'CANDIDATE' | 'HR' | 'ADMIN'>('CANDIDATE');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Forgot password modal state
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetStatus, setResetStatus] = useState<string | null>(null);

  const { signIn, resetPassword } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const requestedFrom = (location.state as any)?.from?.pathname as string | undefined;

  const resolvePostLoginRoute = (userRole?: string): string => {
    const normalized = (userRole || role).toUpperCase();
    if (requestedFrom && requestedFrom !== ROUTES.LOGIN && requestedFrom !== ROUTES.REGISTER) {
      if (requestedFrom.startsWith('/admin') && normalized !== 'ADMIN' && normalized !== 'SUPER_ADMIN') {
        return ROUTES.HOME;
      }
      if (requestedFrom.startsWith('/hr') && !['HR', 'RECRUITER', 'ADMIN', 'SUPER_ADMIN'].includes(normalized)) {
        return ROUTES.HOME;
      }
      return requestedFrom;
    }
    if (normalized === 'ADMIN' || normalized === 'SUPER_ADMIN') return ROUTES.ADMIN;
    if (normalized === 'HR' || normalized === 'RECRUITER') return ROUTES.HR_PIPELINE;
    return ROUTES.CANDIDATE;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setLoading(true);

    try {
      const syncedUser = await signIn(email.trim(), password, role);
      const actualRole = (syncedUser?.role || role).toUpperCase();
      setSuccessMessage(`Signed in successfully as ${email.trim()} (${actualRole})`);
      navigate(resolvePostLoginRoute(actualRole), { replace: true });
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to sign in. Please verify your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmail) {
      setResetStatus('Please enter your account email.');
      return;
    }
    setResetLoading(true);
    setResetStatus(null);
    try {
      await resetPassword(resetEmail);
      setResetStatus(`Password reset email dispatched to: ${resetEmail}`);
    } catch (err: any) {
      setResetStatus(`Reset failed: ${err.message}`);
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-12rem)] flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_GENTLE}
        className="max-w-md w-full space-y-6 bg-white p-8 rounded-3xl border border-slate-200/90 shadow-sm hover:shadow-md transition-shadow"
      >
        <div className="text-center space-y-3">
          <div className="flex justify-center mb-1">
            <Logo variant="full" size="lg" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Sign in to Smart Employee</h2>
          <p className="text-sm text-slate-500">
            Access your applications, applicant pipeline, and hiring portal
          </p>
        </div>

        {/* JWT authentication security banner */}
        <div className="p-3 rounded-xl bg-brand-50/70 border border-brand-100 flex items-center justify-between text-xs text-brand-800">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-brand-600 shrink-0" />
            <span>Secured by HS256 JWT Authentication</span>
          </div>
          <Badge variant="primary" size="sm">
            JWT + scrypt
          </Badge>
        </div>

        {/* Error Banner */}
        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Success Banner */}
        {successMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Persona / Role Selector for Google Sign-In & Onboarding */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 uppercase mb-2">
            Continue as
          </label>
          <div className="grid grid-cols-3 gap-2 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'CANDIDATE', label: 'Candidate' },
                { id: 'HR', label: 'HR / Recruiter' },
                { id: 'ADMIN', label: 'Admin' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRole(item.id)}
                className={`py-2 text-xs font-medium rounded-md transition ${
                  role === item.id
                    ? 'bg-white text-brand-700 shadow-sm font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Quick Demo 1-Click Access */}
          <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-1.5">
            <span className="text-2xs font-semibold text-slate-400 uppercase tracking-wider">Demo Quick:</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={async () => {
                  setRole('CANDIDATE');
                  setEmail('candidate@ats.local');
                  setPassword('CandidatePassword123!');
                  try {
                    setLoading(true);
                    const syncedUser = await signIn('candidate@ats.local', 'CandidatePassword123!', 'CANDIDATE');
                    navigate(resolvePostLoginRoute(syncedUser?.role || 'CANDIDATE'), { replace: true });
                  } catch (err: any) {
                    setErrorMessage(err.message || 'Candidate sign in failed');
                  } finally {
                    setLoading(false);
                  }
                }}
                className="px-2 py-0.5 rounded text-2xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 transition"
              >
                Candidate
              </button>
              <button
                type="button"
                onClick={async () => {
                  setRole('HR');
                  setEmail('hr@ats.local');
                  setPassword('HrPassword123!');
                  try {
                    setLoading(true);
                    const syncedUser = await signIn('hr@ats.local', 'HrPassword123!', 'HR');
                    navigate(resolvePostLoginRoute(syncedUser?.role || 'HR'), { replace: true });
                  } catch (err: any) {
                    setErrorMessage(err.message || 'HR sign in failed');
                  } finally {
                    setLoading(false);
                  }
                }}
                className="px-2 py-0.5 rounded text-2xs font-medium bg-blue-50 hover:bg-blue-100 text-blue-700 transition"
              >
                HR Lead
              </button>
              <button
                type="button"
                onClick={async () => {
                  setRole('ADMIN');
                  setEmail('admin@ats.local');
                  setPassword('AdminPassword123!');
                  try {
                    setLoading(true);
                    const syncedUser = await signIn('admin@ats.local', 'AdminPassword123!', 'ADMIN');
                    navigate(resolvePostLoginRoute(syncedUser?.role || 'ADMIN'), { replace: true });
                  } catch (err: any) {
                    setErrorMessage(err.message || 'Admin sign in failed');
                  } finally {
                    setLoading(false);
                  }
                }}
                className="px-2 py-0.5 rounded text-2xs font-medium bg-purple-50 hover:bg-purple-100 text-purple-700 transition"
              >
                Super Admin
              </button>
            </div>
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <Input
            label="Email Address"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@company.com"
            leftIcon={<Mail className="w-4 h-4" />}
          />

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-sm font-medium text-slate-700">Password</label>
              <button
                type="button"
                onClick={() => setResetModalOpen(true)}
                className="text-xs text-brand-600 hover:underline"
              >
                Forgot password?
              </button>
            </div>
            <Input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              leftIcon={<Lock className="w-4 h-4" />}
            />
          </div>

          <Button type="submit" variant="primary" className="w-full" isLoading={loading}>
            Sign In
          </Button>
        </form>

        <p className="text-center text-xs text-slate-500">
          Don't have an account?{' '}
          <Link to={`${ROUTES.REGISTER}?role=${role}`} className="text-brand-600 font-semibold hover:underline">
            Register with any email
          </Link>
        </p>
      </motion.div>

      {/* Forgot Password Modal */}
      <Modal
        isOpen={resetModalOpen}
        onClose={() => {
          setResetModalOpen(false);
          setResetStatus(null);
        }}
        title="Reset Password"
        subtitle="We'll send you an email instructions to reset your account password"
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setResetModalOpen(false)}>
              Close
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={resetLoading}
              onClick={handlePasswordReset}
            >
              Send Reset Link
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Account Email"
            type="email"
            required
            value={resetEmail}
            onChange={(e) => setResetEmail(e.target.value)}
            placeholder="name@company.com"
            leftIcon={<Mail className="w-4 h-4" />}
          />

          {resetStatus && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{resetStatus}</span>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
};
