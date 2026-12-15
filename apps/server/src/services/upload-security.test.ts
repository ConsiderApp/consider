import { ERROR_CODES } from '@consider/shared';
import { describe, expect, it } from 'vitest';
import { validateUploadedFile } from './upload-security.js';

describe('upload security validator', () => {
    it('accepts valid PNG magic bytes', () => {
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        const res = validateUploadedFile(pngHeader, 'image/png', 'diagram.png');
        expect(res.mimeType).toBe('image/png');
        expect(res.safeOriginalName).toBe('diagram.png');
    });

    it('rejects SVG and spoofed HTML payloads', () => {
        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        expect(() => validateUploadedFile(svg, 'image/svg+xml', 'icon.svg')).toThrow(
            ERROR_CODES.UPLOAD_INVALID_TYPE
        );
        expect(() => validateUploadedFile(svg, 'text/plain', 'notes.txt')).toThrow(
            ERROR_CODES.UPLOAD_INVALID_TYPE
        );
    });

    it('accepts clean UTF-8 markdown files', () => {
        const md = Buffer.from('# Design Doc\n\n- Item 1\n', 'utf8');
        const res = validateUploadedFile(md, 'text/markdown', 'spec.md');
        expect(res.mimeType).toBe('text/markdown');
    });
});
