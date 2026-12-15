import type { AttachmentDto, ProseMirrorDoc } from '@consider/shared';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    CheckSquare,
    ChevronRight,
    Code,
    Heading1,
    Heading2,
    Heading3,
    Image as ImageIcon,
    Info,
    List,
    ListOrdered,
    Minus,
    OctagonAlert,
    Plus,
    Quote,
    Table as TableIcon,
    Type
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.js';
import { BlockReorderExtension } from './extensions/BlockReorderExtension.js';
import { CalloutNode } from './extensions/CalloutNode.js';
import {
    ToggleBlockNode,
    ToggleContentNode,
    ToggleSummaryNode
} from './extensions/ToggleBlockNode.js';

const lowlight = createLowlight(common);

interface SlashState {
    open: boolean;
    query: string;
    from: number;
    to: number;
    top: number;
    left: number;
}

interface BlockEditorProps {
    docId: string;
    workspaceId: string;
    initialContent: ProseMirrorDoc;
    onChange: (nextContent: ProseMirrorDoc) => void;
    onUploadStatus?: (status: 'idle' | 'uploading' | 'error') => void;
    editorRef?: React.MutableRefObject<Editor | null>;
}

const BlockEditor = ({
    docId,
    workspaceId,
    initialContent,
    onChange,
    onUploadStatus,
    editorRef
}: BlockEditorProps) => {
    const { t } = useI18n();
    const isComposingRef = useRef(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [slash, setSlash] = useState<SlashState>({
        open: false,
        query: '',
        from: 0,
        to: 0,
        top: 0,
        left: 0
    });
    const [slashIdx, setSlashIdx] = useState(0);

    const uploadImageFile = useCallback(
        async (file: File): Promise<string | null> => {
            onUploadStatus?.('uploading');
            try {
                const form = new FormData();
                form.append('file', file);
                const res = await fetch(`/api/v1/w/${workspaceId}/uploads`, {
                    method: 'POST',
                    credentials: 'include',
                    body: form
                });
                if (!res.ok) {
                    onUploadStatus?.('error');
                    return null;
                }
                const payload = (await res.json()) as { data: AttachmentDto };
                onUploadStatus?.('idle');
                return payload.data.url;
            } catch {
                onUploadStatus?.('error');
                return null;
            }
        },
        [onUploadStatus, workspaceId]
    );

    const detectSlashTrigger = useCallback((ed: Editor) => {
        if (isComposingRef.current) {
            return;
        }
        const { selection } = ed.state;
        if (!selection.empty) {
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
            return;
        }

        const { $from } = selection;
        if ($from.parent.type.name === 'codeBlock') {
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
            return;
        }

        const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
        const match = /(?:^|\s)\/([^\s/]*)$/.exec(textBefore);

        if (!match) {
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
            return;
        }

        const query = match[1] ?? '';
        const slashFrom = $from.pos - query.length - 1;
        const coords = ed.view.coordsAtPos($from.pos);

        setSlash({
            open: true,
            query,
            from: slashFrom,
            to: $from.pos,
            top: coords.bottom + 6,
            left: Math.min(coords.left, window.innerWidth - 260)
        });
        setSlashIdx(0);
    }, []);

    const editor = useEditor(
        {
            extensions: [
                StarterKit.configure({
                    codeBlock: false,
                    heading: { levels: [1, 2, 3] }
                }),
                CodeBlockLowlight.configure({ lowlight }),
                Placeholder.configure({
                    placeholder: t('editor.placeholder')
                }),
                TaskList,
                TaskItem.configure({ nested: true }),
                Table.configure({ resizable: false }),
                TableRow,
                TableHeader,
                TableCell,
                Image.configure({ inline: false }),
                Link.configure({ openOnClick: false, autolink: true }),
                CalloutNode,
                ToggleBlockNode,
                ToggleSummaryNode,
                ToggleContentNode,
                BlockReorderExtension
            ],
            content: initialContent,
            onUpdate: ({ editor: ed }) => {
                onChange(ed.getJSON() as ProseMirrorDoc);
                detectSlashTrigger(ed);
            },
            onSelectionUpdate: ({ editor: ed }) => {
                detectSlashTrigger(ed);
            },
            editorProps: {
                handlePaste: (view, event) => {
                    const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
                        f.type.startsWith('image/')
                    );
                    if (files.length === 0) {
                        return false;
                    }
                    event.preventDefault();
                    for (const file of files) {
                        void uploadImageFile(file).then((url) => {
                            if (url) {
                                view.dispatch(
                                    view.state.tr.replaceSelectionWith(
                                        view.state.schema.nodes.image!.create({
                                            src: url,
                                            alt: file.name
                                        })
                                    )
                                );
                            }
                        });
                    }
                    return true;
                },
                handleDrop: (view, event) => {
                    const files = Array.from(event.dataTransfer?.files ?? []).filter((f) =>
                        f.type.startsWith('image/')
                    );
                    if (files.length === 0) {
                        return false;
                    }
                    event.preventDefault();
                    const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
                    for (const file of files) {
                        void uploadImageFile(file).then((url) => {
                            if (url) {
                                const node = view.state.schema.nodes.image!.create({
                                    src: url,
                                    alt: file.name
                                });
                                const tr = pos
                                    ? view.state.tr.insert(pos.pos, node)
                                    : view.state.tr.replaceSelectionWith(node);
                                view.dispatch(tr);
                            }
                        });
                    }
                    return true;
                }
            }
        },
        [docId]
    );

    useEffect(() => {
        if (editorRef) {
            editorRef.current = editor;
        }
    }, [editor, editorRef]);

    // 한글 IME 조합 구간 동안 슬래시 트리거 및 키 인터셉트 차단
    useEffect(() => {
        if (!editor) {
            return;
        }
        const dom = editor.view.dom;
        const onStart = () => {
            isComposingRef.current = true;
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
        };
        const onEnd = () => {
            isComposingRef.current = false;
        };
        dom.addEventListener('compositionstart', onStart);
        dom.addEventListener('compositionend', onEnd);
        return () => {
            dom.removeEventListener('compositionstart', onStart);
            dom.removeEventListener('compositionend', onEnd);
        };
    }, [editor]);

    const blockCommands = useMemo(
        () => [
            {
                id: 'paragraph',
                label: t('editor.blocks.paragraph'),
                keywords: 'text paragraph 본문 텍스트',
                icon: Type,
                run: (ed: Editor) => ed.chain().focus().setParagraph().run()
            },
            {
                id: 'h1',
                label: t('editor.blocks.h1'),
                keywords: 'h1 heading 1 제목',
                icon: Heading1,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 1 }).run()
            },
            {
                id: 'h2',
                label: t('editor.blocks.h2'),
                keywords: 'h2 heading 2 제목',
                icon: Heading2,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 2 }).run()
            },
            {
                id: 'h3',
                label: t('editor.blocks.h3'),
                keywords: 'h3 heading 3 제목',
                icon: Heading3,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 3 }).run()
            },
            {
                id: 'bullet',
                label: t('editor.blocks.bulletList'),
                keywords: 'bullet list ul 목록 글머리',
                icon: List,
                run: (ed: Editor) => ed.chain().focus().toggleBulletList().run()
            },
            {
                id: 'ordered',
                label: t('editor.blocks.orderedList'),
                keywords: 'ordered numbered list ol 번호',
                icon: ListOrdered,
                run: (ed: Editor) => ed.chain().focus().toggleOrderedList().run()
            },
            {
                id: 'task',
                label: t('editor.blocks.taskList'),
                keywords: 'todo task checklist 체크리스트 할일',
                icon: CheckSquare,
                run: (ed: Editor) => ed.chain().focus().toggleTaskList().run()
            },
            {
                id: 'quote',
                label: t('editor.blocks.blockquote'),
                keywords: 'quote blockquote 인용',
                icon: Quote,
                run: (ed: Editor) => ed.chain().focus().toggleBlockquote().run()
            },
            {
                id: 'callout-info',
                label: t('editor.blocks.calloutInfo'),
                keywords: 'callout info note 콜아웃 안내',
                icon: Info,
                run: (ed: Editor) => ed.chain().focus().setCallout('info').run()
            },
            {
                id: 'callout-warn',
                label: t('editor.blocks.calloutWarn'),
                keywords: 'callout warn warning 콜아웃 주의',
                icon: AlertTriangle,
                run: (ed: Editor) => ed.chain().focus().setCallout('warn').run()
            },
            {
                id: 'callout-danger',
                label: t('editor.blocks.calloutDanger'),
                keywords: 'callout danger error 콜아웃 경고',
                icon: OctagonAlert,
                run: (ed: Editor) => ed.chain().focus().setCallout('danger').run()
            },
            {
                id: 'code',
                label: t('editor.blocks.codeBlock'),
                keywords: 'code block snippet 코드',
                icon: Code,
                run: (ed: Editor) => ed.chain().focus().toggleCodeBlock().run()
            },
            {
                id: 'table',
                label: t('editor.blocks.table'),
                keywords: 'table grid 표',
                icon: TableIcon,
                run: (ed: Editor) =>
                    ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            },
            {
                id: 'toggle',
                label: t('editor.blocks.toggle'),
                keywords: 'toggle details collapse 토글 접기',
                icon: ChevronRight,
                run: (ed: Editor) => ed.chain().focus().insertToggleBlock().run()
            },
            {
                id: 'divider',
                label: t('editor.blocks.divider'),
                keywords: 'divider hr line 구분선',
                icon: Minus,
                run: (ed: Editor) => ed.chain().focus().setHorizontalRule().run()
            },
            {
                id: 'image',
                label: t('editor.blocks.image'),
                keywords: 'image photo upload 이미지 사진',
                icon: ImageIcon,
                run: () => {
                    fileInputRef.current?.click();
                }
            }
        ],
        [t]
    );

    const filteredCommands = useMemo(() => {
        const q = slash.query.trim().toLowerCase();
        if (!q) {
            return blockCommands;
        }
        return blockCommands.filter(
            (c) => c.label.toLowerCase().includes(q) || c.keywords.toLowerCase().includes(q)
        );
    }, [blockCommands, slash.query]);

    const runSlashCommand = useCallback(
        (index: number) => {
            if (!editor) {
                return;
            }
            const item = filteredCommands[index];
            if (!item) {
                return;
            }
            if (slash.to > slash.from) {
                editor.chain().focus().deleteRange({ from: slash.from, to: slash.to }).run();
            }
            item.run(editor);
            setSlash((prev) => ({ ...prev, open: false }));
        },
        [editor, filteredCommands, slash.from, slash.to]
    );

    useEffect(() => {
        if (!slash.open) {
            return;
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing) {
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                setSlash((prev) => ({ ...prev, open: false }));
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSlashIdx((i) =>
                    filteredCommands.length ? (i + 1) % filteredCommands.length : 0
                );
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSlashIdx((i) =>
                    filteredCommands.length
                        ? (i - 1 + filteredCommands.length) % filteredCommands.length
                        : 0
                );
            } else if (e.key === 'Enter') {
                e.preventDefault();
                runSlashCommand(slashIdx);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [filteredCommands.length, runSlashCommand, slash.open, slashIdx]);

    const openManualInsertMenu = () => {
        if (!editor) {
            return;
        }
        const pos = editor.state.selection.from;
        const coords = editor.view.coordsAtPos(pos);
        setSlash({
            open: true,
            query: '',
            from: pos,
            to: pos,
            top: coords.bottom + 6,
            left: Math.min(coords.left, window.innerWidth - 260)
        });
        setSlashIdx(0);
    };

    const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !editor) {
            return;
        }
        const url = await uploadImageFile(file);
        if (url) {
            editor.chain().focus().setImage({ src: url, alt: file.name }).run();
        }
    };

    return (
        <div className="consider-editor relative">
            <div className="mb-3 flex items-center gap-1 border-b border-[var(--border-hairline)] pb-2">
                <button
                    type="button"
                    onClick={openManualInsertMenu}
                    title={t('editor.insertBlock')}
                    className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    <Plus size={15} strokeWidth={1.5} />
                    <span>{t('editor.insertBlock')}</span>
                </button>
                <div className="mx-1 h-4 w-px bg-[var(--border-hairline)]" />
                <button
                    type="button"
                    onClick={() => editor?.commands.moveCurrentBlock('up')}
                    title={t('editor.moveBlockUp')}
                    aria-label={t('editor.moveBlockUp')}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    <ArrowUp size={15} strokeWidth={1.5} />
                </button>
                <button
                    type="button"
                    onClick={() => editor?.commands.moveCurrentBlock('down')}
                    title={t('editor.moveBlockDown')}
                    aria-label={t('editor.moveBlockDown')}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    <ArrowDown size={15} strokeWidth={1.5} />
                </button>
                <div className="mx-1 h-4 w-px bg-[var(--border-hairline)]" />
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title={t('editor.blocks.image')}
                    aria-label={t('editor.blocks.image')}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    <ImageIcon size={15} strokeWidth={1.5} />
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleFilePicked}
                    className="hidden"
                />
            </div>

            <EditorContent editor={editor} />

            {slash.open ? (
                <div
                    style={{ top: slash.top, left: slash.left }}
                    className="fixed z-50 max-h-[300px] w-[240px] overflow-y-auto rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5"
                    role="listbox"
                >
                    {filteredCommands.length === 0 ? (
                        <div className="px-2.5 py-3 text-center text-[12px] text-[var(--text-muted)]">
                            {t('editor.slashEmpty')}
                        </div>
                    ) : (
                        filteredCommands.map((cmd, idx) => {
                            const Icon = cmd.icon;
                            const isActive = idx === slashIdx;
                            return (
                                <button
                                    key={cmd.id}
                                    type="button"
                                    role="option"
                                    aria-selected={isActive}
                                    onMouseEnter={() => setSlashIdx(idx)}
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                        runSlashCommand(idx);
                                    }}
                                    className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[13px] ${
                                        isActive
                                            ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]'
                                    }`}
                                >
                                    <Icon
                                        size={15}
                                        strokeWidth={1.5}
                                        className="shrink-0 text-[var(--text-muted)]"
                                    />
                                    <span className="truncate">{cmd.label}</span>
                                </button>
                            );
                        })
                    )}
                </div>
            ) : null}
        </div>
    );
};

export default BlockEditor;
