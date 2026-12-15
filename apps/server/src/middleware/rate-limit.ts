import { ERROR_CODES } from '@consider/shared';
import type { MiddlewareHandler } from 'hono';
import { AppError } from './error-handler.js';

interface Bucket {
    timestamps: number[];
}

// Redis 없이 단일 인스턴스에서 동작하는 경량 슬라이딩 윈도우 Rate Limiter
export class MemoryRateLimiter {
    private readonly buckets = new Map<string, Bucket>();
    private readonly maxRequests: number;
    private readonly windowMs: number;

    constructor(maxRequests = 10, windowMs = 60_000) {
        this.maxRequests = maxRequests;
        this.windowMs = windowMs;
    }

    consume(key: string, now = Date.now()): boolean {
        const cutoff = now - this.windowMs;
        const bucket = this.buckets.get(key) ?? { timestamps: [] };
        bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

        if (bucket.timestamps.length >= this.maxRequests) {
            this.buckets.set(key, bucket);
            return false;
        }

        bucket.timestamps.push(now);
        this.buckets.set(key, bucket);

        // 메모리 누수 방지용 단순 상한 정리
        if (this.buckets.size > 5000) {
            for (const [k, b] of this.buckets) {
                if (b.timestamps.every((ts) => ts <= cutoff)) {
                    this.buckets.delete(k);
                }
            }
        }
        return true;
    }
}

export function createRateLimitMiddleware(
    scope: string,
    maxRequests = 10,
    windowMs = 60_000
): MiddlewareHandler {
    const limiter = new MemoryRateLimiter(maxRequests, windowMs);
    return async (c, next) => {
        const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
        const ip = forwarded || c.req.header('x-real-ip') || 'local';
        if (!limiter.consume(`${scope}:${ip}`)) {
            throw new AppError(429, ERROR_CODES.RATE_LIMITED);
        }
        return next();
    };
}
