import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { isAllowedOrigin, securityHeaders } from './csrf.js';
import { MemoryRateLimiter, resolveClientIp } from './rate-limit.js';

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

    it('attaches baseline HTTP security headers and HSTS only on HTTPS', async () => {
        const httpApp = new Hono();
        httpApp.use('*', securityHeaders(false));
        httpApp.get('/ping', (c) => c.text('ok'));
        const httpRes = await httpApp.request('/ping');
        expect(httpRes.headers.get('x-content-type-options')).toBe('nosniff');
        expect(httpRes.headers.get('x-frame-options')).toBe('DENY');
        expect(httpRes.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        expect(httpRes.headers.get('content-security-policy')).toContain("script-src 'self'");
        expect(httpRes.headers.get('content-security-policy')).toContain("object-src 'none'");
        expect(httpRes.headers.get('permissions-policy')).toContain('camera=()');
        expect(httpRes.headers.get('strict-transport-security')).toBeNull();

        const httpsApp = new Hono();
        httpsApp.use('*', securityHeaders(true));
        httpsApp.get('/ping', (c) => c.text('ok'));
        const httpsRes = await httpsApp.request('/ping');
        expect(httpsRes.headers.get('strict-transport-security')).toContain('max-age=');
    });

    it('ignores spoofed X-Forwarded-For headers unless TRUST_PROXY is enabled', async () => {
        const app = new Hono();
        app.get('/untrusted', (c) => c.text(resolveClientIp(c, false)));
        app.get('/trusted', (c) => c.text(resolveClientIp(c, true)));

        const untrusted = await app.request('/untrusted', {
            headers: { 'X-Forwarded-For': '203.0.113.9' }
        });
        expect(await untrusted.text()).toBe('local');

        const trusted = await app.request('/trusted', {
            headers: { 'X-Forwarded-For': '203.0.113.9, 10.0.0.1' }
        });
        expect(await trusted.text()).toBe('203.0.113.9');
    });
});
