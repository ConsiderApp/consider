import { describe, expect, it } from 'vitest';
import { isAllowedOrigin } from './csrf.js';
import { MemoryRateLimiter } from './rate-limit.js';

describe('security middlewares', () => {
    it('validates Origin and Referer against allowed origins', () => {
        const allowed = new Set(['https://docs.example.com', 'http://localhost:3000']);

        expect(isAllowedOrigin('https://docs.example.com', undefined, allowed)).toBe(true);
        expect(isAllowedOrigin('https://evil.example.com', undefined, allowed)).toBe(false);
        expect(isAllowedOrigin(undefined, 'http://localhost:3000/setup', allowed)).toBe(true);
        expect(isAllowedOrigin(undefined, 'https://evil.example.com/setup', allowed)).toBe(false);
        expect(isAllowedOrigin(undefined, undefined, allowed)).toBe(false);
    });

    it('enforces sliding-window rate limits', () => {
        const limiter = new MemoryRateLimiter(2, 1000);
        expect(limiter.consume('ip1', 100)).toBe(true);
        expect(limiter.consume('ip1', 200)).toBe(true);
        expect(limiter.consume('ip1', 300)).toBe(false);
        expect(limiter.consume('ip1', 1101)).toBe(true);
    });
});
