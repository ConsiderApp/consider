import type { ProseMirrorDoc } from './documents.js';

interface PMMark {
    type: string;
    attrs?: Record<string, unknown>;
}

interface PMNode {
    type: string;
    text?: string;
    attrs?: Record<string, unknown>;
    marks?: PMMark[];
    content?: PMNode[];
}

// 검색 인덱스(documents.search_text)용 순수 평문 추출
export function extractPlainText(doc: unknown): string {
    const parts: string[] = [];

    const visit = (node: unknown) => {
        if (!node || typeof node !== 'object') {
            return;
        }
        const n = node as PMNode;
        if (typeof n.text === 'string') {
            parts.push(n.text);
        } else if (n.type === 'entityMention' && typeof n.attrs?.label === 'string') {
            parts.push(n.attrs.label);
        } else if (n.type === 'inlineDate' && typeof n.attrs?.date === 'string') {
            parts.push(n.attrs.date);
        } else if (n.type === 'inlineMath' && typeof n.attrs?.formula === 'string') {
            parts.push(n.attrs.formula);
        } else if (n.type === 'linkMention' && typeof n.attrs?.label === 'string') {
            parts.push(n.attrs.label);
        } else if (n.type === 'linkEmbed' && typeof n.attrs?.url === 'string') {
            parts.push(String(n.attrs.title ?? n.attrs.url));
        }
        if (Array.isArray(n.content)) {
            for (const child of n.content) {
                visit(child);
            }
            if (
                n.type === 'paragraph' ||
                n.type === 'heading' ||
                n.type === 'listItem' ||
                n.type === 'taskItem' ||
                n.type === 'codeBlock' ||
                n.type === 'toggleSummary'
            ) {
                parts.push('\n');
            }
        }
    };

    visit(doc);
    return parts.join('').replace(/\n{2,}/g, '\n').trim();
}

const UPLOAD_ID_PATTERN = /\/api\/v1\/uploads\/([0-9a-f-]{36})/gi;

// 고아 첨부파일 GC용: JSON 트리 내 /api/v1/uploads/:id 참조 ID 집합 추출
export function extractAttachmentIds(doc: unknown): Set<string> {
    const ids = new Set<string>();
    const serialized = JSON.stringify(doc ?? '');
    for (const match of serialized.matchAll(UPLOAD_ID_PATTERN)) {
        if (match[1]) {
            ids.add(match[1].toLowerCase());
        }
    }
    return ids;
}

function renderInline(nodes?: PMNode[]): string {
    if (!nodes) {
        return '';
    }
    return nodes
        .map((n) => {
            if (n.type === 'hardBreak') {
                return '  \n';
            }
            if (n.type === 'entityMention') {
                const label = String(n.attrs?.label ?? '');
                const prefix = n.attrs?.entityType === 'issue' ? '#' : '@';
                return `${prefix}${label}`;
            }
            if (n.type === 'inlineDate') {
                return String(n.attrs?.date ?? '');
            }
            if (n.type === 'inlineMath') {
                return `$${String(n.attrs?.formula ?? '')}$`;
            }
            if (n.type === 'linkMention') {
                const label = String(n.attrs?.label ?? n.attrs?.url ?? '');
                const url = String(n.attrs?.url ?? '');
                return `[${label}](${url})`;
            }
            if (n.type === 'image') {
                const alt = String(n.attrs?.alt ?? '');
                const src = String(n.attrs?.src ?? '');
                return `![${alt}](${src})`;
            }
            let text = n.text ?? '';
            for (const mark of n.marks ?? []) {
                if (mark.type === 'code') {
                    text = `\`${text}\``;
                } else if (mark.type === 'bold') {
                    text = `**${text}**`;
                } else if (mark.type === 'italic') {
                    text = `*${text}*`;
                } else if (mark.type === 'strike') {
                    text = `~~${text}~~`;
                } else if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
                    text = `[${text}](${mark.attrs.href})`;
                }
            }
            return text;
        })
        .join('');
}

