import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashPassword, hashToken, slugifyWorkspace, verifyPassword } from './crypto.js';

describe('crypto helpers', () => {
    it('hashes and verifies passwords with scrypt', async () => {
        const hash = await hashPassword('super-secret-123');
        expect(hash.startsWith('scrypt:')).toBe(true);
        expect(await verifyPassword('super-secret-123', hash)).toBe(true);
        expect(await verifyPassword('wrong-password', hash)).toBe(false);
        expect(await verifyPassword('super-secret-123', 'invalid-format')).toBe(false);
    });

    it('generates opaque tokens and deterministic SHA-256 hashes', () => {
        const t1 = generateOpaqueToken(32);
        const t2 = generateOpaqueToken(32);
        expect(t1).not.toBe(t2);
        expect(hashToken(t1)).toBe(hashToken(t1));
        expect(hashToken(t1)).toHaveLength(64);
    });

    it('slugifies workspace names safely', () => {
        expect(slugifyWorkspace('Core Engineering!')).toBe('core-engineering');
        expect(slugifyWorkspace('한글 워크스페이스')).toMatch(/^workspace-[a-f0-9]{6}$/);
    });
});
