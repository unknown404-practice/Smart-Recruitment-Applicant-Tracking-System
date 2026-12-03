import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ROUTES } from '../constants/routes';
import { Mail, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { Button, Input, Modal, Logo } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { completePasswordReset } from '../services/authService';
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

  // ?resetToken= completion modal state (FINAL-FE-01)
  const [searchParams, setSearchParams] = useSearchParams();
  const resetToken = searchParams.get('resetToken') || '';
  const [tokenResetOpen, setTokenResetOpen] = useState(false);
  const [newResetPassword, setNewResetPassword] = useState('');
  const [confirmResetPassword, setConfirmResetPassword] = useState('');
  const [tokenResetLoading, setTokenResetLoading] = useState(false);
  const [tokenResetError, setTokenResetError] = useState<string | null>(null);

  useEffect(() => {
    if (resetToken) {
      setTokenResetOpen(true);
    }
  }, [resetToken]);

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

  const handleCompleteTokenReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setTokenResetError(null);
    if (newResetPassword.length < 8) {
      setTokenResetError('Password must be at least 8 characters long.');
      return;
    }
    if (newResetPassword !== confirmResetPassword) {
      setTokenResetError('Passwords do not match.');
      return;
    }
    setTokenResetLoading(true);
    try {
      await completePasswordReset(resetToken, newResetPassword);
      setTokenResetOpen(false);
      setNewResetPassword('');
      setConfirmResetPassword('');
      searchParams.delete('resetToken');
      setSearchParams(searchParams, { replace: true });
      setSuccessMessage('Password reset successfully. Please sign in with your new password.');
    } catch (err: any) {
      setTokenResetError(err.message || 'Failed to reset password. The token may have expired.');
    } finally {
      setTokenResetLoading(false);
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

      {/* Complete Password Reset Modal (?resetToken=...) */}
      <Modal
        isOpen={tokenResetOpen}
        onClose={() => {
          setTokenResetOpen(false);
          setTokenResetError(null);
          searchParams.delete('resetToken');
          setSearchParams(searchParams, { replace: true });
        }}
        title="Set New Password"
        subtitle="Enter a strong new password to complete your password reset"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setTokenResetOpen(false);
                searchParams.delete('resetToken');
                setSearchParams(searchParams, { replace: true });
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              isLoading={tokenResetLoading}
              onClick={handleCompleteTokenReset}
            >
              Update Password
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {tokenResetError && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{tokenResetError}</span>
            </div>
          )}
          <Input
            label="New Password"
            type="password"
            required
            value={newResetPassword}
            onChange={(e) => setNewResetPassword(e.target.value)}
            placeholder="At least 8 characters"
            leftIcon={<Lock className="w-4 h-4" />}
          />
          <Input
            label="Confirm New Password"
            type="password"
            required
            value={confirmResetPassword}
            onChange={(e) => setConfirmResetPassword(e.target.value)}
            placeholder="Re-enter your new password"
            leftIcon={<Lock className="w-4 h-4" />}
          />
        </div>
      </Modal>
    </div>
  );
};
