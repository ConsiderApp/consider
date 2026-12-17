import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { ExternalLink, Globe } from 'lucide-react';

export interface ParsedExternalUrl {
    url: string;
    host: string;
    label: string;
}

// 붙여넣은 텍스트가 단독 http(s) URL인지 검증하고 표시용 호스트·라벨 생성
export function parseExternalHttpUrl(raw: string): ParsedExternalUrl | null {
    const trimmed = raw.trim();
    if (!trimmed || /\s/.test(trimmed)) {
        return null;
    }
    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
    }
    const host = parsed.hostname.replace(/^www\./, '');
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    const shortPath =
        cleanPath.length > 36 ? `${cleanPath.slice(0, 36)}…` : cleanPath;
    const label = shortPath ? `${host}${shortPath}` : host;
    return {
        url: parsed.toString(),
        host,
        label
    };
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        linkEmbed: {
            insertLinkEmbed: (attrs: { url: string; title?: string; host?: string }) => ReturnType;
        };
        linkMention: {
            insertLinkMention: (attrs: { url: string; label?: string }) => ReturnType;
        };
    }
}

const LinkEmbedView = ({ node, selected }: NodeViewProps) => {
    const url = String(node.attrs.url ?? '');
    const parsed = parseExternalHttpUrl(url);
    const title = String(node.attrs.title || parsed?.label || url);
    const host = String(node.attrs.host || parsed?.host || '');

    return (
        <NodeViewWrapper
            data-link-embed=""
            className={`my-2.5 block select-none ${
                selected ? 'rounded-[10px] ring-2 ring-[var(--accent)]' : ''
            }`}
        >
            <a
                href={parsed?.url ?? '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 no-underline transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)]/60"
            >
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                        {title}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <Globe size={12} strokeWidth={1.5} className="shrink-0" />
                        <span className="truncate">{host || url}</span>
                    </div>
                </div>
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]">
                    <ExternalLink size={14} strokeWidth={1.5} />
                </div>
            </a>
        </NodeViewWrapper>
    );
};

export const LinkEmbedNode = Node.create({
    name: 'linkEmbed',
    group: 'block',
    atom: true,

    addAttributes() {
        return {
            url: { default: '' },
            title: { default: '' },
            host: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-link-embed]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-link-embed': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(LinkEmbedView);
    },

    addCommands() {
        return {
            insertLinkEmbed:
                (attrs) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs },
                        { type: 'paragraph' }
                    ])
        };
    }
});

const LinkMentionView = ({ node }: NodeViewProps) => {
    const url = String(node.attrs.url ?? '');
    const parsed = parseExternalHttpUrl(url);
    const label = String(node.attrs.label || parsed?.label || url);

    return (
        <NodeViewWrapper as="span" className="inline">
            <a
                href={parsed?.url ?? '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="mx-0.5 inline-flex max-w-[320px] items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 align-baseline text-[12px] font-medium text-[var(--text-primary)] no-underline hover:border-[var(--border-strong)] hover:text-[var(--accent)]"
            >
                <Globe size={11} strokeWidth={1.6} className="shrink-0 text-[var(--text-muted)]" />
                <span className="truncate">{label}</span>
            </a>
        </NodeViewWrapper>
    );
};

export const LinkMentionNode = Node.create({
    name: 'linkMention',
    group: 'inline',
    inline: true,
    atom: true,

    addAttributes() {
        return {
            url: { default: '' },
            label: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'span[data-link-mention]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['span', mergeAttributes(HTMLAttributes, { 'data-link-mention': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(LinkMentionView);
    },

    addCommands() {
        return {
            insertLinkMention:
                (attrs) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs },
                        { type: 'text', text: ' ' }
                    ])
        };
    }
});
