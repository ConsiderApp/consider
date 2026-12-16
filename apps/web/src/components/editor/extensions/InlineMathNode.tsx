import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useMemo, useState } from 'react';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        inlineMath: {
            insertInlineMath: (formula: string) => ReturnType;
        };
    }
}

const InlineMathView = ({ node, updateAttributes }: NodeViewProps) => {
    const formula = String(node.attrs.formula ?? '');
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(formula);

    const renderedHtml = useMemo(() => {
        try {
            return katex.renderToString(formula || 'x', {
                throwOnError: false,
                displayMode: false
            });
        } catch {
            return '';
        }
    }, [formula]);

    const commit = () => {
        const trimmed = draft.trim();
        if (trimmed) {
            updateAttributes({ formula: trimmed });
        }
        setEditing(false);
    };

    return (
        <NodeViewWrapper as="span" className="inline">
            {editing ? (
                <input
                    autoFocus
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onBlur={commit}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                            e.preventDefault();
                            commit();
                        } else if (e.key === 'Escape') {
                            setDraft(formula);
                            setEditing(false);
                        }
                    }}
                    className="font-mono-tabular mx-0.5 h-6 min-w-[120px] rounded-[5px] border border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none"
                />
            ) : (
                <button
                    type="button"
                    onClick={() => {
                        setDraft(formula);
                        setEditing(true);
                    }}
                    title={formula}
                    className="mx-0.5 inline-flex cursor-pointer items-center rounded-[5px] border border-transparent bg-[var(--bg-raised)]/70 px-1.5 py-0.5 align-baseline text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                    <span dangerouslySetInnerHTML={{ __html: renderedHtml }} />
                </button>
            )}
        </NodeViewWrapper>
    );
};

export const InlineMathNode = Node.create({
    name: 'inlineMath',
    group: 'inline',
    inline: true,
    atom: true,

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
