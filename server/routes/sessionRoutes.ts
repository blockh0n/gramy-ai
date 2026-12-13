import { Router, type NextFunction, type Request, type Response } from 'express';
import { SESSION_ID_HEADER } from '../../shared/subscription/subscriptionTypes.ts';
import { BackendApiError } from '../errors.ts';
import type { EntitlementService } from '../subscription/entitlementService.ts';
import {
  validateSwitchSubscriptionRequest,
  validateUpdateProfileRequest,
} from '../validation.ts';

/**
 * Session Profile, Entitlement & Usage API Router.
 *
 * Exposes:
 * - GET   /api/session/profile
 * - GET   /api/session/entitlements
 * - GET   /api/session/usage
 * - PATCH /api/session/profile
 * - POST  /api/session/subscription
 *
 * Security notice (development stage):
 * These endpoints scope state by the client-supplied `X-Gramy-Session-Id` header.
 * This is strictly a temporary development session mechanism and must NEVER be
 * treated as production authentication or verified billing identity.
 */
export function createSessionRouter(entitlementService?: EntitlementService): Router {
  const router = Router();

  const requireService = (): EntitlementService => {
    if (!entitlementService) {
      throw new BackendApiError(
        'ENTITLEMENT_UNAVAILABLE',
        'Session entitlement service is not available.',
        503,
        true,
      );
    }
    return entitlementService;
  };

  router.get('/session/profile', (req: Request, res: Response, next: NextFunction) => {
    try {
      const service = requireService();
      const result = service.getProfile(req.header(SESSION_ID_HEADER));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/session/entitlements', (req: Request, res: Response, next: NextFunction) => {
    try {
      const service = requireService();
      const result = service.getEntitlements(req.header(SESSION_ID_HEADER));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/session/usage', (req: Request, res: Response, next: NextFunction) => {
    try {
      const service = requireService();
      const result = service.getUsage(req.header(SESSION_ID_HEADER));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/session/profile', (req: Request, res: Response, next: NextFunction) => {
    try {
      const service = requireService();
      const { displayName } = validateUpdateProfileRequest(req.body);
      const result = service.updateProfile(req.header(SESSION_ID_HEADER), displayName);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/session/subscription', (req: Request, res: Response, next: NextFunction) => {
    try {
      const service = requireService();
      const { planId } = validateSwitchSubscriptionRequest(req.body);
      const result = service.switchPlan(req.header(SESSION_ID_HEADER), planId);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
