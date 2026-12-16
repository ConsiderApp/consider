import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Calendar } from 'lucide-react';
import { useState } from 'react';

function todayIsoDate(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        inlineDate: {
            insertInlineDate: (date?: string) => ReturnType;
        };
    }
}

const InlineDateView = ({ node, updateAttributes }: NodeViewProps) => {
    const date = String(node.attrs.date || todayIsoDate());
    const [editing, setEditing] = useState(false);

    return (
        <NodeViewWrapper as="span" className="relative inline">
            {editing ? (
                <input
                    autoFocus
                    type="date"
                    value={date}
                    onChange={(e) => {
                        if (e.target.value) {
                            updateAttributes({ date: e.target.value });
                        }
                        setEditing(false);
                    }}
                    onBlur={() => setEditing(false)}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' || e.key === 'Enter') {
                            setEditing(false);
                        }
                    }}
                    className="font-mono-tabular mx-0.5 h-6 rounded-[5px] border border-[var(--accent)] bg-[var(--bg-surface)] px-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none"
                />
            ) : (
                <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="font-mono-tabular mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 align-baseline text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                    <Calendar size={11} strokeWidth={1.6} className="shrink-0 text-[var(--text-muted)]" />
                    <span>{date}</span>
                </button>
            )}
        </NodeViewWrapper>
    );
};

export const InlineDateNode = Node.create({
    name: 'inlineDate',
    group: 'inline',
    inline: true,
    atom: true,

    addAttributes() {
        return {
            date: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'span[data-inline-date]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['span', mergeAttributes(HTMLAttributes, { 'data-inline-date': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(InlineDateView);
    },

    addCommands() {
        return {
            insertInlineDate:
                (date?: string) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs: { date: date || todayIsoDate() } },
                        { type: 'text', text: ' ' }
                    ])
        };
    }
});
