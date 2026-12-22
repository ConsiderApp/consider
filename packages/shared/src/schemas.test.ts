import { describe, expect, it } from 'vitest';
import {
    createDocumentSchema,
    proseMirrorDocSchema,
    restoreDocumentVersionSchema,
    updateDocumentSchema
} from './documents.js';
import {
    acceptInviteSchema,
    createAuthTokenSchema,
    DEFAULT_MEMBER_PERMISSIONS,
    docLiveUpdateSchema,
    extractEntityLinks,
    extractMentionedUserIds,
    factoryResetSchema,
    resetWorkspaceSchema,
    resolveMemberPermissions,
    setupInitSchema,
    updateInstanceSettingsSchema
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

    it('validates Zod v4 ProseMirror, document, live update and instance settings schemas', () => {
        const doc = proseMirrorDocSchema.parse({
            type: 'doc',
            content: [
                {
                    type: 'paragraph',
                    attrs: { textAlign: 'left' },
                    content: [{ type: 'text', text: 'hello' }]
                }
            ],
            extraMeta: true
        });
        expect(doc.type).toBe('doc');
        expect((doc as Record<string, unknown>).extraMeta).toBe(true);
        expect(() => proseMirrorDocSchema.parse({ type: 'paragraph' })).toThrow();

        const created = createDocumentSchema.parse({
            parentId: '11111111-2222-4333-8444-555555555555',
            title: 'Spec',
            contentJson: doc
        });
        expect(created.title).toBe('Spec');
        expect(() => createDocumentSchema.parse({ parentId: 'not-a-uuid' })).toThrow();

        const updated = updateDocumentSchema.parse({
            version: 2,
            title: 'Spec v2',
            contentJson: doc,
            createVersionSnapshot: true,
            versionWindowSec: 60
        });
        expect(updated.version).toBe(2);
        expect(() => updateDocumentSchema.parse({ version: 0 })).toThrow();

        expect(restoreDocumentVersionSchema.parse({ expectedRevision: 3 })).toEqual({
            expectedRevision: 3
        });
        expect(
            docLiveUpdateSchema.parse({ title: 'Live', contentJson: doc, cursorX: 10, cursorY: 20 })
                .title
        ).toBe('Live');
        expect(updateInstanceSettingsSchema.parse({ maxUploadMb: 20 })).toEqual({
            maxUploadMb: 20
        });
        expect(() => updateInstanceSettingsSchema.parse({ maxUploadMb: 0 })).toThrow();
        expect(() => updateInstanceSettingsSchema.parse({ maxUploadMb: 101 })).toThrow();
    });

    it('validates custom invite link options and short custom slugs on acceptInviteSchema', () => {
        const parsed = createAuthTokenSchema.parse({
            kind: 'invite',
            workspaceId: '11111111-2222-4333-8444-555555555555',
            role: 'admin',
            expiresInHours: 24 * 90,
            customCode: '  Team-2026  ',
            maxUses: null
        });
        expect(parsed.customCode).toBe('team-2026');
        expect(parsed.maxUses).toBeNull();
        expect(parsed.expiresInHours).toBe(24 * 90);

        expect(() =>
            createAuthTokenSchema.parse({
                kind: 'invite',
                customCode: 'ab'
            })
        ).toThrow();
        expect(() =>
            createAuthTokenSchema.parse({
                kind: 'invite',
                customCode: 'bad code!'
            })
        ).toThrow();
        expect(() =>
            createAuthTokenSchema.parse({
                kind: 'invite',
                maxUses: 0
            })
        ).toThrow();

        const accepted = acceptInviteSchema.parse({
            token: 'team-2026',
            name: 'New Member',
            email: 'new@example.com',
            password: 'strong-password-123'
        });
        expect(accepted.token).toBe('team-2026');
    });

    it('resolves workspace member permissions with admin full-access override', () => {
        expect(resolveMemberPermissions('owner', { docView: false, issueView: false })).toEqual(
            DEFAULT_MEMBER_PERMISSIONS
        );
        expect(resolveMemberPermissions('admin', { docEdit: false })).toEqual(
            DEFAULT_MEMBER_PERMISSIONS
        );
        expect(resolveMemberPermissions('member', { docCreate: false, issueDelete: false })).toEqual(
            {
                ...DEFAULT_MEMBER_PERMISSIONS,
                docCreate: false,
                issueDelete: false
            }
        );
        expect(resolveMemberPermissions('member', null)).toEqual(DEFAULT_MEMBER_PERMISSIONS);
    });
});
