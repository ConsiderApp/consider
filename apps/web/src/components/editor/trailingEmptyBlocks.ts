import type { ProseMirrorDoc } from '@consider/shared';
import type { Node as PMNode } from '@tiptap/pm/model';

interface JsonNodeLike {
    type?: string;
    text?: string;
    content?: JsonNodeLike[];
}

export function isEmptyParagraphNode(node: PMNode): boolean {
    return node.type.name === 'paragraph' && node.childCount === 0
        ? true
        : node.type.name === 'paragraph' &&
              node.textContent.trim().length === 0 &&
              node.childCount === 1 &&
              node.firstChild?.isText === true;
}

// 커서 위치(activeBlockIndex)보다 아래에 있는 연속된 하단 빈 단락의 삭제 범위 계산
// activeBlockIndex === null(blur 시)에는 문서가 완전히 비지 않는 선에서 모든 하단 빈 단락 정리
export function getTrailingEmptyTrimRange(
    doc: PMNode,
    activeBlockIndex: number | null
): { from: number; to: number } | null {
    if (doc.childCount <= 1) {
        return null;
    }

    let cutStartIndex = doc.childCount;
    for (let i = doc.childCount - 1; i >= 1; i--) {
        if (activeBlockIndex !== null && i <= activeBlockIndex) {
            break;
        }
        const child = doc.child(i);
        if (!isEmptyParagraphNode(child)) {
            break;
        }
        cutStartIndex = i;
    }

    if (cutStartIndex >= doc.childCount) {
        return null;
    }

    let from = 0;
    for (let i = 0; i < cutStartIndex; i++) {
        from += doc.child(i).nodeSize;
    }

    return { from, to: doc.content.size };
}

function isEmptyJsonParagraph(node: JsonNodeLike): boolean {
    if (node.type !== 'paragraph') {
        return false;
    }
    if (!node.content || node.content.length === 0) {
        return true;
    }
    return node.content.every((c) => c.type === 'text' && (c.text ?? '').trim().length === 0);
}

// 저장 시 임시 플레이스홀더(pendingBlock) 및 JSON 말미의 불필요한 빈 단락 제거 (문서 전체가 비면 빈 단락 1개 유지)
export function trimTrailingEmptyBlocksJson(doc: ProseMirrorDoc): ProseMirrorDoc {
    const rawNodes = (doc.content ?? []) as unknown as JsonNodeLike[];
    const nodes = rawNodes.filter((n) => n.type !== 'pendingBlock');
    if (nodes.length === 0) {
        return {
            ...doc,
            content: [{ type: 'paragraph' }]
        };
    }
    if (nodes.length === 1 && nodes.length === rawNodes.length) {
        return doc;
    }

    let end = nodes.length;
    while (end > 1 && isEmptyJsonParagraph(nodes[end - 1]!)) {
        end -= 1;
    }

    if (end === nodes.length && nodes.length === rawNodes.length) {
        return doc;
    }

    return {
        ...doc,
        content: nodes.slice(0, end) as unknown as Record<string, unknown>[]
    };
}
