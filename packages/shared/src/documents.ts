import { z } from 'zod';
import {
    DOCUMENT_ACCESS_LEVELS,
    DOCUMENT_DEFAULT_ACCESS_LEVELS,
    type DocumentAccessLevel,
    type DocumentDefaultAccess
} from './constants.js';

export const proseMirrorDocSchema = z
    .object({
        type: z.literal('doc'),
        content: z.array(z.record(z.string(), z.unknown())).optional()
    })
    .passthrough();

export type ProseMirrorDoc = z.infer<typeof proseMirrorDocSchema>;

export const createDocumentSchema = z.object({
    parentId: z.string().uuid().nullable().optional(),
    title: z.string().max(200).optional(),
    icon: z.string().max(40).nullable().optional(),
    contentJson: proseMirrorDocSchema.optional()
});

export const updateDocumentSchema = z.object({
    version: z.number().int().min(1),
    title: z.string().max(200).optional(),
    icon: z.string().max(40).nullable().optional(),
    contentJson: proseMirrorDocSchema.optional(),
    createVersionSnapshot: z.boolean().optional(),
    versionWindowSec: z.number().int().min(10).max(3600).optional()
});

export const restoreDocumentVersionSchema = z.object({
    expectedRevision: z.number().int().min(1)
});

export const moveDocumentSchema = z.object({
    parentId: z.string().uuid().nullable(),
    position: z.number().finite()
});

export const importMarkdownSchema = z.object({
    parentId: z.string().uuid().nullable().optional(),
    title: z.string().max(200).optional(),
    markdown: z.string().max(500_000)
});

export const updateDocumentPermissionsSchema = z.object({
    defaultAccess: z.enum(DOCUMENT_DEFAULT_ACCESS_LEVELS),
    overrides: z
        .array(
            z.object({
                userId: z.string().uuid(),
                access: z.enum(DOCUMENT_ACCESS_LEVELS)
            })
        )
        .max(200)
});

export interface DocumentPermissionOverrideDto {
    userId: string;
    access: DocumentAccessLevel;
}

export interface DocumentPermissionsDto {
    documentId: string;
    parentId: string | null;
    defaultAccess: DocumentDefaultAccess;
    overrides: DocumentPermissionOverrideDto[];
}

export interface DocumentTreeItemDto {
    id: string;
    workspaceId: string;
    parentId: string | null;
    title: string;
    icon: string | null;
    position: number;
    version: number;
    updatedAt: string;
    access?: DocumentAccessLevel;
    defaultAccess?: DocumentDefaultAccess;
    isRestricted?: boolean;
}

export interface DocumentDetailDto extends DocumentTreeItemDto {
    contentJson: ProseMirrorDoc;
    deletedAt: string | null;
    createdBy: string | null;
    updatedBy: string | null;
    createdAt: string;
    versionSnapshotCreated?: boolean;
    latestVersionNumber?: number;
}

export interface DocumentVersionSummaryDto {
    id: string;
    documentId: string;
    versionNumber: number;
    title: string;
    editedBy: string | null;
    editorName: string | null;
    restoredFromVersion: number | null;
    createdAt: string;
}

export interface DocumentVersionDetailDto extends DocumentVersionSummaryDto {
    contentJson: ProseMirrorDoc;
}

export interface TrashDocumentDto {
    id: string;
    parentId: string | null;
    title: string;
    icon: string | null;
    deletedAt: string;
    deletedBy: string | null;
}

export interface AttachmentDto {
    id: string;
    url: string;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    createdAt: string;
}
