import { describe, expect, it } from 'vitest';
import { parseVideoSource } from './VideoNode.js';

describe('parseVideoSource', () => {
    it('normalizes YouTube and Vimeo URLs into safe embed URLs', () => {
        expect(parseVideoSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
            kind: 'embed',
            url: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
        });
        expect(parseVideoSource('https://youtu.be/dQw4w9WgXcQ')).toEqual({
            kind: 'embed',
            url: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
        });
        expect(parseVideoSource('https://vimeo.com/12345678')).toEqual({
            kind: 'embed',
            url: 'https://player.vimeo.com/video/12345678'
        });
    });

    it('accepts direct https video URLs and rejects dangerous protocols', () => {
        expect(parseVideoSource('https://cdn.example.com/demo.mp4')).toEqual({
            kind: 'direct',
            url: 'https://cdn.example.com/demo.mp4'
        });
        expect(parseVideoSource('javascript:alert(1)')).toBeNull();
        expect(parseVideoSource('data:text/html,<script>alert(1)</script>')).toBeNull();
    });
});
