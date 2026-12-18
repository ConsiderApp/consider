import type { SystemVersionDto, UpdateInfoDto } from '@consider/shared';
import { config } from '../config.js';

const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5_000;

interface GitHubReleaseResponse {
    tag_name?: string;
    html_url?: string;
    draft?: boolean;
    prerelease?: boolean;
}

let cachedUpdate: UpdateInfoDto | null = null;
let lastCheckedAt: string | null = null;
let lastLatestVersion: string | null = null;
let lastLoggedVersion: string | null = null;

function parseSemverCore(version: string): [number, number, number] | null {
    const cleaned = version.trim().replace(/^v/i, '').split('-')[0] ?? '';
    const parts = cleaned.split('.');
    if (parts.length < 2 || parts.length > 3) return null;
    const nums = [Number(parts[0]), Number(parts[1]), Number(parts[2] ?? 0)];
    if (nums.some((n) => !Number.isInteger(n) || n < 0)) return null;
    return [nums[0]!, nums[1]!, nums[2]!];
}

// a > b 이면 양수, a < b 이면 음수, 같거나 파싱 불가 시 0 반환 (prerelease 태그는 최신 정식판으로 취급하지 않음)
export function compareSemver(a: string, b: string): number {
    const pa = parseSemverCore(a);
    const pb = parseSemverCore(b);
    if (!pa || !pb) return 0;
    for (let i = 0; i < 3; i++) {
        if (pa[i]! !== pb[i]!) {
            return pa[i]! - pb[i]!;
        }
    }
    return 0;
}

export function evaluateRelease(
    currentVersion: string,
    payload: GitHubReleaseResponse
): UpdateInfoDto | null {
    if (payload.draft || payload.prerelease || !payload.tag_name) {
        return null;
    }
    const latestVersion = payload.tag_name.trim().replace(/^v/i, '');
    if (!latestVersion || latestVersion.includes('-')) {
        return null;
    }
    if (compareSemver(latestVersion, currentVersion) <= 0) {
        return null;
    }
    const releaseUrl =
        payload.html_url ||
        `https://github.com/${config.updateRepo}/releases/tag/${payload.tag_name}`;
    return {
        currentVersion,
        latestVersion,
        releaseUrl
    };
}

export async function checkForUpdates(): Promise<UpdateInfoDto | null> {
    if (!config.checkUpdates) {
        return null;
    }
    try {
        const res = await fetch(
            `https://api.github.com/repos/${config.updateRepo}/releases/latest`,
            {
                headers: {
                    Accept: 'application/vnd.github+json',
                    'User-Agent': `consider/${config.appVersion}`
                },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
            }
        );
        if (!res.ok) {
            return cachedUpdate;
        }
        const payload = (await res.json()) as GitHubReleaseResponse;
        lastCheckedAt = new Date().toISOString();
        if (!payload.draft && !payload.prerelease && payload.tag_name) {
            const parsed = payload.tag_name.trim().replace(/^v/i, '');
            if (parsed && !parsed.includes('-')) {
                lastLatestVersion = parsed;
            }
        }
        const next = evaluateRelease(config.appVersion, payload);
        cachedUpdate = next;

        if (next && lastLoggedVersion !== next.latestVersion) {
            lastLoggedVersion = next.latestVersion;
            console.log(
                `[consider] update available: v${next.currentVersion} -> v${next.latestVersion} (${next.releaseUrl})`
            );
        }
        return next;
    } catch {
        // 오프라인·폐쇄망 서버에서는 조용히 무시
        return cachedUpdate;
    }
}

export function getAvailableUpdate(): UpdateInfoDto | null {
    return cachedUpdate;
}

export function getSystemVersionStatus(): SystemVersionDto {
    const repoUrl = `https://github.com/${config.updateRepo}`;
    return {
        currentVersion: config.appVersion,
        latestVersion: cachedUpdate?.latestVersion ?? lastLatestVersion,
        updateAvailable: Boolean(cachedUpdate),
        releaseUrl: cachedUpdate?.releaseUrl ?? `${repoUrl}/releases`,
        changelogUrl: `${repoUrl}/blob/main/CHANGELOG.md`,
        repoUrl,
        checkedAt: lastCheckedAt,
        checkEnabled: config.checkUpdates
    };
}

export function startUpdateChecker(): () => void {
    if (!config.checkUpdates) {
        return () => undefined;
    }
    void checkForUpdates();
    const timer = setInterval(() => {
        void checkForUpdates();
    }, CHECK_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
}
