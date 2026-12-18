import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 로컬 개발 시 루트 .env를 별도 패키지 없이 경량 로드
function loadDotEnvIfPresent(): void {
    const candidates = [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')];
    for (const filePath of candidates) {
        if (!existsSync(filePath)) {
            continue;
        }
        const raw = readFileSync(filePath, 'utf8');
        for (const line of raw.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) {
                continue;
            }
            const eq = trimmed.indexOf('=');
            if (eq === -1) {
                continue;
            }
            const key = trimmed.slice(0, eq).trim();
            const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
            if (!(key in process.env)) {
                process.env[key] = val;
            }
        }
        break;
    }
}

loadDotEnvIfPresent();

const isProd = process.env.NODE_ENV === 'production';

const databaseUrl =
    process.env.DATABASE_URL ??
    (isProd ? '' : 'postgres://consider:consider_dev_password@localhost:5432/consider');

const sessionSecret =
    process.env.SESSION_SECRET ??
    (isProd ? '' : 'dev-only-consider-session-secret-change-me-32chars');

if (!databaseUrl) {
    throw new Error('DATABASE_URL is required in production');
}
if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters');
}

const appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const parsedAppUrl = new URL(appUrl);

function loadAppVersion(): string {
    if (process.env.APP_VERSION) {
        return process.env.APP_VERSION;
    }
    try {
        const pkgPath = resolve(process.cwd(), 'package.json');
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
        return pkg.version ?? '0.1.0';
    } catch {
        return '0.1.0';
    }
}

export const config = {
    isProd,
    appVersion: loadAppVersion(),
    checkUpdates: process.env.CHECK_UPDATES !== 'false',
    updateRepo: 'ConsiderApp/consider',
    port: Number(process.env.PORT ?? 3000),
    databaseUrl,
    appUrl,
    appOrigin: parsedAppUrl.origin,
    isHttps: parsedAppUrl.protocol === 'https:',
    sessionSecret,
    sessionCookieName: 'consider_session',
    sessionTtlDays: 14,
    uploadDir: process.env.UPLOAD_DIR ?? resolve(process.cwd(), '../../data/uploads'),
    maxUploadMb: Math.min(100, Math.max(1, Number(process.env.MAX_UPLOAD_MB ?? 10) || 10)),
    trustProxy: process.env.TRUST_PROXY === 'true',
    trashRetentionDays: Number(process.env.TRASH_RETENTION_DAYS ?? 30)
} as const;
