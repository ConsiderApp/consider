import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ERROR_CODES } from '@consider/shared';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { config } from './config.js';
import { sqlClient } from './db/client.js';
import { csrfProtection, securityHeaders } from './middleware/csrf.js';
import { handleAppError } from './middleware/error-handler.js';
import { authRoutes } from './routes/auth.js';
import { cycleRoutes, labelRoutes } from './routes/cycles-labels.js';
import { documentRoutes } from './routes/documents.js';
import { issueRoutes } from './routes/issues.js';
import { linksSearchRoutes } from './routes/links-search.js';
import { notificationRoutes } from './routes/notifications.js';
import { realtimeMessageRoutes } from './routes/realtime-messages.js';
import { setupRoutes } from './routes/setup.js';
import { uploadDownloadRoutes, workspaceUploadRoutes } from './routes/uploads.js';
import { workspaceRoutes } from './routes/workspaces.js';

export function createApp(): Hono {
    const app = new Hono();

    app.onError(handleAppError);
    app.use('*', securityHeaders(config.isHttps));

    app.get('/api/health', async (c) => {
        await sqlClient`SELECT 1`;
        return c.json({ status: 'ok' });
    });

    // 개발 환경 Vite 프록시/직접 접속 오리진 허용 포함
    const allowedOrigins = new Set<string>([config.appOrigin]);
    if (!config.isProd) {
        allowedOrigins.add('http://localhost:5173');
        allowedOrigins.add('http://127.0.0.1:5173');
        allowedOrigins.add('http://127.0.0.1:3000');
    }

    app.use('/api/v1/*', csrfProtection(allowedOrigins));

    // 대용량 JSON 페이로드로 인한 256MB 힙 OOM DoS 차단 (파일 업로드 경로는 자체 용량 제한 적용)
    const jsonBodyLimit = bodyLimit({
        maxSize: 2 * 1024 * 1024,
        onError: (c) => c.json({ error: { code: ERROR_CODES.VALIDATION } }, 413)
    });
    app.use('/api/v1/*', async (c, next) => {
        if (/^\/api\/v1\/w\/[^/]+\/uploads\/?$/.test(c.req.path)) {
            return next();
        }
        return jsonBodyLimit(c, next);
    });

    app.route('/api/v1/setup', setupRoutes);
    app.route('/api/v1/auth', authRoutes);
    app.route('/api/v1/workspaces', workspaceRoutes);
    app.route('/api/v1/w/:ws/docs', documentRoutes);
    app.route('/api/v1/w/:ws/issues', issueRoutes);
    app.route('/api/v1/w/:ws/cycles', cycleRoutes);
    app.route('/api/v1/w/:ws/labels', labelRoutes);
    app.route('/api/v1/w/:ws/notifications', notificationRoutes);
    app.route('/api/v1/w/:ws', realtimeMessageRoutes);
    app.route('/api/v1/w/:ws', linksSearchRoutes);
    app.route('/api/v1/w/:ws/uploads', workspaceUploadRoutes);
    app.route('/api/v1/uploads', uploadDownloadRoutes);

    // 프로덕션 단일 컨테이너 모드: 빌드된 SPA 정적 자산 서빙 및 fallback (index.html 1회 캐시)
    const publicDir = resolve(process.cwd(), 'public');
    if (existsSync(publicDir)) {
        app.use('*', serveStatic({ root: './public' }));
        const indexHtmlPath = resolve(publicDir, 'index.html');
        const cachedIndexHtml = existsSync(indexHtmlPath)
            ? readFileSync(indexHtmlPath, 'utf8')
            : null;
        if (cachedIndexHtml) {
            app.get('*', (c) => {
                if (c.req.path.startsWith('/api/')) {
                    return c.notFound();
                }
                return c.html(cachedIndexHtml);
            });
        }
    }

    return app;
}
