export interface DiffLine {
    type: 'unchanged' | 'added' | 'removed';
    text: string;
    oldLineNumber: number | null;
    newLineNumber: number | null;
}

export interface TextDiffResult {
    lines: DiffLine[];
    addedCount: number;
    removedCount: number;
    unchangedCount: number;
}

// LCS 기반 줄 단위 Diff 계산 (대용량 문서에서 O(N*M) 메모리 폭주를 막기 위해 공통 앞/뒤 줄 선제 제거)
export function computeLineDiff(oldText: string, newText: string): TextDiffResult {
    const oldLines = oldText.length === 0 ? [] : oldText.split(/\r?\n/);
    const newLines = newText.length === 0 ? [] : newText.split(/\r?\n/);

    let prefix = 0;
    while (
        prefix < oldLines.length &&
        prefix < newLines.length &&
        oldLines[prefix] === newLines[prefix]
    ) {
        prefix++;
    }

    let suffix = 0;
    while (
        suffix < oldLines.length - prefix &&
        suffix < newLines.length - prefix &&
        oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) {
        suffix++;
    }

    const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
    const newMid = newLines.slice(prefix, newLines.length - suffix);

    const lines: DiffLine[] = [];
    for (let i = 0; i < prefix; i++) {
        lines.push({
            type: 'unchanged',
            text: oldLines[i]!,
            oldLineNumber: i + 1,
            newLineNumber: i + 1
        });
    }

    const m = oldMid.length;
    const n = newMid.length;

    // 1500x1500 초과 초대형 변경 구간은 메모리 보호를 위해 단순 치환 블록으로 폴백
    if (m * n > 2_250_000) {
        for (let i = 0; i < m; i++) {
            lines.push({
                type: 'removed',
                text: oldMid[i]!,
                oldLineNumber: prefix + i + 1,
                newLineNumber: null
            });
        }
        for (let j = 0; j < n; j++) {
            lines.push({
                type: 'added',
                text: newMid[j]!,
                oldLineNumber: null,
                newLineNumber: prefix + j + 1
            });
        }
    } else if (m > 0 || n > 0) {
        const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
        for (let i = m - 1; i >= 0; i--) {
            for (let j = n - 1; j >= 0; j--) {
                if (oldMid[i] === newMid[j]) {
                    dp[i]![j] = dp[i + 1]![j + 1]! + 1;
                } else {
                    const down = dp[i + 1]![j]!;
                    const right = dp[i]![j + 1]!;
                    dp[i]![j] = down >= right ? down : right;
                }
            }
        }

        let i = 0;
        let j = 0;
        while (i < m && j < n) {
            if (oldMid[i] === newMid[j]) {
                lines.push({
                    type: 'unchanged',
                    text: oldMid[i]!,
                    oldLineNumber: prefix + i + 1,
                    newLineNumber: prefix + j + 1
                });
                i++;
                j++;
            } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
                lines.push({
                    type: 'removed',
                    text: oldMid[i]!,
                    oldLineNumber: prefix + i + 1,
                    newLineNumber: null
                });
                i++;
            } else {
                lines.push({
                    type: 'added',
                    text: newMid[j]!,
                    oldLineNumber: null,
                    newLineNumber: prefix + j + 1
                });
                j++;
            }
        }
        while (i < m) {
            lines.push({
                type: 'removed',
                text: oldMid[i]!,
                oldLineNumber: prefix + i + 1,
                newLineNumber: null
            });
            i++;
        }
        while (j < n) {
            lines.push({
                type: 'added',
                text: newMid[j]!,
                oldLineNumber: null,
                newLineNumber: prefix + j + 1
            });
            j++;
        }
    }

    const oldTailStart = oldLines.length - suffix;
    const newTailStart = newLines.length - suffix;
    for (let k = 0; k < suffix; k++) {
        lines.push({
            type: 'unchanged',
            text: oldLines[oldTailStart + k]!,
            oldLineNumber: oldTailStart + k + 1,
            newLineNumber: newTailStart + k + 1
        });
    }

    let addedCount = 0;
    let removedCount = 0;
    let unchangedCount = 0;
    for (const line of lines) {
        if (line.type === 'added') addedCount++;
        else if (line.type === 'removed') removedCount++;
        else unchangedCount++;
    }

    return { lines, addedCount, removedCount, unchangedCount };
}
