import { Router, type NextFunction, type Request, type Response } from 'express';
import type { CompanionAIService } from '../aiService.ts';
import { validateCompanionRequest } from '../validation.ts';

/**
 * Companion API v1 Router.
 *
 * Security notice:
 * These endpoints are scoped for development integration within the Gramy AI workspace
 * and intentionally do not implement user authentication yet. Add authentication,
 * per-user authorization, and rate limiting before exposing this server in public production.
 */
export function createCompanionRouter(aiService: CompanionAIService): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(aiService.getHealth());
  });

  router.post(
    '/companion/respond',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const abortController = new AbortController();

      const handleClientDisconnect = (): void => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };

      res.on('close', handleClientDisconnect);

      try {
        const validated = validateCompanionRequest(req.body);
        const result = await aiService.respond(validated, abortController.signal);

        if (abortController.signal.aborted || res.writableEnded) {
          return;
        }

        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(result);
      } catch (err) {
        if (abortController.signal.aborted || res.writableEnded) {
          return;
        }
        next(err);
      } finally {
        res.off('close', handleClientDisconnect);
      }
    },
  );

  return router;
}
