import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEY_LENGTH = 64;

// 네이티브 C++ 애드온 없이 멀티아키텍처 호환성을 보장하기 위해 Node 내장 scrypt 사용
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16).toString('hex');
    const derived = (await scrypt(password, salt, KEY_LENGTH)) as Buffer;
    return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt') {
        return false;
    }
    const salt = parts[1];
    const hashHex = parts[2];
    if (!salt || !hashHex) {
        return false;
    }
    const expected = Buffer.from(hashHex, 'hex');
    const derived = (await scrypt(password, salt, expected.length)) as Buffer;
    if (expected.length !== derived.length) {
        return false;
    }
    return timingSafeEqual(expected, derived);
}

export function generateOpaqueToken(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
}

export function slugifyWorkspace(name: string): string {
    const base = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return base || `workspace-${randomBytes(3).toString('hex')}`;
}
