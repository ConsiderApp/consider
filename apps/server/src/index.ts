import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { config } from './config.js';
import { sqlClient } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { startMaintenanceScheduler } from './services/gc.js';
import { startUpdateChecker } from './services/update-check.js';

async function bootstrap(): Promise<void> {
    await runMigrations();

    const stopMaintenance = startMaintenanceScheduler();
    const stopUpdateChecker = startUpdateChecker();
    const app = createApp();
    const server = serve({
        fetch: app.fetch,
        port: config.port
    });

    console.log(
        `[consider] v${config.appVersion} server listening on http://localhost:${config.port}`
    );

    const shutdown = async () => {
        stopMaintenance();
        stopUpdateChecker();
        server.close();
        await sqlClient.end();
        process.exit(0);
    };

    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
    console.error('[consider] fatal startup error:', err);
    process.exit(1);
});
