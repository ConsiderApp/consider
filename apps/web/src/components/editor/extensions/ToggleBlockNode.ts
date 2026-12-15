import { Node, mergeAttributes } from '@tiptap/core';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        toggleBlock: {
            insertToggleBlock: () => ReturnType;
        };
    }
}

export const ToggleSummaryNode = Node.create({
    name: 'toggleSummary',
    content: 'inline*',
    defining: true,

    parseHTML() {
        return [{ tag: 'summary' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['summary', mergeAttributes(HTMLAttributes, { class: 'consider-toggle-summary' }), 0];
    }
});

export const ToggleContentNode = Node.create({
    name: 'toggleContent',
    content: 'block+',
    defining: true,

    parseHTML() {
        return [{ tag: 'div[data-toggle-content]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-toggle-content': '',
                class: 'consider-toggle-content'
            }),
            0
        ];
    }
});

export const ToggleBlockNode = Node.create({
    name: 'toggleBlock',
    group: 'block',
    content: 'toggleSummary toggleContent',
    defining: true,

    addAttributes() {
        return {
            open: {
                default: true,
                parseHTML: (el) => el.hasAttribute('open'),
                renderHTML: (attrs) => (attrs.open ? { open: '' } : {})
            }
        };
    },

    parseHTML() {
        return [{ tag: 'details[data-toggle-block]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'details',
            mergeAttributes(HTMLAttributes, {
                'data-toggle-block': '',
                class: 'consider-toggle'
            }),
            0
        ];
    },

    addCommands() {
        return {
            insertToggleBlock:
                () =>
                ({ commands }) =>
                    commands.insertContent({
                        type: 'toggleBlock',
                        attrs: { open: true },
                        content: [
                            { type: 'toggleSummary', content: [{ type: 'text', text: 'Toggle' }] },
                            { type: 'toggleContent', content: [{ type: 'paragraph' }] }
                        ]
                    })
        };
    }
});
