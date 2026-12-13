import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  DEV_CONTROLS_HEADER,
  PROXY_SAFE_ERRORS_HEADER,
  REQUEST_LIMITS,
  SESSION_ID_HEADER,
  UPSTREAM_STATUS_HEADER,
} from './shared/companionApi.ts';
import { CompanionAIService } from './server/aiService.ts';
import { loadServerConfig } from './server/config.ts';
import { apiErrorMiddleware, BackendApiError } from './server/errors.ts';
import { ProviderRegistry } from './server/providers/providerRegistry.ts';
import { createCompanionRouter } from './server/routes/companionRoutes.ts';
import { EntitlementService } from './server/subscription/entitlementService.ts';
import { InMemorySessionEntitlementStore } from './server/subscription/sessionEntitlementStore.ts';
import { UsageService } from './server/subscription/usageService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function buildAllowedOrigins(appUrl: string | null, port: number): Set<string> {
  const origins = new Set<string>([
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
    `http://0.0.0.0:${port}`,
  ]);

  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      origins.add(parsed.origin);
    } catch {
      // Ignore malformed APP_URL values rather than relaxing CORS
    }
  }

  return origins;
}

function createCorsMiddleware(allowedOrigins: Set<string>) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers['x-forwarded-host'] ?? req.headers.host;
      let isSameOrigin = false;
      if (typeof host === 'string' && host.trim()) {
        try {
          isSameOrigin = new URL(origin).host === host.trim();
        } catch {
          isSameOrigin = false;
        }
      }

      if (isSameOrigin || allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          `Content-Type, ${DEV_CONTROLS_HEADER}, ${PROXY_SAFE_ERRORS_HEADER}, ${SESSION_ID_HEADER}`,
        );
        res.setHeader('Access-Control-Expose-Headers', `X-Request-Id, ${UPSTREAM_STATUS_HEADER}`);
      } else if (req.method === 'OPTIONS') {
        res.status(403).end();
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  };
}

async function startServer(): Promise<void> {
  const config = loadServerConfig();
  const registry = new ProviderRegistry(config);
  const aiService = new CompanionAIService(registry, config.requestTimeoutMs);
  const sessionEntitlementStore = new InMemorySessionEntitlementStore();
  const usageService = new UsageService();
  const entitlementService = new EntitlementService(sessionEntitlementStore, usageService);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const allowedOrigins = buildAllowedOrigins(config.appUrl, config.port);
  app.use('/api', createCorsMiddleware(allowedOrigins));
  app.use('/api', express.json({ limit: REQUEST_LIMITS.maxBodyBytes, strict: true }));
  app.use(
    '/api',
    createCompanionRouter(aiService, {
      allowRuntimeProviderSwitch: config.allowRuntimeProviderSwitch,
      entitlementService,
    }),
  );

  // Explicit normalized 404 for unknown API routes
  app.use('/api', (_req: Request, _res: Response, next: NextFunction) => {
    next(new BackendApiError('INVALID_REQUEST', 'API endpoint not found.', 404, false));
  });

  // Normalized JSON error middleware for all /api/* routes (including malformed JSON / oversized bodies)
  app.use('/api', apiErrorMiddleware);

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
        return;
      }
      res.status(404).send('Production build not found. Run npm run build first.');
    });
  }

  app.listen(config.port, '0.0.0.0', () => {
    const status = registry.getActiveProviderStatus();
    console.log(
      `[Gramy Server] Listening on http://0.0.0.0:${config.port} (provider=${status.id}, model=${status.model ?? 'none'}, thinking=${status.thinkingLevel ?? 'n/a'}, status=${status.configurationStatus})`,
    );
  });
}

process.on('unhandledRejection', (reason) => {
  const message = reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason);
  console.error('[Gramy Server] Unhandled promise rejection:', message);
});

process.on('uncaughtException', (err) => {
  console.error('[Gramy Server] Uncaught exception:', `${err.name}: ${err.message}`);
});

startServer().catch((err) => {
  console.error('[Gramy Server] Failed to start server:', err instanceof Error ? err.message : err);
  process.exit(1);
});
