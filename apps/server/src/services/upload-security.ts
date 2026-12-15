import { ERROR_CODES } from '@consider/shared';
import { AppError } from '../middleware/error-handler.js';

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export const ALLOWED_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif'
]);

const ALLOWED_TEXT_MIMES = new Set(['text/plain', 'text/markdown']);
const ALLOWED_BINARY_MIMES = new Set(['application/pdf', 'application/zip']);

const DANGEROUS_TEXT_SNIPPET = /<\s*(svg|script|html|iframe|object|embed)\b|<!doctype\s+html/i;

function detectBinaryMime(buf: Buffer): string | null {
    if (buf.length >= 8) {
        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (
            buf[0] === 0x89 &&
            buf[1] === 0x50 &&
            buf[2] === 0x4e &&
            buf[3] === 0x47 &&
            buf[4] === 0x0d &&
            buf[5] === 0x0a &&
            buf[6] === 0x1a &&
            buf[7] === 0x0a
        ) {
            return 'image/png';
        }
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (
        buf.length >= 6 &&
        (buf.subarray(0, 6).toString('ascii') === 'GIF87a' ||
            buf.subarray(0, 6).toString('ascii') === 'GIF89a')
    ) {
        return 'image/gif';
    }
    if (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        return 'image/webp';
    }
    if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
        return 'application/pdf';
    }
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05)) {
        return 'application/zip';
    }
    return null;
}

// MIME 화이트리스트 + 매직 바이트 검증 (SVG/HTML/JS 실행 가능 파일 차단)
export function validateUploadedFile(
    buffer: Buffer,
    declaredMime: string,
    originalName: string
): { mimeType: string; safeOriginalName: string } {
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
        throw new AppError(400, ERROR_CODES.VALIDATION, { maxBytes: MAX_UPLOAD_BYTES });
    }

    const normalizedMime = declaredMime.split(';')[0]?.trim().toLowerCase() ?? '';
    const ext = originalName.split('.').pop()?.toLowerCase() ?? '';

    if (ext === 'svg' || ext === 'html' || ext === 'htm' || ext === 'js' || ext === 'mjs') {
        throw new AppError(400, ERROR_CODES.UPLOAD_INVALID_TYPE);
    }

    const detected = detectBinaryMime(buffer);
    if (detected) {
        if (ALLOWED_IMAGE_MIMES.has(detected) || ALLOWED_BINARY_MIMES.has(detected)) {
            return {
                mimeType: detected,
                safeOriginalName: sanitizeFilename(originalName)
            };
        }
    }

    if (
        ALLOWED_TEXT_MIMES.has(normalizedMime) ||
        ext === 'md' ||
        ext === 'markdown' ||
        ext === 'txt'
    ) {
        // 널 바이트나 HTML/SVG 마크업이 포함된 위장 텍스트 차단
        if (buffer.includes(0)) {
            throw new AppError(400, ERROR_CODES.UPLOAD_INVALID_TYPE);
        }
        const head = buffer.subarray(0, 2048).toString('utf8');
        if (DANGEROUS_TEXT_SNIPPET.test(head)) {
            throw new AppError(400, ERROR_CODES.UPLOAD_INVALID_TYPE);
        }
        return {
            mimeType: ext === 'md' || ext === 'markdown' ? 'text/markdown' : 'text/plain',
            safeOriginalName: sanitizeFilename(originalName)
        };
    }

    throw new AppError(400, ERROR_CODES.UPLOAD_INVALID_TYPE);
}

export function sanitizeFilename(name: string): string {
    const base = name.replace(/[/\\]/g, '_').replace(/[^\w.\-\uAC00-\uD7A3 ]/g, '').trim();
    return (base || 'file').slice(0, 120);
}
