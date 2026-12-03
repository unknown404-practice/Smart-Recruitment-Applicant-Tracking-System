import { Router } from 'express';
import {
  authenticateJwt,
  optionalAuthenticateJwt,
  requireRole,
} from '../middleware/authMiddleware';
import {
  register,
  login,
  refresh,
  logout,
  acceptInvite,
  forgotPassword,
  resetPassword,
  getCurrentUser,
} from '../controllers/authController';
import { syncAllClaims } from '../controllers/adminController';

const router = Router();

/**
 * POST /api/auth/register
 * Creates a new user account as CANDIDATE, HR, or ADMIN and issues JWT access/refresh tokens
 */
router.post('/register', register);

/**
 * POST /api/auth/login
 * Authenticates email/password credentials and issues JWT access/refresh tokens
 */
router.post('/login', login);

/**
 * POST /api/auth/refresh
 * Refreshes an expired access token using a valid refresh JWT
 */
router.post('/refresh', refresh);

/**
 * POST /api/auth/logout
 * Revokes refresh tokens for the authenticated session
 */
router.post('/logout', optionalAuthenticateJwt, logout);

router.post('/accept-invite', acceptInvite);

/**
 * POST /api/auth/forgot-password
 * Queues a password reset notification with single-use token
 */
router.post('/forgot-password', forgotPassword);

/**
 * POST /api/auth/reset-password
 * Resets user password using a valid reset token and revokes prior sessions
 */
router.post('/reset-password', resetPassword);

/**
 * POST /api/auth/sync-claims
 * Synchronizes active user session versions (Admin)
 */
router.post('/sync-claims', authenticateJwt, syncAllClaims);

/**
 * GET /api/auth/me
 * Retrieves profile of current authenticated user
 */
router.get('/me', authenticateJwt, getCurrentUser);

/**
 * GET /api/auth/verify-role
 * Routes testing RBAC authorization
 */
router.get('/verify-role/admin', authenticateJwt, requireRole(['ADMIN']), (req, res) => {
  res.json({ success: true, message: 'Welcome Admin', user: req.user });
});

router.get('/verify-role/hr', authenticateJwt, requireRole(['ADMIN', 'HR']), (req, res) => {
  res.json({ success: true, message: 'Welcome HR/Recruiter', user: req.user });
});

export default router;
