import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ROUTES } from '../constants/routes';
import { Mail, Lock, User, CheckCircle2, AlertCircle } from 'lucide-react';
import { Button, Input, Logo } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { SPRING_GENTLE } from '../components/animations';

export const RegisterPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialRoleParam = (searchParams.get('role') || '').toUpperCase();
  const defaultRole: 'CANDIDATE' | 'HR' | 'ADMIN' =
    initialRoleParam === 'HR' || initialRoleParam === 'ADMIN' ? initialRoleParam : 'CANDIDATE';

  const [role, setRole] = useState<'CANDIDATE' | 'HR' | 'ADMIN'>(defaultRole);

  useEffect(() => {
    const param = (searchParams.get('role') || '').toUpperCase();
    if (param === 'CANDIDATE' || param === 'HR' || param === 'ADMIN') {
      setRole(param);
    }
  }, [searchParams]);

  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const { signUp } = useAuth();
  const navigate = useNavigate();

  const resolveDestination = (resolvedRole?: string): string => {
    const r = (resolvedRole || role).toUpperCase();
    if (r === 'ADMIN' || r === 'SUPER_ADMIN') return ROUTES.ADMIN;
    if (r === 'HR' || r === 'RECRUITER') return ROUTES.HR_PIPELINE;
    return ROUTES.CANDIDATE;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    if (formData.password !== formData.confirmPassword) {
      setErrorMessage('Passwords do not match.');
      return;
    }

    if (formData.password.length < 6) {
      setErrorMessage('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      const createdUser = await signUp(formData.email.trim(), formData.password, formData.name.trim(), role);
      const actualRole = (createdUser?.role || role).toUpperCase();
      setSuccessMessage(`Account created successfully for ${formData.email.trim()} as ${actualRole}!`);
      navigate(resolveDestination(actualRole), { replace: true });
    } catch (err: any) {
      setErrorMessage(err.message || 'Registration failed. Please try again.');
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
        className="max-w-md w-full space-y-6 bg-white p-8 rounded-3xl border border-slate-200/90 shadow-sm hover:shadow-md transition-shadow"
      >
        <div className="text-center space-y-3">
          <div className="flex justify-center mb-1">
            <Logo variant="full" size="lg" />
          </div>
          <h2 className="text-2xl font-bold text-slate-900">Create an Account</h2>
          <p className="text-sm text-slate-500">Join Smart Employee to manage hiring or apply to jobs</p>
        </div>

        {/* Role Selector Tabs (shown only when public admin/HR registration is explicitly enabled) */}
        {import.meta.env.VITE_ALLOW_PUBLIC_ADMIN_REGISTRATION === 'true' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase mb-2">
              Select Your Role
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
        ) : (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            Public registration creates a <strong className="text-slate-800">Candidate</strong> account. HR &amp; Admin accounts are provisioned via workspace invitation.
          </div>
        )}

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

        <form className="space-y-4" onSubmit={handleSubmit}>
          <Input
            label="Full Name"
            required
            value={formData.name}
            onChange={(e) => setFormData({ ...formData, name: e.target.value })}
            placeholder="Jane Doe"
            leftIcon={<User className="w-4 h-4" />}
          />

          <Input
            label="Email Address"
            type="email"
            required
            value={formData.email}
            onChange={(e) => setFormData({ ...formData, email: e.target.value })}
            placeholder="jane@company.com"
            leftIcon={<Mail className="w-4 h-4" />}
          />

          <Input
            label="Password"
            type="password"
            required
            value={formData.password}
            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
            placeholder="Minimum 6 characters"
            leftIcon={<Lock className="w-4 h-4" />}
          />

          <Input
            label="Confirm Password"
            type="password"
            required
            value={formData.confirmPassword}
            onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
            placeholder="Re-enter your password"
            leftIcon={<Lock className="w-4 h-4" />}
          />

          <Button type="submit" variant="primary" className="w-full" isLoading={loading}>
            Create {role.charAt(0) + role.slice(1).toLowerCase()} Account
          </Button>
        </form>

        <p className="text-center text-xs text-slate-500">
          Already have an account?{' '}
          <Link to={ROUTES.LOGIN} className="text-brand-600 font-semibold hover:underline">
            Sign In
          </Link>
        </p>
      </motion.div>
    </div>
  );
};
