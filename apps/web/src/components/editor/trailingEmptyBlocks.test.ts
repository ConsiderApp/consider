import { describe, expect, it } from 'vitest';
import { trimTrailingEmptyBlocksJson } from './trailingEmptyBlocks.js';

describe('trimTrailingEmptyBlocksJson', () => {
    it('removes trailing empty and whitespace-only paragraphs', () => {
        const doc = {
            type: 'doc' as const,
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'First block' }] },
                { type: 'paragraph' },
                { type: 'paragraph', content: [{ type: 'text', text: '   ' }] }
            ]
        };

        const trimmed = trimTrailingEmptyBlocksJson(doc);
        expect(trimmed.content).toHaveLength(1);
    });

    it('keeps a single empty paragraph when the whole document is empty', () => {
        const doc = {
            type: 'doc' as const,
            content: [{ type: 'paragraph' }, { type: 'paragraph' }]
        };

        const trimmed = trimTrailingEmptyBlocksJson(doc);
        expect(trimmed.content).toHaveLength(1);
    });

    it('preserves non-empty blocks and empty paragraphs in the middle', () => {
        const doc = {
            type: 'doc' as const,
            content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Top' }] },
                { type: 'paragraph' },
                { type: 'paragraph', content: [{ type: 'text', text: 'Bottom' }] },
                { type: 'paragraph' }
            ]
        };

        const trimmed = trimTrailingEmptyBlocksJson(doc);
        expect(trimmed.content).toHaveLength(3);
    });
});
