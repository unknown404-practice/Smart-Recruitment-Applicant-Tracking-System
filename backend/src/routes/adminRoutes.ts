import { Router } from 'express';
import { authenticateJwt, requireRole } from '../middleware/authMiddleware';
import {
  listAllUsers,
  updateUserRole,
  updateUserStatus,
  getCompany,
  updateCompany,
  inviteUser,
  syncAllClaims,
} from '../controllers/adminController';

const router = Router();

// Enforce JWT authentication and ADMIN role on all /api/admin routes
router.use(authenticateJwt);
router.use(requireRole(['ADMIN']));

/**
 * GET /api/admin/users
 * List all registered users with role and company information
 */
router.get('/users', listAllUsers);

/**
 * POST /api/admin/users/invite
 * Invite/provision a new user with designated role
 */
router.post('/users/invite', inviteUser);

/**
 * POST /api/admin/users/sync-claims
 * Synchronize all active user claims with JWT Auth
 */
router.post('/users/sync-claims', syncAllClaims);

/**
 * PATCH /api/admin/users/:id/role
 * Update user role and synchronize JWT role claims
 */
router.patch('/users/:id/role', updateUserRole);

/**
 * PATCH /api/admin/users/:id/status
 * Activate or deactivate user account and revoke sessions
 */
router.patch('/users/:id/status', updateUserStatus);

/**
 * GET /api/admin/company
 * Retrieve company profile and configuration
 */
router.get('/company', getCompany);

/**
 * PUT /api/admin/company
 * Update company profile, branding, and system settings
 */
router.put('/company', updateCompany);

export default router;
