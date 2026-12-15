import { extractPlainText } from '@consider/shared';
import { eq } from 'drizzle-orm';
import { db, sqlClient } from './client.js';
import { runMigrations } from './migrate.js';
import {
    cycles,
    documents,
    instanceSettings,
    issueLabels,
    issues,
    labels,
    users,
    workspaceMembers,
    workspaces
} from './schema.js';
import { hashPassword } from '../lib/crypto.js';
import { syncEntityLinks } from '../services/doc-links.js';

// 신규 사용자·기여자가 10초 만에 문서↔이슈 통합 기능을 체험할 수 있는 멱등 데모 시드 스크립트
async function seed(): Promise<void> {
    await runMigrations();

    const [settings] = await db
        .select()
        .from(instanceSettings)
        .where(eq(instanceSettings.id, 1))
        .limit(1);

    if (settings?.setupCompleted) {
        console.log('[seed] instance is already initialized; skipping demo seed.');
        await sqlClient.end();
        return;
    }

    const passwordHash = await hashPassword('consider1234');
    const now = new Date();
    const twoWeeksLater = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);

    await db.transaction(async (tx) => {
        await tx
            .update(instanceSettings)
            .set({
                instanceName: 'Consider Demo',
                defaultLocale: 'ko',
                setupCompleted: true,
                updatedAt: now
            })
            .where(eq(instanceSettings.id, 1));

        const [owner] = await tx
            .insert(users)
            .values({
                email: 'demo@consider.local',
                passwordHash,
                name: 'Alex Kim',
                locale: 'ko',
                mustChangePassword: false
            })
            .returning();

        const [ws] = await tx
            .insert(workspaces)
            .values({
                name: 'Product Engineering',
                slug: 'product-engineering',
                issuePrefix: 'CON',
                nextIssueNumber: 4
            })
            .returning();

        await tx.insert(workspaceMembers).values({
            workspaceId: ws!.id,
            userId: owner!.id,
            role: 'owner'
        });

        const [cycle] = await tx
            .insert(cycles)
            .values({
                workspaceId: ws!.id,
                name: 'Cycle 1',
                startsAt: now,
                endsAt: twoWeeksLater
            })
            .returning();

        const createdLabels = await tx
            .insert(labels)
            .values([
                { workspaceId: ws!.id, name: 'Feature', color: '#3B82F6' },
                { workspaceId: ws!.id, name: 'Bug', color: '#E5484D' },
                { workspaceId: ws!.id, name: 'Docs', color: '#4CC38A' }
            ])
            .returning();

        const [issue1] = await tx
            .insert(issues)
            .values({
                workspaceId: ws!.id,
                number: 1,
                title: 'Block editor slash command & Korean IME guard',
                status: 'done',
                priority: 3,
                assigneeId: owner!.id,
                cycleId: cycle!.id,
                sortOrder: 1000,
                createdBy: owner!.id
            })
            .returning();

        const [issue2] = await tx
            .insert(issues)
            .values({
                workspaceId: ws!.id,
                number: 2,
                title: 'Live issue embed cards inside documents',
                status: 'in_progress',
                priority: 3,
                assigneeId: owner!.id,
                cycleId: cycle!.id,
                sortOrder: 2000,
                createdBy: owner!.id
            })
            .returning();

        const [issue3] = await tx
            .insert(issues)
            .values({
                workspaceId: ws!.id,
                parentIssueId: issue2!.id,
                number: 3,
                title: 'Sync entity_links backlinks on document save',
                status: 'done',
                priority: 2,
                assigneeId: owner!.id,
                cycleId: cycle!.id,
                sortOrder: 1000,
                createdBy: owner!.id
            })
            .returning();

        const [issue4] = await tx
            .insert(issues)
            .values({
                workspaceId: ws!.id,
                number: 4,
                title: 'ARM64 Docker image release automation',
                status: 'todo',
                priority: 2,
                cycleId: cycle!.id,
                sortOrder: 3000,
                createdBy: owner!.id
            })
            .returning();

        await tx.insert(issueLabels).values([
            { issueId: issue1!.id, labelId: createdLabels[0]!.id },
            { issueId: issue2!.id, labelId: createdLabels[0]!.id },
            { issueId: issue3!.id, labelId: createdLabels[2]!.id },
            { issueId: issue4!.id, labelId: createdLabels[0]!.id }
        ]);

        const specContent = {
            type: 'doc',
            content: [
                {
                    type: 'heading',
                    attrs: { level: 2 },
                    content: [{ type: 'text', text: 'Overview' }]
                },
                {
                    type: 'paragraph',
                    content: [
                        {
                            type: 'text',
                            text: 'Consider connects specifications directly to live issues. Click the embedded card below or type /issue to create a new tracked item.'
                        }
                    ]
                },
                {
                    type: 'issueEmbed',
                    attrs: { issueId: issue2!.id }
                },
                {
                    type: 'paragraph',
                    content: [
                        { type: 'text', text: 'Completed milestone: ' },
                        {
                            type: 'entityMention',
                            attrs: { entityType: 'issue', entityId: issue1!.id, label: 'CON-1' }
                        }
                    ]
                }
            ]
        };

        const [productCategory] = await tx
            .insert(documents)
            .values({
                workspaceId: ws!.id,
                parentId: null,
                title: 'Product Specs',
                contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
                searchText: '',
                position: 1000,
                createdBy: owner!.id,
                updatedBy: owner!.id
            })
            .returning();

        const [specDoc] = await tx
            .insert(documents)
            .values({
                workspaceId: ws!.id,
                parentId: productCategory!.id,
                title: 'Welcome to Consider',
                contentJson: specContent,
                searchText: extractPlainText(specContent),
                position: 1000,
                createdBy: owner!.id,
                updatedBy: owner!.id
            })
            .returning();

        await syncEntityLinks(tx, ws!.id, 'doc', specDoc!.id, specContent);
    });

    console.log('[seed] demo workspace created!');
    console.log('[seed] login: demo@consider.local / consider1234');
    await sqlClient.end();
}

seed().catch(async (err) => {
    console.error('[seed] failed:', err);
    await sqlClient.end();
    process.exit(1);
});
