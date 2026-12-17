import { createHash } from 'node:crypto';
import { extractPlainText } from '@consider/shared';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type { db } from '../db/client.js';
import { documentVersions } from '../db/schema.js';

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface VersionPolicyConfig {
    windowMs: number;
    significantChangeChars: number;
    maxVersionsPerDoc: number | null;
    retentionDays: number | null;
}

export const DEFAULT_VERSION_POLICY: VersionPolicyConfig = {
    windowMs: 60_000,
    significantChangeChars: 300,
    maxVersionsPerDoc: null,
    retentionDays: null
};

export type VersionDecisionReason =
    | 'unchanged'
    | 'initial'
    | 'explicit'
    | 'editor_changed'
    | 'window_elapsed'
    | 'significant_change'
    | 'within_window';

export interface LatestVersionMeta {
    versionNumber: number;
    contentHash: string;
    editedBy: string | null;
    createdAtMs: number;
    plainLength: number;
}

export interface VersionDecisionInput {
    latest: LatestVersionMeta | null;
    nextContentHash: string;
    nextPlainLength: number;
    actorId: string | null;
    nowMs: number;
    forceSnapshot?: boolean;
    policy?: Partial<VersionPolicyConfig>;
}

export interface VersionDecision {
    shouldCreate: boolean;
    reason: VersionDecisionReason;
}

// 키 순서에 무관한 결정론적 직렬화로 동일 본문 중복 저장·버전 생성 방지
function canonicalStringify(value: unknown): string {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
}

export function computeDocumentContentHash(title: string, contentJson: unknown): string {
    return createHash('sha256')
        .update(canonicalStringify({ title, contentJson }))
        .digest('hex');
}

export function shouldCreateVersionSnapshot(input: VersionDecisionInput): VersionDecision {
    const policy: VersionPolicyConfig = {
        ...DEFAULT_VERSION_POLICY,
        ...input.policy
    };

    if (input.latest && input.latest.contentHash === input.nextContentHash) {
        return { shouldCreate: false, reason: 'unchanged' };
    }
    if (!input.latest) {
        return { shouldCreate: true, reason: 'initial' };
    }
    if (input.forceSnapshot) {
        return { shouldCreate: true, reason: 'explicit' };
    }
    if (input.latest.editedBy !== input.actorId) {
        return { shouldCreate: true, reason: 'editor_changed' };
    }
    if (input.nowMs - input.latest.createdAtMs >= policy.windowMs) {
        return { shouldCreate: true, reason: 'window_elapsed' };
    }
    if (Math.abs(input.nextPlainLength - input.latest.plainLength) >= policy.significantChangeChars) {
        return { shouldCreate: true, reason: 'significant_change' };
    }
    return { shouldCreate: false, reason: 'within_window' };
}

// 추후 워크스페이스별 버전 보관 개수/기간 정책 활성화 시 자동 정리 훅
export async function pruneDocumentVersions(
    tx: DbTx,
    documentId: string,
    policy: VersionPolicyConfig
): Promise<void> {
    if (policy.maxVersionsPerDoc !== null && policy.maxVersionsPerDoc > 0) {
        const overflow = await tx
            .select({ id: documentVersions.id })
            .from(documentVersions)
            .where(eq(documentVersions.documentId, documentId))
            .orderBy(desc(documentVersions.versionNumber))
            .offset(policy.maxVersionsPerDoc);

        if (overflow.length > 0) {
            await tx.delete(documentVersions).where(
                inArray(
                    documentVersions.id,
                    overflow.map((row) => row.id)
                )
            );
        }
    }

    if (policy.retentionDays !== null && policy.retentionDays > 0) {
        const cutoff = new Date(Date.now() - policy.retentionDays * 24 * 60 * 60 * 1000);
        const [latest] = await tx
            .select({ id: documentVersions.id })
            .from(documentVersions)
            .where(eq(documentVersions.documentId, documentId))
            .orderBy(desc(documentVersions.versionNumber))
            .limit(1);

        const expired = await tx
            .select({ id: documentVersions.id })
            .from(documentVersions)
            .where(and(eq(documentVersions.documentId, documentId), lt(documentVersions.createdAt, cutoff)));

        const deletable = expired
            .map((row) => row.id)
            .filter((id) => !latest || id !== latest.id);

        if (deletable.length > 0) {
            await tx.delete(documentVersions).where(inArray(documentVersions.id, deletable));
        }
    }
}

