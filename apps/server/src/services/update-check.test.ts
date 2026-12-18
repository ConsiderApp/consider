import { describe, expect, it } from 'vitest';
import { compareSemver, evaluateRelease, getSystemVersionStatus } from './update-check.js';

describe('update checker', () => {
    it('compares semantic versions accurately', () => {
        expect(compareSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
        expect(compareSemver('0.1.10', '0.1.2')).toBeGreaterThan(0);
        expect(compareSemver('v1.0.0', '0.9.9')).toBeGreaterThan(0);
        expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
        expect(compareSemver('0.1.0', '0.2.0')).toBeLessThan(0);
    });

    it('returns UpdateInfo only for newer stable releases', () => {
        expect(
            evaluateRelease('0.1.0', {
                tag_name: 'v0.2.0',
                html_url: 'https://github.com/ConsiderApp/consider/releases/tag/v0.2.0'
            })
        ).toEqual({
            currentVersion: '0.1.0',
            latestVersion: '0.2.0',
            releaseUrl: 'https://github.com/ConsiderApp/consider/releases/tag/v0.2.0'
        });

        expect(evaluateRelease('0.2.0', { tag_name: 'v0.2.0' })).toBeNull();
        expect(evaluateRelease('0.1.0', { tag_name: 'v0.2.0-rc.1', prerelease: true })).toBeNull();
        expect(evaluateRelease('0.1.0', { tag_name: 'v0.2.0', draft: true })).toBeNull();
    });

    it('returns system version status with repo, release and changelog links', () => {
        const status = getSystemVersionStatus();
        expect(status.currentVersion).toBeTruthy();
        expect(status.repoUrl).toContain('https://github.com/');
        expect(status.releaseUrl).toContain('/releases');
        expect(status.changelogUrl).toContain('CHANGELOG.md');
        expect(typeof status.updateAvailable).toBe('boolean');
        expect(typeof status.checkEnabled).toBe('boolean');
    });
});
