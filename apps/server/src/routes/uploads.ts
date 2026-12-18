import { ERROR_CODES } from '@consider/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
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

export const workspaceUploadRoutes = new Hono<{
    Variables: AuthContextVariables & { maxUploadMb: number };
}>();

workspaceUploadRoutes.use(
    '*',
    requireAuth,
    requireWorkspaceRole(['owner', 'admin', 'member'], 'ws')
);

// Content-Length 누락·조작(chunked 전송 등)에도 실제 스트림 바이트 수를 추적해 초과 즉시 차단
workspaceUploadRoutes.use('/', async (c, next) => {
    const [settings] = await db
        .select({ maxUploadMb: instanceSettings.maxUploadMb })
        .from(instanceSettings)
        .where(eq(instanceSettings.id, 1))
        .limit(1);
    const maxUploadMb = settings?.maxUploadMb ?? config.maxUploadMb;
    const maxBytes = maxUploadMb * 1024 * 1024;
    c.set('maxUploadMb', maxUploadMb);

    return bodyLimit({
        maxSize: maxBytes + 256 * 1024,
        onError: () =>
            c.json(
                {
                    error: {
                        code: ERROR_CODES.UPLOAD_TOO_LARGE,
                        details: { maxBytes, maxMb: maxUploadMb }
                    }
                },
                413
            )
    })(c, next);
});

workspaceUploadRoutes.post('/', async (c) => {
    const workspaceId = c.req.param('ws')!;
    const user = c.get('user');
    const maxUploadMb = c.get('maxUploadMb');
    const maxBytes = maxUploadMb * 1024 * 1024;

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
