import { ERROR_CODES } from '@consider/shared';
import { describe, expect, it } from 'vitest';
import { buildContentDisposition, validateUploadedFile } from './upload-security.js';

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

    it('encodes Korean filenames into ByteString-safe RFC 5987 Content-Disposition headers', () => {
        const header = buildContentDisposition('inline', '다운로드.png');
        for (let i = 0; i < header.length; i++) {
            expect(header.charCodeAt(i)).toBeLessThanOrEqual(127);
        }
        expect(header).toContain('inline; filename="file.png"');
        expect(header).toContain("filename*=UTF-8''%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C.png");
    });

    it('rejects files exceeding the configured maxBytes limit with UPLOAD_TOO_LARGE', () => {
        const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
        expect(() => validateUploadedFile(pngHeader, 'image/png', 'big.png', 5)).toThrow(
            ERROR_CODES.UPLOAD_TOO_LARGE
        );
    });
});
