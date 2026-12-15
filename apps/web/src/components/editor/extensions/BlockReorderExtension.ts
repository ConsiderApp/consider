import { Extension } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        blockReorder: {
            moveCurrentBlock: (direction: 'up' | 'down') => ReturnType;
        };
    }
}

// 드래그 핸들의 키보드 대안 (Alt+↑ / Alt+↓로 최상위 블록 순서 이동 — WCAG 2.5.7 준수)
export const BlockReorderExtension = Extension.create({
    name: 'blockReorder',

    addCommands() {
        return {
            moveCurrentBlock:
                (direction) =>
                ({ state, dispatch }) => {
                    const { $from } = state.selection;
                    if ($from.depth < 1) {
                        return false;
                    }
                    const index = $from.index(0);
                    const doc = state.doc;
                    const targetIndex = direction === 'up' ? index - 1 : index + 1;
                    if (targetIndex < 0 || targetIndex >= doc.childCount) {
                        return false;
                    }

                    const curNode = doc.child(index);
                    const curStart = $from.before(1);
                    const curEnd = $from.after(1);
                    const offsetInside = $from.pos - curStart;

                    if (!dispatch) {
                        return true;
                    }

                    const tr = state.tr;
                    if (direction === 'up') {
                        const prevNode = doc.child(targetIndex);
                        const prevStart = curStart - prevNode.nodeSize;
                        tr.delete(curStart, curEnd);
                        tr.insert(prevStart, curNode);
                        const nextPos = Math.min(prevStart + offsetInside, tr.doc.content.size);
                        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
                    } else {
                        const nextNode = doc.child(targetIndex);
                        const insertAt = curStart + nextNode.nodeSize;
                        tr.delete(curStart, curEnd);
                        tr.insert(insertAt, curNode);
                        const nextPos = Math.min(insertAt + offsetInside, tr.doc.content.size);
                        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
                    }

                    dispatch(tr.scrollIntoView());
                    return true;
                }
        };
    },

    addKeyboardShortcuts() {
        return {
            'Alt-ArrowUp': () => this.editor.commands.moveCurrentBlock('up'),
            'Alt-ArrowDown': () => this.editor.commands.moveCurrentBlock('down')
        };
    }
});
