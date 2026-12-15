// 펼쳐진 최대 트리 깊이와 패널 너비에 맞춰 +/⋯ 버튼이 밀리지 않도록 동적 들여쓰기 계산
export function computeTreeIndent(
    panelWidth: number,
    maxVisibleDepth: number
): { indentStep: number; maxIndent: number } {
    const innerWidth = Math.max(120, panelWidth - 30);
    const maxIndent = Math.max(0, innerWidth - 138);
    if (maxVisibleDepth <= 1) {
        return { indentStep: 12, maxIndent };
    }
    const levels = maxVisibleDepth - 1;
    const indentStep = Math.min(12, Math.floor(maxIndent / levels));
    return { indentStep, maxIndent };
}
