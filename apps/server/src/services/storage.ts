import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config.js';

export async function saveUploadedFile(buffer: Buffer): Promise<string> {
    await mkdir(config.uploadDir, { recursive: true });
    const storageKey = randomUUID();
    await writeFile(join(config.uploadDir, storageKey), buffer);
    return storageKey;
}

export async function readUploadedFile(storageKey: string): Promise<Buffer> {
    return readFile(join(config.uploadDir, storageKey));
}

export async function deleteUploadedFile(storageKey: string): Promise<void> {
    try {
        await unlink(join(config.uploadDir, storageKey));
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw err;
        }
    }
}

export async function clearUploadDirectory(): Promise<void> {
    try {
        const entries = await readdir(config.uploadDir);
        await Promise.allSettled(
            entries.map((entry) => unlink(join(config.uploadDir, entry)))
        );
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw err;
        }
    }
}