function renderBlock(node: PMNode, indent = ''): string {
    switch (node.type) {
        case 'heading': {
            const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
            return `${'#'.repeat(level)} ${renderInline(node.content)}`;
        }
        case 'paragraph':
            return renderInline(node.content);
        case 'blockquote': {
            const inner = (node.content ?? []).map((c) => renderBlock(c)).join('\n');
            return inner
                .split('\n')
                .map((l) => `> ${l}`)
                .join('\n');
        }
        case 'callout': {
            const variant = String(node.attrs?.variant ?? 'info').toUpperCase();
            const inner = (node.content ?? []).map((c) => renderBlock(c)).join('\n');
            return `> [!${variant}]\n` + inner.split('\n').map((l) => `> ${l}`).join('\n');
        }
        case 'codeBlock': {
            const lang = String(node.attrs?.language ?? '');
            const code = (node.content ?? []).map((c) => c.text ?? '').join('');
            return `\`\`\`${lang}\n${code}\n\`\`\``;
        }
        case 'horizontalRule':
            return '---';
        case 'bulletList':
            return (node.content ?? [])
                .map((li) => `${indent}- ${(li.content ?? []).map((c) => renderBlock(c, indent + '  ')).join('\n' + indent + '  ')}`)
                .join('\n');
        case 'orderedList':
            return (node.content ?? [])
                .map(
                    (li, i) =>
                        `${indent}${i + 1}. ${(li.content ?? []).map((c) => renderBlock(c, indent + '   ')).join('\n' + indent + '   ')}`
                )
                .join('\n');
        case 'taskList':
            return (node.content ?? [])
                .map((ti) => {
                    const checked = ti.attrs?.checked ? 'x' : ' ';
                    return `${indent}- [${checked}] ${(ti.content ?? []).map((c) => renderBlock(c, indent + '  ')).join(' ')}`;
                })
                .join('\n');
        case 'image':
            return `![${String(node.attrs?.alt ?? '')}](${String(node.attrs?.src ?? '')})`;
        case 'videoBlock':
            return `[video](${String(node.attrs?.src ?? '')})`;
        case 'linkEmbed': {
            const url = String(node.attrs?.url ?? '');
            const title = String(node.attrs?.title ?? url);
            return `[${title}](${url})`;
        }
        case 'table': {
            const rows = node.content ?? [];
            const lines = rows.map((row) => {
                const cells = (row.content ?? []).map((cell) =>
                    (cell.content ?? []).map((c) => renderBlock(c)).join(' ').replace(/\|/g, '\\|')
                );
                return `| ${cells.join(' | ')} |`;
            });
            if (lines.length > 0) {
                const colCount = rows[0]?.content?.length ?? 1;
                lines.splice(1, 0, `| ${Array(colCount).fill('---').join(' | ')} |`);
            }
            return lines.join('\n');
        }
        case 'toggleBlock': {
            const summaryNode = (node.content ?? []).find((c) => c.type === 'toggleSummary');
            const bodyNode = (node.content ?? []).find((c) => c.type === 'toggleContent');
            const summary = renderInline(summaryNode?.content);
            const body = (bodyNode?.content ?? []).map((c) => renderBlock(c)).join('\n\n');
            return `<details>\n<summary>${summary}</summary>\n\n${body}\n</details>`;
        }
        case 'issueEmbed':
            return `> Issue: \`${String(node.attrs?.issueId ?? '')}\``;
        default:
            return (node.content ?? []).map((c) => renderBlock(c, indent)).join('\n\n');
    }
}

export function prosemirrorToMarkdown(title: string, doc: ProseMirrorDoc): string {
    const blocks = ((doc.content ?? []) as unknown as PMNode[])
        .map((n) => renderBlock(n))
        .filter((s) => s.length > 0);
    const header = title.trim() ? `# ${title.trim()}\n\n` : '';
    return `${header}${blocks.join('\n\n')}\n`;
}

function isSafeLinkHref(url: string): boolean {
    const trimmed = url.trim();
    return /^(https?:\/\/|mailto:)/i.test(trimmed);
}

function isSafeImageSrc(url: string): boolean {
    const trimmed = url.trim();
    return trimmed.startsWith('/api/v1/uploads/') || /^https?:\/\//i.test(trimmed);
}

