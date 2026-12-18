import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useMemo } from 'react';

export interface InlineMathEditRequest {
    pos: number;
    formula: string;
    rect: DOMRect;
}

export interface InlineMathOptions {
    onEditRequest?: (request: InlineMathEditRequest) => void;
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        inlineMath: {
            insertInlineMath: (formula: string) => ReturnType;
        };
    }
}

const InlineMathView = ({ node, getPos, extension }: NodeViewProps) => {
    const formula = String(node.attrs.formula ?? '');

    const renderedHtml = useMemo(() => {
        try {
            return katex.renderToString(formula || 'x', {
                throwOnError: false,
                displayMode: false,
                trust: false,
                maxExpand: 100,
                maxSize: 10
            });
        } catch {
            return '';
        }
    }, [formula]);

    return (
        <NodeViewWrapper as="span" className="inline">
            <button
                type="button"
                onClick={(e) => {
                    const pos = typeof getPos === 'function' ? getPos() : null;
                    if (typeof pos !== 'number') return;
                    const opts = extension.options as InlineMathOptions;
                    opts.onEditRequest?.({
                        pos,
                        formula,
                        rect: e.currentTarget.getBoundingClientRect()
                    });
                }}
                title={formula}
                className="mx-0.5 inline-flex cursor-pointer items-center rounded-[5px] border border-transparent bg-[var(--bg-raised)]/70 px-1.5 py-0.5 align-baseline text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
                <span dangerouslySetInnerHTML={{ __html: renderedHtml }} />
            </button>
        </NodeViewWrapper>
    );
};

export const InlineMathNode = Node.create<InlineMathOptions>({
    name: 'inlineMath',
    group: 'inline',
    inline: true,
    atom: true,

    addOptions() {
        return {
            onEditRequest: undefined
        };
    },

    addAttributes() {
        return {
            formula: { default: 'E = mc^2' }
        };
    },

    parseHTML() {
        return [{ tag: 'span[data-inline-math]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['span', mergeAttributes(HTMLAttributes, { 'data-inline-math': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(InlineMathView);
    },

    addCommands() {
        return {
            insertInlineMath:
                (formula: string) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs: { formula: formula.trim() || 'E = mc^2' } },
                        { type: 'text', text: ' ' }
                    ])
        };
    }
});
