import { Node, mergeAttributes } from '@tiptap/core';

export type CalloutVariant = 'info' | 'warn' | 'danger';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        callout: {
            setCallout: (variant?: CalloutVariant) => ReturnType;
            toggleCallout: (variant?: CalloutVariant) => ReturnType;
        };
    }
}

export const CalloutNode = Node.create({
    name: 'callout',
    group: 'block',
    content: 'block+',
    defining: true,

    addAttributes() {
        return {
            variant: {
                default: 'info' as CalloutVariant,
                parseHTML: (el) => (el.getAttribute('data-variant') as CalloutVariant) || 'info',
                renderHTML: (attrs) => ({ 'data-variant': attrs.variant })
            }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-callout]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, { 'data-callout': '', class: 'consider-callout' }),
            0
        ];
    },

    addCommands() {
        return {
            setCallout:
                (variant = 'info') =>
                ({ commands }) =>
                    commands.wrapIn(this.name, { variant }),
            toggleCallout:
                (variant = 'info') =>
                ({ commands }) =>
                    commands.toggleWrap(this.name, { variant })
        };
    }
});
