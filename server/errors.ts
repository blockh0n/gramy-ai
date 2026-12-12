import type { NextFunction, Request, Response } from 'express';
import {
  PROXY_SAFE_ERRORS_HEADER,
  UPSTREAM_STATUS_HEADER,
  type CompanionApiErrorCode,
  type CompanionApiErrorResponse,
  type CompanionRequestDiagnostics,
} from '../shared/companionApi.ts';

export class BackendApiError extends Error {
  readonly code: CompanionApiErrorCode;
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly diagnostics?: CompanionRequestDiagnostics;

  constructor(
    code: CompanionApiErrorCode,
    message: string,
    statusCode: number,
    retryable: boolean,
    diagnostics?: CompanionRequestDiagnostics,
  ) {
    super(message);
    this.name = 'BackendApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.retryable = retryable;
    if (diagnostics) {
      this.diagnostics = diagnostics;
    }
  }

  toResponseBody(): CompanionApiErrorResponse {
    return {
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
      },
      ...(this.diagnostics ? { diagnostics: this.diagnostics } : {}),
    };
  }
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const maybeError = err as { name?: string; code?: string };
  return maybeError.name === 'AbortError' || maybeError.code === 'ABORT_ERR';
}

/**
 * Normalizes any thrown server error into a safe, consistent JSON API error.
 * Never exposes stack traces, raw provider internals, or server credentials.
 */
export function normalizeToBackendApiError(err: unknown): BackendApiError {
  if (err instanceof BackendApiError) {
    return err;
  }

  if (isAbortError(err)) {
    return new BackendApiError('CANCELLED', 'Request was cancelled.', 499, false);
  }

  return new BackendApiError(
    'INTERNAL_ERROR',
    'An unexpected server error occurred while processing the request.',
    500,
    true,
  );
}

/**
 * Express JSON/body-parser & fallback error middleware.
 * Ensures malformed JSON and oversized bodies return the normalized API error contract.
 */
export function apiErrorMiddleware(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const expressErr = err as { type?: string; status?: number; statusCode?: number } | null;

  if (expressErr?.type === 'entity.too.large' || expressErr?.status === 413) {
    const tooLarge = new BackendApiError(
      'PAYLOAD_TOO_LARGE',
      'Request body exceeds the maximum permitted size.',
      413,
      false,
    );
    res.status(tooLarge.statusCode).json(tooLarge.toResponseBody());
    return;
  }

  if (
    expressErr?.type === 'entity.parse.failed' ||
    (err instanceof SyntaxError && (expressErr?.status === 400 || expressErr?.statusCode === 400))
  ) {
    const malformed = new BackendApiError(
      'INVALID_REQUEST',
      'Request body contains malformed JSON.',
      400,
      false,
    );
    res.status(malformed.statusCode).json(malformed.toResponseBody());
    return;
  }

  const normalized = normalizeToBackendApiError(err);
  res.setHeader('Cache-Control', 'no-store');

  // Reverse proxies configured with `proxy_intercept_errors on; error_page 502 503 504 = /warmup.html;`
  // overwrite Express 502/503/504 JSON errors with an HTML startup page. When the browser client
  // explicitly opts in via X-Gramy-Proxy-Safe-Errors: 1, transport the full JSON error envelope over
  // HTTP 424 (Failed Dependency) and preserve the true status in X-Gramy-Upstream-Status and diagnostics.
  const proxySafeRequested = _req.header(PROXY_SAFE_ERRORS_HEADER) === '1';
  const isProxyInterceptedStatus =
    normalized.statusCode === 502 ||
    normalized.statusCode === 503 ||
    normalized.statusCode === 504;

  if (proxySafeRequested && isProxyInterceptedStatus) {
    res.setHeader(UPSTREAM_STATUS_HEADER, String(normalized.statusCode));
    res.status(424).json(normalized.toResponseBody());
    return;
  }

  res.status(normalized.statusCode).json(normalized.toResponseBody());
}
