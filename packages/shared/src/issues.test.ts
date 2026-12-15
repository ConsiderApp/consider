import { describe, expect, it } from 'vitest';
import { createIssueSchema, createLabelSchema } from './issues.js';

describe('issue & label schemas', () => {
    it('applies defaults on createIssueSchema', () => {
        const parsed = createIssueSchema.parse({ title: '  Fix IME slash trigger  ' });
        expect(parsed.title).toBe('Fix IME slash trigger');
        expect(parsed.status).toBe('todo');
        expect(parsed.priority).toBe(0);
    });

    it('validates label hex color strictly', () => {
        expect(createLabelSchema.parse({ name: 'Bug', color: '#E5484D' }).color).toBe('#E5484D');
        expect(() => createLabelSchema.parse({ name: 'Bad', color: 'red' })).toThrow();
    });
});
