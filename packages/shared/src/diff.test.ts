import { describe, expect, it } from 'vitest';
import { computeLineDiff } from './diff.js';

describe('computeLineDiff', () => {
    it('identifies added, removed and unchanged lines accurately', () => {
        const oldDoc = '# Title\nLine 1\nOld line\nLine 3';
        const newDoc = '# Title\nLine 1\nNew line\nExtra line\nLine 3';
        const diff = computeLineDiff(oldDoc, newDoc);

        expect(diff.addedCount).toBe(2);
        expect(diff.removedCount).toBe(1);
        expect(diff.unchangedCount).toBe(3);
        expect(diff.lines.map((l) => `${l.type}:${l.text}`)).toEqual([
            'unchanged:# Title',
            'unchanged:Line 1',
            'removed:Old line',
            'added:New line',
            'added:Extra line',
            'unchanged:Line 3'
        ]);
    });

    it('reports zero changes for identical text', () => {
        const diff = computeLineDiff('same\ncontent', 'same\ncontent');
        expect(diff.addedCount).toBe(0);
        expect(diff.removedCount).toBe(0);
        expect(diff.unchangedCount).toBe(2);
    });
});
