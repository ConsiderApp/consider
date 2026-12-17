import { describe, expect, it } from 'vitest';
import { parseExternalHttpUrl } from './LinkNodes.js';

describe('parseExternalHttpUrl', () => {
    it('parses valid http and https URLs into host and concise label', () => {
        expect(parseExternalHttpUrl('https://www.github.com/ConsiderApp/consider')).toEqual({
            url: 'https://www.github.com/ConsiderApp/consider',
            host: 'github.com',
            label: 'github.com/ConsiderApp/consider'
        });
    });

    it('rejects non-http protocols, whitespace sentences, and invalid URLs', () => {
        expect(parseExternalHttpUrl('javascript:alert(1)')).toBeNull();
        expect(parseExternalHttpUrl('https://example.com with extra text')).toBeNull();
        expect(parseExternalHttpUrl('not-a-url')).toBeNull();
    });
});