export async function recordDocumentVersion(
    tx: DbTx,
    params: {
        workspaceId: string;
        documentId: string;
        title: string;
        contentJson: unknown;
        editedBy: string | null;
        restoredFromVersion?: number | null;
        policy?: Partial<VersionPolicyConfig>;
    }
): Promise<{ id: string; versionNumber: number }> {
    const [latest] = await tx
        .select({ versionNumber: documentVersions.versionNumber })
        .from(documentVersions)
        .where(eq(documentVersions.documentId, params.documentId))
        .orderBy(desc(documentVersions.versionNumber))
        .limit(1);

    const nextVersionNumber = (latest?.versionNumber ?? 0) + 1;
    const contentHash = computeDocumentContentHash(params.title, params.contentJson);

    const [inserted] = await tx
        .insert(documentVersions)
        .values({
            workspaceId: params.workspaceId,
            documentId: params.documentId,
            versionNumber: nextVersionNumber,
            title: params.title,
            contentJson: params.contentJson,
            contentHash,
            editedBy: params.editedBy,
            restoredFromVersion: params.restoredFromVersion ?? null
        })
        .returning({
            id: documentVersions.id,
            versionNumber: documentVersions.versionNumber
        });

    const mergedPolicy: VersionPolicyConfig = {
        ...DEFAULT_VERSION_POLICY,
        ...params.policy
    };
    await pruneDocumentVersions(tx, params.documentId, mergedPolicy);

    return inserted!;
}

export async function maybeRecordVersionOnSave(
    tx: DbTx,
    params: {
        workspaceId: string;
        documentId: string;
        previousTitle: string;
        previousContentJson: unknown;
        previousEditedBy: string | null;
        nextTitle: string;
        nextContentJson: unknown;
        actorId: string | null;
        forceSnapshot?: boolean;
        windowSec?: number;
        policy?: Partial<VersionPolicyConfig>;
    }
): Promise<{ created: boolean; versionNumber: number; reason: VersionDecisionReason }> {
    const [latestRow] = await tx
        .select({
            versionNumber: documentVersions.versionNumber,
            contentHash: documentVersions.contentHash,
            editedBy: documentVersions.editedBy,
            createdAt: documentVersions.createdAt,
            contentJson: documentVersions.contentJson
        })
        .from(documentVersions)
        .where(eq(documentVersions.documentId, params.documentId))
        .orderBy(desc(documentVersions.versionNumber))
        .limit(1);

    let latestMeta: LatestVersionMeta | null = latestRow
        ? {
              versionNumber: latestRow.versionNumber,
              contentHash: latestRow.contentHash,
              editedBy: latestRow.editedBy,
              createdAtMs: latestRow.createdAt.getTime(),
              plainLength: extractPlainText(latestRow.contentJson).length
          }
        : null;

    // 마이그레이션 이전 기존 문서 첫 수정 시 수정 직전 상태를 v1으로 보존
    if (!latestMeta) {
        const prevHash = computeDocumentContentHash(params.previousTitle, params.previousContentJson);
        const nextHash = computeDocumentContentHash(params.nextTitle, params.nextContentJson);
        if (prevHash !== nextHash) {
            const baseline = await recordDocumentVersion(tx, {
                workspaceId: params.workspaceId,
                documentId: params.documentId,
                title: params.previousTitle,
                contentJson: params.previousContentJson,
                editedBy: params.previousEditedBy,
                policy: params.policy
            });
            latestMeta = {
                versionNumber: baseline.versionNumber,
                contentHash: prevHash,
                editedBy: params.previousEditedBy,
                createdAtMs: 0,
                plainLength: extractPlainText(params.previousContentJson).length
            };
        }
    }

    const nextHash = computeDocumentContentHash(params.nextTitle, params.nextContentJson);
    const nextPlainLength = extractPlainText(params.nextContentJson).length;
    const mergedPolicy: Partial<VersionPolicyConfig> = {
        ...params.policy,
        ...(params.windowSec !== undefined ? { windowMs: params.windowSec * 1000 } : {})
    };

    const decision = shouldCreateVersionSnapshot({
        latest: latestMeta,
        nextContentHash: nextHash,
        nextPlainLength,
        actorId: params.actorId,
        nowMs: Date.now(),
        forceSnapshot: params.forceSnapshot,
        policy: mergedPolicy
    });

    if (!decision.shouldCreate) {
        return {
            created: false,
            versionNumber: latestMeta?.versionNumber ?? 0,
            reason: decision.reason
        };
    }

    const inserted = await recordDocumentVersion(tx, {
        workspaceId: params.workspaceId,
        documentId: params.documentId,
        title: params.nextTitle,
        contentJson: params.nextContentJson,
        editedBy: params.actorId,
        policy: mergedPolicy
    });

    return {
        created: true,
        versionNumber: inserted.versionNumber,
        reason: decision.reason
    };
}
