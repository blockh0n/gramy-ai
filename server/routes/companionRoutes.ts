import { Router, type NextFunction, type Request, type Response } from 'express';
import { DEV_CONTROLS_HEADER, SESSION_ID_HEADER } from '../../shared/companionApi.ts';
import type { CompanionAIService } from '../aiService.ts';
import { BackendApiError } from '../errors.ts';
import type {
  EntitlementService,
  QuotaReservationHandle,
} from '../subscription/entitlementService.ts';
import {
  validateCloudflareDiagnosticTestRequest,
  validateCompanionRequest,
  validateSetActiveModelRequest,
  validateSetActiveProviderRequest,
} from '../validation.ts';
import { createSessionRouter } from './sessionRoutes.ts';

export interface CompanionRouterOptions {
  /**
   * Server-side gate controlling developer runtime provider inspection & switching.
   * Defaults to true outside production and false in production.
   */
  allowRuntimeProviderSwitch?: boolean;
  /**
   * Authoritative session-scoped entitlement and token usage service.
   * Always provided in runtime server bootstrap; optional only for isolated legacy provider unit tests.
   */
  entitlementService?: EntitlementService;
}

/**
 * Companion API v1 Router.
 *
 * Security notice:
 * - Normal conversation requests (/api/companion/respond) never accept client provider/model overrides.
 * - Runtime provider & model inspection/switching (/api/providers, /api/providers/active, /api/providers/model)
 *   are strictly guarded server-side by environment mode and a custom control header.
 */
export function createCompanionRouter(
  aiService: CompanionAIService,
  options: CompanionRouterOptions = {},
): Router {
  const router = Router();
  const allowRuntimeProviderSwitch =
    options.allowRuntimeProviderSwitch ?? process.env.NODE_ENV !== 'production';

  const requireDeveloperAccess = (req: Request, _res: Response, next: NextFunction): void => {
    if (!allowRuntimeProviderSwitch) {
      next(
        new BackendApiError(
          'FORBIDDEN',
          'Developer provider controls are disabled in this environment.',
          403,
          false,
        ),
      );
      return;
    }

    if (req.method === 'POST' && req.header(DEV_CONTROLS_HEADER) !== '1') {
      next(
        new BackendApiError(
          'FORBIDDEN',
          `Missing required ${DEV_CONTROLS_HEADER} developer control header.`,
          403,
          false,
        ),
      );
      return;
    }

    next();
  };

  router.get('/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(aiService.getHealth());
  });

  router.use(createSessionRouter(options.entitlementService));

  router.get('/providers', requireDeveloperAccess, (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json(aiService.listProviders(allowRuntimeProviderSwitch));
  });

  router.post(
    '/providers/active',
    requireDeveloperAccess,
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const { provider, modelId } = validateSetActiveProviderRequest(req.body);
        const result = aiService.setActiveProvider(provider, modelId);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/providers/model',
    requireDeveloperAccess,
    (req: Request, res: Response, next: NextFunction) => {
      try {
        const { provider, modelId } = validateSetActiveModelRequest(req.body);
        const result = aiService.setActiveModel(modelId, provider);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/providers/cloudflare/diagnostics',
    requireDeveloperAccess,
    (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(aiService.getCloudflareDiagnostics());
    },
  );

  router.post(
    '/providers/cloudflare/diagnostics/test',
    requireDeveloperAccess,
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const abortController = new AbortController();

      const handleClientDisconnect = (): void => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };

      res.on('close', handleClientDisconnect);

      try {
        const mode = validateCloudflareDiagnosticTestRequest(req.body);
        const result = await aiService.runCloudflareDiagnosticTest(mode, abortController.signal);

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

  router.post(
    '/companion/respond',
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      const abortController = new AbortController();
      let externalAbortReason: 'client-disconnected' | null = null;
      let reservation: QuotaReservationHandle | null = null;
      let usageCommitted = false;

      const handleClientDisconnect = (): void => {
        if (!res.writableEnded) {
          externalAbortReason = 'client-disconnected';
          abortController.abort();
        }
      };

      res.on('close', handleClientDisconnect);

      try {
        const entitlementService = options.entitlementService;
        const validatedSessionId = entitlementService
          ? entitlementService.validateSessionId(req.header(SESSION_ID_HEADER))
          : null;

        const validated = validateCompanionRequest(req.body);
        res.setHeader('X-Request-Id', validated.requestId);

        if (entitlementService && validatedSessionId) {
          reservation = entitlementService.authorizeAndReserveRequest(
            validatedSessionId,
            validated,
          );
        }

        const result = await aiService.respond(validated, abortController.signal, {
          externalAbortReason: () => externalAbortReason,
        });

        if (abortController.signal.aborted || res.writableEnded) {
          return;
        }

        if (entitlementService && reservation) {
          const providerMode =
            result.contextMonitoring?.providerMode === 'mock' || result.provider === 'mock'
              ? 'mock'
              : 'real';

          const accounting = entitlementService.getUsageService().normalizeRequestTokenUsage({
            providerMode,
            providerUsage: result.usage ?? null,
            systemPrompt: validated.systemPrompt,
            messages: validated.messages,
            userMessage: validated.userMessage,
            responseText: JSON.stringify(result.response),
          });

          const commitResult = entitlementService.commitReservation(
            reservation.sessionId,
            reservation.requestId,
            accounting,
          );
          usageCommitted = true;

          res.setHeader('Cache-Control', 'no-store');
          res.status(200).json({
            ...result,
            entitlements: commitResult.entitlements,
            sessionUsage: commitResult.usage,
            requestTokenAccounting: accounting,
          });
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
        if (options.entitlementService && reservation && !usageCommitted) {
          options.entitlementService.releaseReservation(
            reservation.sessionId,
            reservation.requestId,
          );
        }
        res.off('close', handleClientDisconnect);
      }
    },
  );

  return router;
}
