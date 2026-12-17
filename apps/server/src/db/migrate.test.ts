import { describe, expect, it } from 'vitest';
import { MIGRATIONS, selectPendingMigrations } from './migrate.js';

describe('schema migrations', () => {
    it('keeps built-in MIGRATIONS strictly ordered and unique', () => {
        const pending = selectPendingMigrations(MIGRATIONS, new Set());
        expect(pending.length).toBeGreaterThan(0);
        expect(pending[0]?.version).toBe('0001');
    });

    it('skips already applied versions and returns only pending migrations', () => {
        const sample = [
            { version: '0001', name: 'init', sql: 'SELECT 1;' },
            { version: '0002', name: 'add_col', sql: 'SELECT 2;' },
            { version: '0003', name: 'add_idx', sql: 'SELECT 3;' }
        ];
        const pending = selectPendingMigrations(sample, new Set(['0001']));
        expect(pending.map((m) => m.version)).toEqual(['0002', '0003']);
    });

    it('rejects duplicate or out-of-order migration versions', () => {
        expect(() =>
            selectPendingMigrations(
                [
                    { version: '0001', name: 'a', sql: '' },
                    { version: '0001', name: 'b', sql: '' }
                ],
                new Set()
            )
        ).toThrow(/Duplicate migration version/);

        expect(() =>
            selectPendingMigrations(
                [
                    { version: '0002', name: 'b', sql: '' },
                    { version: '0001', name: 'a', sql: '' }
                ],
                new Set()
            )
        ).toThrow(/strictly ordered/);
    });
});
