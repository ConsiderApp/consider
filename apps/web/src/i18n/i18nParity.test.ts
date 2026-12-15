import { ERROR_CODES } from '@consider/shared';
import { describe, expect, it } from 'vitest';
import en from '../i18n/locales/en.json';
import ko from '../i18n/locales/ko.json';

describe('i18n locales', () => {
    it('defines translations for every shared error code in en and ko', () => {
        for (const code of Object.values(ERROR_CODES)) {
            expect(en.errors[code]).toBeTruthy();
            expect(ko.errors[code]).toBeTruthy();
        }
    });
});
