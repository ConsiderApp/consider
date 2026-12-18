import { extractEntityLinks } from '@consider/shared';
import { and, eq } from 'drizzle-orm';
import type { db } from '../db/client.js';
import { entityLinks } from '../db/schema.js';

type DbOrTx = Pick<typeof db, 'delete' | 'insert'>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 문서/이슈 저장 트랜잭션 내에서 ProseMirror JSON 기반 역링크 테이블 동기화
export async function syncEntityLinks(
    executor: DbOrTx,
    workspaceId: string,
    sourceType: 'doc' | 'issue',
    sourceId: string,
    contentJson: unknown
): Promise<void> {
    const extracted = extractEntityLinks(contentJson).filter((link) => UUID_RE.test(link.targetId));

    await executor
        .delete(entityLinks)
        .where(
            and(
                eq(entityLinks.workspaceId, workspaceId),
                eq(entityLinks.sourceType, sourceType),
                eq(entityLinks.sourceId, sourceId)
            )
        );

    if (extracted.length === 0) {
        return;
    }

    await executor.insert(entityLinks).values(
        extracted.map((link) => ({
            workspaceId,
            sourceType,
            sourceId,
            targetType: link.targetType,
            targetId: link.targetId,
            linkKind: link.linkKind
        }))
    );
}
