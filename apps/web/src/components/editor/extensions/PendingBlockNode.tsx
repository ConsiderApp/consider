import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import { FilePlus2, Film, Image as ImageIcon, SquarePlus } from 'lucide-react';
import { useMemo } from 'react';

export type PendingBlockKind = 'math' | 'video' | 'image' | 'page' | 'issue';

const PendingBlockView = ({ node }: NodeViewProps) => {
    const kind = String(node.attrs.kind ?? 'video') as PendingBlockKind;
    const label = String(node.attrs.label ?? '');
    const preview = String(node.attrs.preview ?? '');

    const mathHtml = useMemo(() => {
        if (kind !== 'math' || !preview.trim()) {
            return '';
        }
        try {
            return katex.renderToString(preview.trim(), {
                throwOnError: false,
                displayMode: true,
                trust: false,
                maxExpand: 100,
                maxSize: 10
            });
        } catch {
            return '';
        }
    }, [kind, preview]);

    return (
        <NodeViewWrapper
            data-pending-block="true"
            className="my-2 flex min-h-[48px] w-full items-center gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--text-muted)] select-none"
        >
            {kind === 'math' ? (
                mathHtml ? (
                    <div
                        className="w-full overflow-x-auto text-center text-[var(--text-primary)]"
                        dangerouslySetInnerHTML={{ __html: mathHtml }}
                    />
                ) : (
                    <>
                        <span className="shrink-0 font-serif text-[14px] tracking-tight text-[var(--text-muted)]">
                            T<sub className="text-[10px]">E</sub>X
                        </span>
                        <span className="truncate">{label}</span>
                    </>
                )
            ) : (
                <>
                    {kind === 'video' ? (
                        <Film size={16} strokeWidth={1.5} className="shrink-0" />
                    ) : kind === 'image' ? (
                        <ImageIcon size={16} strokeWidth={1.5} className="shrink-0" />
                    ) : kind === 'page' ? (
                        <FilePlus2 size={16} strokeWidth={1.5} className="shrink-0" />
                    ) : (
                        <SquarePlus size={16} strokeWidth={1.5} className="shrink-0" />
                    )}
                    <span className="truncate">{label}</span>
                </>
            )}
        </NodeViewWrapper>
    );
};

// /math, /video, /image, /page, /issue 입력 중 문서 흐름에 삽입되는 임시 플레이스홀더 블록 (DB 미저장)
export const PendingBlockNode = Node.create({
    name: 'pendingBlock',
    group: 'block',
    atom: true,
    selectable: false,
    draggable: false,

    addAttributes() {
        return {
            kind: { default: 'video' },
            label: { default: '' },
            preview: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-pending-block]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-pending-block': 'true' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(PendingBlockView);
    }
});
