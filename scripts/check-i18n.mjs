import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

// en.json을 기준(Source of Truth)으로 모든 로케일 파일의 키 일치 여부 검증
const localesDir = resolve(process.cwd(), 'apps/web/src/i18n/locales');
const baseFile = join(localesDir, 'en.json');

function flattenKeys(obj, prefix = '') {
    const keys = [];
    for (const [k, v] of Object.entries(obj)) {
        const next = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            keys.push(...flattenKeys(v, next));
        } else {
            keys.push(next);
        }
    }
    return keys.sort();
}

const baseKeys = new Set(flattenKeys(JSON.parse(readFileSync(baseFile, 'utf8'))));
const files = readdirSync(localesDir).filter((f) => f.endsWith('.json') && f !== 'en.json');

let hasError = false;

for (const file of files) {
    const targetKeys = new Set(flattenKeys(JSON.parse(readFileSync(join(localesDir, file), 'utf8'))));
    const missing = [...baseKeys].filter((k) => !targetKeys.has(k));
    const extra = [...targetKeys].filter((k) => !baseKeys.has(k));

    if (missing.length > 0 || extra.length > 0) {
        hasError = true;
        console.error(`[i18n] ${file} mismatch:`);
        if (missing.length > 0) console.error(`  missing: ${missing.join(', ')}`);
        if (extra.length > 0) console.error(`  extra: ${extra.join(', ')}`);
    }
}

if (hasError) {
    process.exit(1);
}

console.log(`[i18n] OK (${baseKeys.size} keys verified across ${files.length + 1} locales)`);
