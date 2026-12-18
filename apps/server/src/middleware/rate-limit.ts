import { ERROR_CODES } from '@consider/shared';
import { getConnInfo } from '@hono/node-server/conninfo';
import type { Context, MiddlewareHandler } from 'hono';
import { config } from '../config.js';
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

// TRUST_PROXY=true 일 때만 프록시 헤더를 신뢰해 X-Forwarded-For 스푸핑 우회 차단
export function resolveClientIp(c: Context, trustProxy = config.trustProxy): string {
    if (trustProxy) {
        const forwarded = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
        if (forwarded) return forwarded;
        const realIp = c.req.header('x-real-ip')?.trim();
        if (realIp) return realIp;
    }
    try {
        const info = getConnInfo(c);
        if (info.remote.address) {
            return info.remote.address;
        }
    } catch {
        // 단위 테스트(app.request) 등 소켓이 없는 환경 폴백
    }
    return 'local';
}

export function createRateLimitMiddleware(
    scope: string,
    maxRequests = 10,
    windowMs = 60_000
): MiddlewareHandler {
    const limiter = new MemoryRateLimiter(maxRequests, windowMs);
    return async (c, next) => {
        const ip = resolveClientIp(c);
        if (!limiter.consume(`${scope}:${ip}`)) {
            throw new AppError(429, ERROR_CODES.RATE_LIMITED);
        }
        return next();
    };
}
