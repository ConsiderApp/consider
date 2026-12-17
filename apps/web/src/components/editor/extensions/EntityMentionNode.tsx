import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { FileText, User } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export interface EntityMentionAttrs {
    entityType: 'issue' | 'doc' | 'user';
    entityId: string;
    label: string;
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        entityMention: {
            insertEntityMention: (attrs: EntityMentionAttrs) => ReturnType;
        };
    }
}

const EntityMentionView = ({ node }: NodeViewProps) => {
    const navigate = useNavigate();
    const entityType = String(node.attrs.entityType ?? 'doc') as 'issue' | 'doc' | 'user';
    const entityId = String(node.attrs.entityId ?? '');
    const label = String(node.attrs.label ?? '');
    const prefix = entityType === 'issue' ? '#' : '@';

    const handleClick = () => {
        if (entityType === 'issue') {
            navigate(`/issues/${entityId}`);
        } else if (entityType === 'doc') {
            navigate(`/documents/${entityId}`);
        }
    };

    return (
        <NodeViewWrapper as="span" className="inline">
            {entityType === 'user' ? (
                <span className="mx-0.5 inline-flex items-center gap-1 rounded-[5px] border border-[var(--accent)]/30 bg-[var(--accent)]/12 px-1.5 py-0.5 align-baseline text-[12px] font-medium text-[var(--accent)]">
                    <User size={11} strokeWidth={1.75} className="shrink-0" />
                    <span>@{label}</span>
                </span>
            ) : (
                <button
                    type="button"
                    onClick={handleClick}
                    className="mx-0.5 inline-flex cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 py-0.5 align-baseline text-[12px] text-[var(--accent)] hover:border-[var(--border-strong)]"
                >
                    {entityType === 'doc' ? (
                        <FileText size={12} strokeWidth={1.5} className="shrink-0" />
                    ) : (
                        <span className="font-mono-tabular">{prefix}</span>
                    )}
                    <span className={entityType === 'issue' ? 'font-mono-tabular' : ''}>
                        {label}
                    </span>
                </button>
            )}
        </NodeViewWrapper>
    );
};

export const EntityMentionNode = Node.create({
    name: 'entityMention',
    group: 'inline',
    inline: true,
    atom: true,

    addAttributes() {
        return {
            entityType: { default: 'doc' },
            entityId: { default: '' },
            label: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'span[data-entity-mention]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['span', mergeAttributes(HTMLAttributes, { 'data-entity-mention': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(EntityMentionView);
    },

    addCommands() {
        return {
            insertEntityMention:
                (attrs: EntityMentionAttrs) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs },
                        { type: 'text', text: ' ' }
                    ])
        };
    }
});
