import { ERROR_CODES } from '@consider/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { attachments, instanceSettings, workspaceMembers } from '../db/schema.js';
import {
    requireAuth,
    requireWorkspaceRole,
    type AuthContextVariables
} from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { readUploadedFile, saveUploadedFile } from '../services/storage.js';
import {
    ALLOWED_IMAGE_MIMES,
    buildContentDisposition,
    validateUploadedFile
} from '../services/upload-security.js';

export const workspaceUploadRoutes = new Hono<{ Variables: AuthContextVariables }>();

workspaceUploadRoutes.use(
    '*',
    requireAuth,
    requireWorkspaceRole(['owner', 'admin', 'member'], 'ws')
);

workspaceUploadRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');

    const [settings] = await db
        .select({ maxUploadMb: instanceSettings.maxUploadMb })
        .from(instanceSettings)
        .where(eq(instanceSettings.id, 1))
        .limit(1);
    const maxUploadMb = settings?.maxUploadMb ?? config.maxUploadMb;
    const maxBytes = maxUploadMb * 1024 * 1024;

    // 멀티파트 본문을 메모리에 적재하기 전에 Content-Length로 초과 용량 조기 차단
    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > maxBytes + 256 * 1024) {
        throw new AppError(413, ERROR_CODES.UPLOAD_TOO_LARGE, {
            maxBytes,
            maxMb: maxUploadMb
        });
    }

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
        throw new AppError(400, ERROR_CODES.VALIDATION, { field: 'file' });
    }
    if (file.size > maxBytes) {
        throw new AppError(413, ERROR_CODES.UPLOAD_TOO_LARGE, {
            maxBytes,
            maxMb: maxUploadMb
        });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const { mimeType, safeOriginalName } = validateUploadedFile(
        buffer,
        file.type,
        file.name,
        maxBytes
    );
    const storageKey = await saveUploadedFile(buffer);

    const [created] = await db
        .insert(attachments)
        .values({
            workspaceId,
            uploadedBy: user.id,
            storageKey,
            originalName: safeOriginalName,
            mimeType,
            sizeBytes: buffer.length
        })
        .returning();

    return c.json(
        {
            data: {
                id: created!.id,
                url: `/api/v1/uploads/${created!.id}`,
                originalName: created!.originalName,
                mimeType: created!.mimeType,
                sizeBytes: created!.sizeBytes,
                createdAt: created!.createdAt.toISOString()
            }
        },
        201
    );
});

export const uploadDownloadRoutes = new Hono<{ Variables: AuthContextVariables }>();

uploadDownloadRoutes.use('*', requireAuth);

uploadDownloadRoutes.get('/:fileId', async (c) => {
    const fileId = c.req.param('fileId');
    const user = c.get('user');

    const [record] = await db
        .select()
        .from(attachments)
        .where(eq(attachments.id, fileId))
        .limit(1);

    if (!record) {
        throw new AppError(404, ERROR_CODES.NOT_FOUND);
    }

    // 타 워크스페이스 첨부파일 무단 접근 차단
    const [membership] = await db
        .select({ role: workspaceMembers.role })
        .from(workspaceMembers)
        .where(
            and(
                eq(workspaceMembers.workspaceId, record.workspaceId),
                eq(workspaceMembers.userId, user.id)
            )
        )
        .limit(1);

    if (!membership) {
        throw new AppError(403, ERROR_CODES.FORBIDDEN);
    }

    const bytes = await readUploadedFile(record.storageKey);
    const isImage = ALLOWED_IMAGE_MIMES.has(record.mimeType);

    return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
            'Content-Type': record.mimeType,
            'Content-Length': String(bytes.length),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=86400',
            'Content-Disposition': buildContentDisposition(
                isImage ? 'inline' : 'attachment',
                record.originalName
            )
        }
    });
});
