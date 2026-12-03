import { Router } from 'express';
import { authenticateJwt, requireRole } from '../middleware/authMiddleware';
import { validateRequest } from '../middleware/validateRequest';
import {
  createDraftOffer,
  updateDraftOffer,
  issueOffer,
  getOfferById,
  listOffers,
  respondToOffer,
  createOfferSchema,
  respondOfferSchema,
} from '../controllers/offerController';

const router = Router();

// Protect all /api/offers endpoints with JWT authentication
router.use(authenticateJwt);

/**
 * GET /api/offers
 * List offers accessible to caller (scoped by organization or candidate).
 */
router.get('/', listOffers);

/**
 * POST /api/offers
 * Create or save a draft offer with HTML snapshot and active offer uniqueness check.
 * Restricted to HR, ADMIN, SUPER_ADMIN.
 */
router.post(
  '/',
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR']),
  validateRequest({ body: createOfferSchema }),
  createDraftOffer
);

router.patch(
  '/:id',
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR']),
  updateDraftOffer
);

router.put(
  '/:id',
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR']),
  updateDraftOffer
);

/**
 * PATCH /api/offers/:id/issue & POST /api/offers/:id/issue
 * Atomically issues an offer, transitions application stage from SELECTED to OFFERED,
 * appends stage audit history, and enqueues a notification event.
 * Restricted to HR, ADMIN, SUPER_ADMIN.
 */
router.patch(
  '/:id/issue',
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR']),
  issueOffer
);

router.post(
  '/:id/issue',
  requireRole(['ADMIN', 'SUPER_ADMIN', 'HR']),
  issueOffer
);

/**
 * GET /api/offers/:id
 * Retrieves offer details and immutable HTML offer letter snapshot.
 * Accessible to candidate owner, or HR/ADMIN within the same organization.
 */
router.get(
  '/:id',
  getOfferById
);

/**
 * POST /api/offers/:id/respond & PATCH /api/offers/:id/respond
 * Accepts or declines an issued offer.
 * When ACCEPTED:
 * - Updates application current_stage to HIRED and sets hired_at
 * - Updates offer status to ACCEPTED
 * - Spawns default onboarding tasks in onboarding_tasks
 * - Enqueues notification event
 * Strict candidate ownership check prevents unauthorized candidates from responding.
 */
router.post(
  '/:id/respond',
  validateRequest({ body: respondOfferSchema }),
  respondToOffer
);

router.patch(
  '/:id/respond',
  validateRequest({ body: respondOfferSchema }),
  respondToOffer
);

export default router;
