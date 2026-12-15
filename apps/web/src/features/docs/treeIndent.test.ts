import { describe, expect, it } from 'vitest';
import { computeTreeIndent } from './treeIndent.js';

describe('computeTreeIndent', () => {
    it('uses full 12px step when tree is shallow', () => {
        const res = computeTreeIndent(240, 3);
        expect(res.indentStep).toBe(12);
        expect(res.maxIndent).toBe(72);
    });

    it('shrinks step dynamically when nesting goes deep so action buttons stay visible', () => {
        const res = computeTreeIndent(240, 12);
        expect(res.indentStep).toBeLessThan(12);
        expect((12 - 1) * res.indentStep).toBeLessThanOrEqual(res.maxIndent);
    });

    it('clamps indent cleanly on narrow minimum panel widths', () => {
        const res = computeTreeIndent(172, 8);
        expect(res.maxIndent).toBeGreaterThanOrEqual(0);
        expect((8 - 1) * res.indentStep).toBeLessThanOrEqual(res.maxIndent);
    });
});
