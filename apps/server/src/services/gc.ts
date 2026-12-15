import { extractAttachmentIds } from '@consider/shared';
import { inArray, lt } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { attachments, authTokens, comments, documents, issues, sessions } from '../db/schema.js';
import { deleteUploadedFile } from './storage.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// 휴지통 만료 문서 영구 삭제 + 24시간 유예 경과 고아 첨부파일 정리 + 만료 세션/토큰 청소
export async function runMaintenanceCycle(): Promise<{
    purgedDocs: number;
    purgedAttachments: number;
}> {
    const now = Date.now();
    const trashCutoff = new Date(now - config.trashRetentionDays * ONE_DAY_MS);
    const orphanCutoff = new Date(now - ONE_DAY_MS);

    const purgedDocRows = await db
        .delete(documents)
        .where(lt(documents.deletedAt, trashCutoff))
        .returning({ id: documents.id });

    // 만료 세션 및 7일 지난 만료 토큰 정리
    await db.delete(sessions).where(lt(sessions.expiresAt, new Date(now)));
    await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date(now - 7 * ONE_DAY_MS)));

    const oldAttachments = await db
        .select({ id: attachments.id, storageKey: attachments.storageKey })
        .from(attachments)
        .where(lt(attachments.createdAt, orphanCutoff));

    let purgedAttachments = 0;

    if (oldAttachments.length > 0) {
        const referenced = new Set<string>();

        const [docContents, issueContents, commentContents] = await Promise.all([
            db.select({ json: documents.contentJson }).from(documents),
            db.select({ json: issues.descriptionJson }).from(issues),
            db.select({ json: comments.bodyJson }).from(comments)
        ]);

        for (const row of [...docContents, ...issueContents, ...commentContents]) {
            for (const id of extractAttachmentIds(row.json)) {
                referenced.add(id);
            }
        }

        const orphans = oldAttachments.filter((a) => !referenced.has(a.id.toLowerCase()));
        if (orphans.length > 0) {
            await db
                .delete(attachments)
                .where(inArray(attachments.id, orphans.map((o) => o.id)));

            await Promise.all(orphans.map((o) => deleteUploadedFile(o.storageKey)));
            purgedAttachments = orphans.length;
        }
    }

    return {
        purgedDocs: purgedDocRows.length,
        purgedAttachments
    };
}

export function startMaintenanceScheduler(): () => void {
    // shortcut: 단일 인스턴스 전제 인프로세스 스케줄러, 수평 확장 시 DB 락으로 전환
    const timer = setInterval(() => {
        runMaintenanceCycle().catch((err) => {
            console.error('[consider] maintenance cycle error:', err);
        });
    }, ONE_DAY_MS);

    timer.unref();
    return () => clearInterval(timer);
}
