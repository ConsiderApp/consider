import { Node, mergeAttributes } from '@tiptap/core';
import {
    NodeViewContent,
    NodeViewWrapper,
    ReactNodeViewRenderer,
    type NodeViewProps
} from '@tiptap/react';
import { ChevronRight } from 'lucide-react';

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
        return [{ tag: 'summary' }, { tag: 'div[data-toggle-summary]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-toggle-summary': '',
                class: 'consider-toggle-summary'
            }),
            0
        ];
    },

    addKeyboardShortcuts() {
        return {
            // 토글 제목에서 Enter 시 토글을 펼치고 본문(toggleContent) 첫 줄로 이동
            Enter: () => {
                const { state, view } = this.editor;
                const { $from } = state.selection;
                if ($from.parent.type.name !== 'toggleSummary') return false;

                const toggleDepth = $from.depth - 1;
                const toggleNode = $from.node(toggleDepth);
                if (toggleNode.type.name !== 'toggleBlock') return false;

                const togglePos = $from.before(toggleDepth);
                const summarySize = toggleNode.child(0).nodeSize;
                const contentStartPos = togglePos + 1 + summarySize + 2;

                const tr = state.tr;
                if (!toggleNode.attrs.open) {
                    tr.setNodeMarkup(togglePos, undefined, { ...toggleNode.attrs, open: true });
                }
                const safePos = Math.min(contentStartPos, tr.doc.content.size);
                this.editor.commands.command(({ dispatch }) => {
                    if (dispatch) {
                        view.dispatch(tr);
                    }
                    return true;
                });
                return this.editor.commands.setTextSelection(safePos);
            },
            // 빈 토글 제목에서 Backspace 시 본문도 비어 있으면 일반 텍스트 단락으로 되돌림
            Backspace: () => {
                const { state } = this.editor;
                const { $from, empty } = state.selection;
                if (!empty || $from.parent.type.name !== 'toggleSummary' || $from.parentOffset !== 0) {
                    return false;
                }
                if ($from.parent.textContent.length > 0) return false;

                const toggleDepth = $from.depth - 1;
                const toggleNode = $from.node(toggleDepth);
                if (toggleNode.type.name !== 'toggleBlock') return false;
                const bodyNode = toggleNode.child(1);
                if (bodyNode.textContent.trim().length > 0) return false;

                const from = $from.before(toggleDepth);
                const to = $from.after(toggleDepth);
                return this.editor
                    .chain()
                    .deleteRange({ from, to })
                    .insertContentAt(from, { type: 'paragraph' })
                    .setTextSelection(from + 1)
                    .run();
            }
        };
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
    },

    addKeyboardShortcuts() {
        return {
            // 토글 내부 마지막 빈 줄에서 Enter 시 토글 바깥 아래 새 줄로 탈출
            Enter: () => {
                const { state } = this.editor;
                const { $from, empty } = state.selection;
                if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.content.size > 0) {
                    return false;
                }
                const contentDepth = $from.depth - 1;
                if (contentDepth < 2) return false;
                const contentNode = $from.node(contentDepth);
                if (contentNode.type.name !== 'toggleContent') return false;
                const isLastInContent = $from.index(contentDepth) === contentNode.childCount - 1;
                if (!isLastInContent || contentNode.childCount < 2) return false;

                const toggleDepth = contentDepth - 1;
                const toggleAfterPos = $from.after(toggleDepth);
                const emptyParaFrom = $from.before($from.depth);
                const emptyParaTo = $from.after($from.depth);
                const insertAt = toggleAfterPos - (emptyParaTo - emptyParaFrom);

                return this.editor
                    .chain()
                    .deleteRange({ from: emptyParaFrom, to: emptyParaTo })
                    .insertContentAt(insertAt, { type: 'paragraph' })
                    .setTextSelection(insertAt + 1)
                    .run();
            }
        };
    }
});

const ToggleBlockView = ({ node, updateAttributes }: NodeViewProps) => {
    const isOpen = node.attrs.open !== false;

    return (
        <NodeViewWrapper
            data-toggle-block=""
            data-open={isOpen ? 'true' : 'false'}
            className="consider-toggle flex items-start gap-1"
        >
            <button
                type="button"
                contentEditable={false}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    updateAttributes({ open: !isOpen });
                }}
                aria-label={isOpen ? 'Collapse toggle' : 'Expand toggle'}
                aria-expanded={isOpen}
                className="mt-[4px] flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
            >
                <ChevronRight
                    size={14}
                    strokeWidth={1.75}
                    className={`transition-transform duration-150 ${isOpen ? 'rotate-90' : ''}`}
                />
            </button>
            <NodeViewContent className="consider-toggle-body min-w-0 flex-1" />
        </NodeViewWrapper>
    );
};

export const ToggleBlockNode = Node.create({
    name: 'toggleBlock',
    group: 'block',
    content: 'toggleSummary toggleContent',
    defining: true,

    addAttributes() {
        return {
            open: {
                default: true,
                parseHTML: (el) =>
                    el.getAttribute('data-open') !== 'false' && el.getAttribute('open') !== 'false',
                renderHTML: (attrs) => ({
                    'data-open': attrs.open === false ? 'false' : 'true'
                })
            }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-toggle-block]' }, { tag: 'details[data-toggle-block]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return [
            'div',
            mergeAttributes(HTMLAttributes, {
                'data-toggle-block': '',
                class: 'consider-toggle'
            }),
            0
        ];
    },

    addNodeView() {
        return ReactNodeViewRenderer(ToggleBlockView);
    },

    addCommands() {
        return {
            insertToggleBlock:
                () =>
                ({ editor, commands }) => {
                    const insertPos = editor.state.selection.from;
                    const ok = commands.insertContent([
                        {
                            type: 'toggleBlock',
                            attrs: { open: true },
                            content: [
                                { type: 'toggleSummary' },
                                { type: 'toggleContent', content: [{ type: 'paragraph' }] }
                            ]
                        },
                        { type: 'paragraph' }
                    ]);
                    if (ok) {
                        // 커서를 토글 제목(toggleSummary) 안에 두어 바로 입력 가능하게 함
                        const target = Math.min(insertPos + 2, editor.state.doc.content.size);
                        editor.commands.setTextSelection(target);
                    }
                    return ok;
                }
        };
    }
});