function parseInlineMarkdown(text: string): PMNode[] {
    if (!text) {
        return [];
    }
    const nodes: PMNode[] = [];
    const regex = /(\*\*[^*]+\*\*|~~[^~]+~~|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
    let lastIdx = 0;

    for (const match of text.matchAll(regex)) {
        const idx = match.index ?? 0;
        if (idx > lastIdx) {
            nodes.push({ type: 'text', text: text.slice(lastIdx, idx) });
        }
        const token = match[0];
        if (token.startsWith('**') && token.endsWith('**')) {
            nodes.push({ type: 'text', text: token.slice(2, -2), marks: [{ type: 'bold' }] });
        } else if (token.startsWith('~~') && token.endsWith('~~')) {
            nodes.push({ type: 'text', text: token.slice(2, -2), marks: [{ type: 'strike' }] });
        } else if (token.startsWith('`') && token.endsWith('`')) {
            nodes.push({ type: 'text', text: token.slice(1, -1), marks: [{ type: 'code' }] });
        } else if (token.startsWith('*') && token.endsWith('*')) {
            nodes.push({ type: 'text', text: token.slice(1, -1), marks: [{ type: 'italic' }] });
        } else if (token.startsWith('[')) {
            const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
            if (linkMatch?.[1] && linkMatch[2]) {
                if (isSafeLinkHref(linkMatch[2])) {
                    nodes.push({
                        type: 'text',
                        text: linkMatch[1],
                        marks: [{ type: 'link', attrs: { href: linkMatch[2].trim() } }]
                    });
                } else {
                    nodes.push({ type: 'text', text: linkMatch[1] });
                }
            }
        }
        lastIdx = idx + token.length;
    }

    if (lastIdx < text.length) {
        nodes.push({ type: 'text', text: text.slice(lastIdx) });
    }
    return nodes;
}

// 경량 GFM Markdown -> ProseMirror JSON 변환기 (외부 파서 의존성 없이 MVP 가져오기 지원)
export function markdownToProsemirror(markdown: string): {
    inferredTitle: string | null;
    doc: ProseMirrorDoc;
} {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const content: PMNode[] = [];
    let inferredTitle: string | null = null;
    let i = 0;

    while (i < lines.length) {
        const line = lines[i] ?? '';
        const trimmed = line.trim();

        if (!trimmed) {
            i++;
            continue;
        }

        // 코드 블록
        const fence = /^```(\w*)$/.exec(trimmed);
        if (fence) {
            const lang = fence[1] || null;
            const codeLines: string[] = [];
            i++;
            while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
                codeLines.push(lines[i] ?? '');
                i++;
            }
            i++;
            content.push({
                type: 'codeBlock',
                attrs: { language: lang },
                content: codeLines.length ? [{ type: 'text', text: codeLines.join('\n') }] : []
            });
            continue;
        }

        // 구분선
        if (/^([-*_]){3,}$/.test(trimmed)) {
            content.push({ type: 'horizontalRule' });
            i++;
            continue;
        }

        // 제목 (첫 번째 H1은 문서 제목으로 추론)
        const heading = /^(#{1,3})\s+(.+)$/.exec(trimmed);
        if (heading?.[1] && heading[2]) {
            const level = heading[1].length;
            if (level === 1 && inferredTitle === null && content.length === 0) {
                inferredTitle = heading[2].trim();
            } else {
                content.push({
                    type: 'heading',
                    attrs: { level },
                    content: parseInlineMarkdown(heading[2].trim())
                });
            }
            i++;
            continue;
        }

        // 이미지 단독 줄 (javascript:/data: 스킴 차단)
        const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
        if (img?.[2]) {
            if (isSafeImageSrc(img[2])) {
                content.push({
                    type: 'image',
                    attrs: { src: img[2].trim(), alt: img[1] ?? '' }
                });
            }
            i++;
            continue;
        }

        // 체크리스트
        if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
            const items: PMNode[] = [];
            while (i < lines.length && /^[-*]\s+\[[ xX]\]\s+/.test((lines[i] ?? '').trim())) {
                const cur = (lines[i] ?? '').trim();
                const checked = /^[-*]\s+\[[xX]\]/.test(cur);
                const text = cur.replace(/^[-*]\s+\[[ xX]\]\s+/, '');
                items.push({
                    type: 'taskItem',
                    attrs: { checked },
                    content: [{ type: 'paragraph', content: parseInlineMarkdown(text) }]
                });
                i++;
            }
            content.push({ type: 'taskList', content: items });
            continue;
        }

        // 글머리 기호 목록
        if (/^[-*+]\s+/.test(trimmed)) {
            const items: PMNode[] = [];
            while (i < lines.length && /^[-*+]\s+/.test((lines[i] ?? '').trim())) {
                const text = (lines[i] ?? '').trim().replace(/^[-*+]\s+/, '');
                items.push({
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: parseInlineMarkdown(text) }]
                });
                i++;
            }
            content.push({ type: 'bulletList', content: items });
            continue;
        }

        // 번호 목록
        if (/^\d+\.\s+/.test(trimmed)) {
            const items: PMNode[] = [];
            while (i < lines.length && /^\d+\.\s+/.test((lines[i] ?? '').trim())) {
                const text = (lines[i] ?? '').trim().replace(/^\d+\.\s+/, '');
                items.push({
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: parseInlineMarkdown(text) }]
                });
                i++;
            }
            content.push({ type: 'orderedList', content: items });
            continue;
        }

        // 인용구
        if (trimmed.startsWith('>')) {
            const quoteLines: string[] = [];
            while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
                quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''));
                i++;
            }
            content.push({
                type: 'blockquote',
                content: [{ type: 'paragraph', content: parseInlineMarkdown(quoteLines.join(' ')) }]
            });
            continue;
        }

        // 일반 본문 단락
        content.push({
            type: 'paragraph',
            content: parseInlineMarkdown(trimmed)
        });
        i++;
    }

    return {
        inferredTitle,
        doc: {
            type: 'doc',
            content: (content.length ? content : [{ type: 'paragraph' }]) as unknown as Record<
                string,
                unknown
            >[]
        }
    };
}
