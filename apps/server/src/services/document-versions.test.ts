import type { ProseMirrorDoc } from '@consider/shared';
import { describe, expect, it } from 'vitest';
import {
    computeDocumentContentHash,
    shouldCreateVersionSnapshot,
    type LatestVersionMeta
} from './document-versions.js';

function makeDoc(text: string): ProseMirrorDoc {
    return {
        type: 'doc',
        content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }]
    };
}

describe('document version policy', () => {
    it('computes identical SHA-256 hashes regardless of object key ordering', () => {
        const hashA = computeDocumentContentHash('Spec', {
            type: 'doc',
            content: [{ type: 'paragraph', attrs: { a: 1, b: 2 } }]
        });
        const hashB = computeDocumentContentHash('Spec', {
            content: [{ attrs: { b: 2, a: 1 }, type: 'paragraph' }],
            type: 'doc'
        });
        expect(hashA).toBe(hashB);
    });

    it('creates an initial version when no previous version exists', () => {
        const decision = shouldCreateVersionSnapshot({
            latest: null,
            nextContentHash: computeDocumentContentHash('Title', makeDoc('Hello')),
            nextPlainLength: 5,
            actorId: 'user-1',
            nowMs: 1_000_000
        });
        expect(decision).toEqual({ shouldCreate: true, reason: 'initial' });
    });

    it('skips creating a version when content hash is identical (duplicate save)', () => {
        const hash = computeDocumentContentHash('Title', makeDoc('Hello'));
        const latest: LatestVersionMeta = {
            versionNumber: 1,
            contentHash: hash,
            editedBy: 'user-1',
            createdAtMs: 0,
            plainLength: 5
        };

        const decision = shouldCreateVersionSnapshot({
            latest,
            nextContentHash: hash,
            nextPlainLength: 5,
            actorId: 'user-2',
            nowMs: 999_999,
            forceSnapshot: true
        });
        expect(decision).toEqual({ shouldCreate: false, reason: 'unchanged' });
    });

    it('coalesces consecutive rapid edits by the same editor inside the time window', () => {
        const prevHash = computeDocumentContentHash('Title', makeDoc('Hello'));
        const nextHash = computeDocumentContentHash('Title', makeDoc('Hello world'));
        const latest: LatestVersionMeta = {
            versionNumber: 1,
            contentHash: prevHash,
            editedBy: 'user-1',
            createdAtMs: 100_000,
            plainLength: 5
        };

        const decision = shouldCreateVersionSnapshot({
            latest,
            nextContentHash: nextHash,
            nextPlainLength: 11,
            actorId: 'user-1',
            nowMs: 120_000,
            policy: { windowMs: 60_000, significantChangeChars: 300 }
        });
        expect(decision).toEqual({ shouldCreate: false, reason: 'within_window' });
    });

    it('creates a new version after the window elapses, when editor changes, or on significant edit', () => {
        const prevHash = computeDocumentContentHash('Title', makeDoc('Hello'));
        const nextHash = computeDocumentContentHash('Title', makeDoc('Hello updated'));
        const latest: LatestVersionMeta = {
            versionNumber: 1,
            contentHash: prevHash,
            editedBy: 'user-1',
            createdAtMs: 100_000,
            plainLength: 5
        };

        expect(
            shouldCreateVersionSnapshot({
                latest,
                nextContentHash: nextHash,
                nextPlainLength: 13,
                actorId: 'user-1',
                nowMs: 160_000,
                policy: { windowMs: 60_000 }
            })
        ).toEqual({ shouldCreate: true, reason: 'window_elapsed' });

        expect(
            shouldCreateVersionSnapshot({
                latest,
                nextContentHash: nextHash,
                nextPlainLength: 13,
                actorId: 'user-2',
                nowMs: 105_000,
                policy: { windowMs: 60_000 }
            })
        ).toEqual({ shouldCreate: true, reason: 'editor_changed' });

        expect(
            shouldCreateVersionSnapshot({
                latest,
                nextContentHash: nextHash,
                nextPlainLength: 400,
                actorId: 'user-1',
                nowMs: 105_000,
                policy: { windowMs: 60_000, significantChangeChars: 300 }
            })
        ).toEqual({ shouldCreate: true, reason: 'significant_change' });

        expect(
            shouldCreateVersionSnapshot({
                latest,
                nextContentHash: nextHash,
                nextPlainLength: 13,
                actorId: 'user-1',
                nowMs: 105_000,
                forceSnapshot: true,
                policy: { windowMs: 60_000 }
            })
        ).toEqual({ shouldCreate: true, reason: 'explicit' });
    });
});
