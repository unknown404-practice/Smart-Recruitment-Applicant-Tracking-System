import { Router } from 'express';
import { authenticateJwt, requireRole } from '../middleware/authMiddleware';
import {
  getMyNotifications,
  markAsRead,
  markAllAsRead,
  getDeliveryLogs,
} from '../controllers/notificationController';

const router = Router();

// In-app notifications for authenticated user
router.get('/', authenticateJwt, getMyNotifications);
router.patch('/:id/read', authenticateJwt, markAsRead);
router.post('/read-all', authenticateJwt, markAllAsRead);

// Delivery telemetry logs for recruitment and administrative staff
router.get(
  '/logs',
  authenticateJwt,
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR', 'RECRUITER']),
  getDeliveryLogs
);

export default router;
