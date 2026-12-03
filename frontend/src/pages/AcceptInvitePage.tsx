import React, { useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Lock, User, AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { Button, Input, Logo } from '../components/ui';
import { ROUTES } from '../constants/routes';
import { acceptInvite } from '../services/authService';
import { SPRING_GENTLE } from '../components/animations';

export const AcceptInvitePage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token') || '';

  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (!token.trim()) {
      setErrorMessage('Invitation token is missing or invalid. Please use the link from your invitation email.');
      return;
    }
    if (password.length < 8) {
      setErrorMessage('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const result = await acceptInvite(token.trim(), password, fullName.trim() || undefined);
      setSuccessMessage('Account activated! Redirecting to your workspace...');
      const role = (result?.user?.role || '').toUpperCase();
      const target =
        role === 'ADMIN' || role === 'SUPER_ADMIN'
          ? ROUTES.ADMIN
          : role === 'HR' || role === 'RECRUITER' || role === 'HR_MANAGER'
          ? ROUTES.HR_PIPELINE
          : ROUTES.CANDIDATE;
      setTimeout(() => {
        navigate(target, { replace: true });
        window.location.reload();
      }, 600);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to accept invitation. The token may have expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-12rem)] flex items-center justify-center px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING_GENTLE}
        className="max-w-md w-full space-y-6 bg-white p-8 rounded-3xl border border-slate-200/90 shadow-sm"
      >
        <div className="text-center space-y-3">
          <div className="flex justify-center mb-1">
            <Logo variant="full" size="lg" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-50 text-brand-700 text-xs font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            Workspace Invitation
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Activate Your Account</h2>
          <p className="text-sm text-slate-500">
            Set your password to complete onboarding to your organization workspace.
          </p>
        </div>

        {!token && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>No invitation token was found in the URL. Check your email link and try again.</span>
          </div>
        )}

        {errorMessage && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        {successMessage && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{successMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Full Name (Optional)"
            type="text"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Alex Morgan"
            leftIcon={<User className="w-4 h-4" />}
          />

          <Input
            label="New Password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 8 characters"
            leftIcon={<Lock className="w-4 h-4" />}
          />

          <Input
            label="Confirm Password"
            type="password"
            required
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Re-enter your password"
            leftIcon={<Lock className="w-4 h-4" />}
          />

          <Button type="submit" variant="primary" className="w-full" isLoading={loading} disabled={!token}>
            Activate Account &amp; Sign In
          </Button>
        </form>

        <p className="text-center text-xs text-slate-500">
          Already activated?{' '}
          <Link to={ROUTES.LOGIN} className="text-brand-600 font-semibold hover:underline">
            Sign in here
          </Link>
        </p>
      </motion.div>
    </div>
  );
};
