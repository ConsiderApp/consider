import { describe, expect, it } from 'vitest';
import {
    extractEntityLinks,
    extractMentionedUserIds,
    factoryResetSchema,
    resetWorkspaceSchema,
    setupInitSchema
} from './schemas.js';

describe('shared schemas & helpers', () => {
    it('normalizes email and issue prefix on setupInitSchema', () => {
        const parsed = setupInitSchema.parse({
            instanceName: 'Consider HQ',
            defaultLocale: 'ko',
            workspaceName: 'Engineering',
            issuePrefix: 'con',
            adminName: 'Admin',
            adminEmail: '  ADMIN@Example.COM ',
            adminPassword: 'strong-password-123'
        });

        expect(parsed.issuePrefix).toBe('CON');
        expect(parsed.adminEmail).toBe('admin@example.com');
    });

    it('extracts unique doc and issue links from ProseMirror JSON', () => {
        const doc = {
            type: 'doc',
            content: [
                { type: 'issueEmbed', attrs: { issueId: 'issue-1' } },
                { type: 'issueEmbed', attrs: { issueId: 'issue-1' } },
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: 'entityMention',
                            attrs: { entityType: 'doc', entityId: 'doc-9', label: 'PRD' }
                        },
                        {
                            type: 'entityMention',
                            attrs: { entityType: 'user', entityId: 'user-1', label: 'Kim' }
                        }
                    ]
                }
            ]
        };

        expect(extractEntityLinks(doc)).toEqual([
            { targetType: 'issue', targetId: 'issue-1', linkKind: 'embed' },
            { targetType: 'doc', targetId: 'doc-9', linkKind: 'mention' }
        ]);
        expect(extractMentionedUserIds(doc)).toEqual(['user-1']);
    });

    it('validates resetWorkspaceSchema and factoryResetSchema confirmation inputs', () => {
        expect(
            resetWorkspaceSchema.parse({ password: 'secret-password', confirmName: '  Core  ' })
        ).toEqual({ password: 'secret-password', confirmName: 'Core' });
        expect(() =>
            factoryResetSchema.parse({ password: 'secret-password', confirmPhrase: 'reset' })
        ).toThrow();
        expect(
            factoryResetSchema.parse({ password: 'secret-password', confirmPhrase: 'RESET' })
        ).toEqual({ password: 'secret-password', confirmPhrase: 'RESET' });
    });
});
