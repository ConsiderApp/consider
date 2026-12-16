import { describe, expect, it } from 'vitest';
import { extractEntityLinks, extractMentionedUserIds, setupInitSchema } from './schemas.js';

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
});
