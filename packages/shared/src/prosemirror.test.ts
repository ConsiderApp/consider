import { describe, expect, it } from 'vitest';
import {
    extractAttachmentIds,
    extractPlainText,
    markdownToProsemirror,
    prosemirrorToMarkdown
} from './prosemirror.js';

describe('prosemirror helpers', () => {
    it('extracts plain text and upload attachment IDs', () => {
        const uploadId = '11111111-2222-3333-4444-555555555555';
        const doc = {
            type: 'doc' as const,
            content: [
                { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '설계 개요' }] },
                {
                    type: 'paragraph',
                    content: [{ type: 'text', text: 'Consider 통합 에디터' }]
                },
                {
                    type: 'image',
                    attrs: { src: `/api/v1/uploads/${uploadId}`, alt: 'diagram' }
                }
            ]
        };

        expect(extractPlainText(doc)).toBe('설계 개요\nConsider 통합 에디터');
        expect([...extractAttachmentIds(doc)]).toEqual([uploadId]);
    });

    it('round-trips core Markdown blocks cleanly', () => {
        const md = [
            '# Spec Title',
            '',
            '## Goals',
            '',
            '- [x] Block editor',
            '- [ ] Issue tracker',
            '',
            '```ts',
            'const x = 1;',
            '```'
        ].join('\n');

        const { inferredTitle, doc } = markdownToProsemirror(md);
        expect(inferredTitle).toBe('Spec Title');

        const exported = prosemirrorToMarkdown(inferredTitle ?? '', doc);
        expect(exported).toContain('# Spec Title');
        expect(exported).toContain('## Goals');
        expect(exported).toContain('- [x] Block editor');
        expect(exported).toContain('```ts\nconst x = 1;\n```');
    });

    it('strips dangerous javascript: and data: URLs during Markdown import', () => {
        const md = [
            'Click [evil](javascript:alert(1)) or [safe](https://example.com)',
            '',
            '![xss](javascript:alert(1))',
            '',
            '![ok](https://example.com/pic.png)'
        ].join('\n');

        const { doc } = markdownToProsemirror(md);
        const serialized = JSON.stringify(doc);
        expect(serialized).not.toContain('javascript:');
        expect(serialized).toContain('https://example.com');
        expect(serialized).toContain('https://example.com/pic.png');
    });
});
