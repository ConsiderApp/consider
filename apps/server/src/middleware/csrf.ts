import { ERROR_CODES } from '@consider/shared';
import type { MiddlewareHandler } from 'hono';
import { AppError } from './error-handler.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function isAllowedOrigin(
    originHeader: string | undefined,
    refererHeader: string | undefined,
    allowedOrigins: ReadonlySet<string>
): boolean {
    if (originHeader) {
        return allowedOrigins.has(originHeader);
    }
    if (refererHeader) {
        try {
            return allowedOrigins.has(new URL(refererHeader).origin);
        } catch {
            return false;
        }
    }
    // 비브라우저 요청(curl 등)이 아닌 브라우저 쿠키 요청의 경우 Origin/Referer 중 하나는 존재해야 함
    return false;
}

export function csrfProtection(allowedOrigins: ReadonlySet<string>): MiddlewareHandler {
    return async (c, next) => {
        if (!MUTATING_METHODS.has(c.req.method)) {
            return next();
        }
        const origin = c.req.header('origin');
        const referer = c.req.header('referer');
        if (!isAllowedOrigin(origin, referer, allowedOrigins)) {
            throw new AppError(403, ERROR_CODES.CSRF_INVALID);
        }
        return next();
    };
}

export function securityHeaders(isHttps: boolean): MiddlewareHandler {
    return async (c, next) => {
        await next();
        c.header('X-Content-Type-Options', 'nosniff');
        c.header('X-Frame-Options', 'DENY');
        c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
        if (isHttps) {
            c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        }
    };
}
