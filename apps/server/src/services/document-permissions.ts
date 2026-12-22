import {
    ERROR_CODES,
    type DocumentAccessLevel,
    type DocumentDefaultAccess,
    type WorkspaceRole
} from '@consider/shared';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { documentPermissions, documents } from '../db/schema.js';
import { AppError } from '../middleware/error-handler.js';

export interface DocumentAclNode {
    id: string;
    parentId: string | null;
    defaultAccess: DocumentDefaultAccess;
}

const ACCESS_RANK: Record<DocumentAccessLevel, number> = {
    none: 0,
    view: 1,
    edit: 2,
    manage: 3
};

export function hasAtLeastAccess(
    actual: DocumentAccessLevel,
    required: DocumentAccessLevel
): boolean {
    return ACCESS_RANK[actual] >= ACCESS_RANK[required];
}

function normalizeDefaultAccess(raw: string | null | undefined): DocumentDefaultAccess {
    if (raw === 'none' || raw === 'view' || raw === 'edit' || raw === 'inherit') {
        return raw;
    }
    return 'inherit';
}

function normalizeAccessLevel(raw: string | null | undefined): DocumentAccessLevel {
    if (raw === 'none' || raw === 'view' || raw === 'edit' || raw === 'manage') {
        return raw;
    }
    return 'none';
}

// 문서 → 상위 문서 → 루트 카테고리 순으로 개별 권한과 기본 권한을 상속 계산
export function computeDocumentAccess(
    docId: string,
    docsById: ReadonlyMap<string, DocumentAclNode>,
    userOverrides: ReadonlyMap<string, DocumentAccessLevel>,
    workspaceRole: WorkspaceRole
): DocumentAccessLevel {
    if (workspaceRole === 'owner' || workspaceRole === 'admin') {
        return 'manage';
    }

    const visited = new Set<string>();
    let currentId: string | null = docId;

    while (currentId && !visited.has(currentId)) {
        visited.add(currentId);

        const explicit = userOverrides.get(currentId);
        if (explicit) {
            return explicit;
        }

        const node = docsById.get(currentId);
        if (!node) {
            break;
        }
        if (node.defaultAccess !== 'inherit') {
            return node.defaultAccess;
        }
        currentId = node.parentId;
    }

    return 'edit';
}

export async function loadWorkspaceDocumentAccess(
    workspaceId: string,
    userId: string,
    workspaceRole: WorkspaceRole
): Promise<{
    docsById: Map<string, DocumentAclNode>;
    restrictedIds: Set<string>;
    getAccess: (docId: string) => DocumentAccessLevel;
}> {
    const [docRows, userPermRows, allOverrideDocRows] = await Promise.all([
        db
            .select({
                id: documents.id,
                parentId: documents.parentId,
                defaultAccess: documents.defaultAccess
            })
            .from(documents)
            .where(eq(documents.workspaceId, workspaceId)),
        workspaceRole === 'owner' || workspaceRole === 'admin'
            ? Promise.resolve([])
            : db
                  .select({
                      documentId: documentPermissions.documentId,
                      access: documentPermissions.access
                  })
                  .from(documentPermissions)
                  .where(
                      and(
                          eq(documentPermissions.workspaceId, workspaceId),
                          eq(documentPermissions.userId, userId)
                      )
                  ),
        db
            .selectDistinct({ documentId: documentPermissions.documentId })
            .from(documentPermissions)
            .where(eq(documentPermissions.workspaceId, workspaceId))
    ]);

    const docsById = new Map<string, DocumentAclNode>();
    const restrictedIds = new Set<string>(allOverrideDocRows.map((row) => row.documentId));

    for (const row of docRows) {
        const defaultAccess = normalizeDefaultAccess(row.defaultAccess);
        docsById.set(row.id, {
            id: row.id,
            parentId: row.parentId,
            defaultAccess
        });
        if (defaultAccess !== 'inherit') {
            restrictedIds.add(row.id);
        }
    }

    const userOverrides = new Map<string, DocumentAccessLevel>();
    for (const row of userPermRows) {
        userOverrides.set(row.documentId, normalizeAccessLevel(row.access));
    }

    const cache = new Map<string, DocumentAccessLevel>();
    const getAccess = (docId: string): DocumentAccessLevel => {
        const cached = cache.get(docId);
        if (cached) return cached;
        const resolved = computeDocumentAccess(docId, docsById, userOverrides, workspaceRole);
        cache.set(docId, resolved);
        return resolved;
    };

    return { docsById, restrictedIds, getAccess };
}

export async function requireDocumentAccess(
    workspaceId: string,
    docId: string,
    userId: string,
    workspaceRole: WorkspaceRole,
    required: DocumentAccessLevel
): Promise<DocumentAccessLevel> {
    if (workspaceRole === 'owner' || workspaceRole === 'admin') {
        return 'manage';
    }
    const { getAccess } = await loadWorkspaceDocumentAccess(workspaceId, userId, workspaceRole);
    const actual = getAccess(docId);
    if (!hasAtLeastAccess(actual, required)) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }
    return actual;
}
