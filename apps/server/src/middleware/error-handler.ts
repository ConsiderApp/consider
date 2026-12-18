import { ERROR_CODES, type ErrorCode } from '@consider/shared';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';

export class AppError extends Error {
    readonly status: ContentfulStatusCode;
    readonly code: ErrorCode;
    readonly details?: Record<string, unknown>;

    constructor(
        status: ContentfulStatusCode,
        code: ErrorCode,
        details?: Record<string, unknown>
    ) {
        super(code);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

export function handleAppError(err: unknown, c: Context): Response {
    if (err instanceof AppError) {
        return c.json(
            {
                error: {
                    code: err.code,
                    ...(err.details ? { details: err.details } : {})
                }
            },
            err.status
        );
    }

    if (err instanceof ZodError) {
        return c.json(
            {
                error: {
                    code: ERROR_CODES.VALIDATION,
                    details: { issues: err.issues }
                }
            },
            400
        );
    }

    // 잘못된 UUID 파라미터 등 PostgreSQL 22P02 구문 오류는 500 대신 400으로 안전하게 반환
    const pgCode =
        typeof err === 'object' && err !== null && 'code' in err
            ? (err as { code?: unknown }).code
            : typeof err === 'object' &&
                err !== null &&
                'cause' in err &&
                typeof (err as { cause?: unknown }).cause === 'object' &&
                (err as { cause?: { code?: unknown } }).cause !== null
              ? (err as { cause?: { code?: unknown } }).cause?.code
              : undefined;

    if (pgCode === '22P02') {
        return c.json({ error: { code: ERROR_CODES.VALIDATION } }, 400);
    }

    console.error('[server] unhandled error:', err);
    return c.json({ error: { code: ERROR_CODES.INTERNAL } }, 500);
}
