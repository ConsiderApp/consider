import type {
    AttachmentDto,
    DocPresenceUserDto,
    DocumentDetailDto,
    IssueSummaryDto,
    ProseMirrorDoc,
    SearchHitDto
} from '@consider/shared';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { TextSelection } from '@tiptap/pm/state';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
    AlertTriangle,
    ArrowDown,
    ArrowUp,
    AtSign,
    Bookmark,
    Calendar,
    CheckSquare,
    ChevronRight,
    Code,
    CornerDownLeft,
    ExternalLink,
    FilePlus2,
    FileText,
    Film,
    GripVertical,
    Heading1,
    Heading2,
    Heading3,
    Heading4,
    Image as ImageIcon,
    Info,
    Link2,
    List,
    ListOrdered,
    Minus,
    OctagonAlert,
    Plus,
    Quote,
    Sigma,
    Smile,
    SquarePlus,
    Table as TableIcon,
    Trash2,
    Type,
    Upload,
    User
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { BlockReorderExtension } from './extensions/BlockReorderExtension.js';
import { CalloutNode } from './extensions/CalloutNode.js';
import { ConsiderCodeBlock } from './extensions/CodeBlockNode.js';
import { EntityMentionNode } from './extensions/EntityMentionNode.js';
import { ImageBlockNode } from './extensions/ImageBlockNode.js';
import { InlineDateNode } from './extensions/InlineDateNode.js';
import { InlineMathNode, type InlineMathEditRequest } from './extensions/InlineMathNode.js';
import { IssueEmbedNode } from './extensions/IssueEmbedNode.js';
import {
    LinkEmbedNode,
    LinkMentionNode,
    parseExternalHttpUrl
} from './extensions/LinkNodes.js';
import { PendingBlockNode, type PendingBlockKind } from './extensions/PendingBlockNode.js';
import {
    ToggleBlockNode,
    ToggleContentNode,
    ToggleSummaryNode
} from './extensions/ToggleBlockNode.js';
import { parseVideoSource, VideoNode } from './extensions/VideoNode.js';
import {
    getTrailingEmptyTrimRange,
    trimTrailingEmptyBlocksJson
} from './trailingEmptyBlocks.js';

const lowlight = createLowlight(common);
const BLOCK_DRAG_MIME = 'application/x-consider-block';
const EMPTY_COLLABORATORS: DocPresenceUserDto[] = [];
const DRAG_SCROLL_EDGE_PX = 88;
const DRAG_SCROLL_MAX_SPEED = 18;

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
    let cur = el?.parentElement ?? null;
    while (cur) {
        const style = window.getComputedStyle(cur);
        if (
            (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
            cur.scrollHeight > cur.clientHeight
        ) {
            return cur;
        }
        cur = cur.parentElement;
    }
    return null;
}

function clampPopoverPosition(
    coords: { top: number; bottom: number; left: number },
    width = 360,
    height = 120
): { top: number; left: number } {
    const top = Math.max(
        12,
        Math.min(coords.bottom + 8, window.innerHeight - height - 12)
    );
    const left = Math.max(12, Math.min(coords.left, window.innerWidth - width - 12));
    return { top, left };
}

const QUICK_EMOJIS = [
    '😀', '😊', '😂', '🤔', '🙌', '👍', '👏', '🔥',
    '✅', '❌', '⚠️', '💡', '📌', '📝', '📎', '🚀',
    '🎯', '⚡', '🛠️', '🐛', '🔒', '🔑', '📊', '📅',
    '💬', '📢', '🎉', '❤️', '⭐', '👀', '🙏', '✨',
    '➡️', '⬆️', '⬇️', '🔄', '1️⃣', '2️⃣', '3️⃣', '4️⃣'
] as const;

type SlashCategory = 'basic' | 'media' | 'inline';

interface SlashState {
    open: boolean;
    query: string;
    from: number;
    to: number;
    top: number;
    left: number;
}

interface MentionState {
    open: boolean;
    trigger: '#' | '@';
    searchType?: 'issue' | 'mention' | 'doc' | 'user';
    query: string;
    from: number;
    to: number;
    top: number;
    left: number;
}

interface GutterState {
    visible: boolean;
    top: number;
    blockIndex: number;
}

interface DropIndicatorState {
    insertIndex: number;
    top: number;
}

interface PastedLinkMenuState {
    open: boolean;
    url: string;
    host: string;
    label: string;
    from: number;
    to: number;
    top: number;
    left: number;
}

interface PendingPromptState {
    kind: PendingBlockKind;
    inlineInsertPos: number | null;
    editingMathPos: number | null;
    originalFormula: string | null;
    imageTab: 'upload' | 'link';
    value: string;
    error: string | null;
    submitting: boolean;
    anchor: { top: number; left: number };
}

interface BlockEditorProps {
    docId: string;
    workspaceId: string;
    initialContent: ProseMirrorDoc;
    onChange: (nextContent: ProseMirrorDoc) => void;
    onUploadStatus?: (status: 'idle' | 'uploading' | 'error') => void;
    onSubPageCreated?: (created: DocumentDetailDto) => void;
    onMentionUser?: (userId: string) => void;
    onPointerMove?: (x: number, y: number, isTyping: boolean) => void;
    remoteCollaborators?: DocPresenceUserDto[];
    externalSync?: { seq: number; contentJson: ProseMirrorDoc } | null;
    editorRef?: React.MutableRefObject<Editor | null>;
    enableIssueIntegration?: boolean;
    maxUploadMb?: number;
    editable?: boolean;
}

const BlockEditor = ({
    docId,
    workspaceId,
    initialContent,
    onChange,
    onUploadStatus,
    onSubPageCreated,
    onMentionUser,
    onPointerMove,
    remoteCollaborators = EMPTY_COLLABORATORS,
    externalSync = null,
    editorRef,
    enableIssueIntegration = true,
    maxUploadMb = 10,
    editable = true
}: BlockEditorProps) => {
    const { t } = useI18n();
    const containerRef = useRef<HTMLDivElement>(null);
    const isComposingRef = useRef(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const dragBlockIdxRef = useRef<number | null>(null);
    const dragClientYRef = useRef<number | null>(null);
    const dragScrollRafRef = useRef<number | null>(null);
    const didDragRef = useRef(false);
    const trimmingRef = useRef(false);
    const applyingRemoteRef = useRef(false);
    const promptActiveRef = useRef(false);
    const promptInsertPosRef = useRef<number | null>(null);
    const filePickingRef = useRef(false);
    const openEditMathRef = useRef<((req: InlineMathEditRequest) => void) | null>(null);
    const maxUploadMbRef = useRef(maxUploadMb);
    maxUploadMbRef.current = maxUploadMb;
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onPointerMoveRef = useRef(onPointerMove);
    onPointerMoveRef.current = onPointerMove;
    const onMentionUserRef = useRef(onMentionUser);
    onMentionUserRef.current = onMentionUser;

    const [gutter, setGutter] = useState<GutterState>({ visible: false, top: 0, blockIndex: 0 });
    const [blockMenuOpen, setBlockMenuOpen] = useState(false);
    const [dropIndicator, setDropIndicator] = useState<DropIndicatorState | null>(null);
    const [uploadErrorMsg, setUploadErrorMsg] = useState<string | null>(null);

    const [slash, setSlash] = useState<SlashState>({
        open: false,
        query: '',
        from: 0,
        to: 0,
        top: 0,
        left: 0
    });
    const [slashIdx, setSlashIdx] = useState(0);

    const [mention, setMention] = useState<MentionState>({
        open: false,
        trigger: '#',
        query: '',
        from: 0,
        to: 0,
        top: 0,
        left: 0
    });
    const [mentionHits, setMentionHits] = useState<SearchHitDto[]>([]);
    const [mentionIdx, setMentionIdx] = useState(0);

    const [pendingPrompt, setPendingPrompt] = useState<PendingPromptState | null>(null);
    const [creatingIssue, setCreatingIssue] = useState(false);
    const [emojiPicker, setEmojiPicker] = useState<{ open: boolean; top: number; left: number }>({
        open: false,
        top: 0,
        left: 0
    });
    const [pastedLinkMenu, setPastedLinkMenu] = useState<PastedLinkMenuState>({
        open: false,
        url: '',
        host: '',
        label: '',
        from: 0,
        to: 0,
        top: 0,
        left: 0
    });
    const [selectionBar, setSelectionBar] = useState<{ open: boolean; top: number; left: number }>({
        open: false,
        top: 0,
        left: 0
    });

    promptActiveRef.current =
        pendingPrompt !== null ||
        emojiPicker.open ||
        pastedLinkMenu.open ||
        filePickingRef.current;

    const showUploadError = useCallback((msg: string) => {
        setUploadErrorMsg(msg);
        window.setTimeout(() => {
            setUploadErrorMsg((cur) => (cur === msg ? null : cur));
        }, 5000);
    }, []);

    const uploadImageFile = useCallback(
        async (file: File): Promise<string | null> => {
            const limitMb = maxUploadMbRef.current;
            const maxBytes = limitMb * 1024 * 1024;
            if (file.size > maxBytes) {
                onUploadStatus?.('error');
                showUploadError(t('docs.uploadTooLarge').replace('{maxMb}', String(limitMb)));
                return null;
            }
            setUploadErrorMsg(null);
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
                    const errBody = (await res.json().catch(() => null)) as {
                        error?: { code?: string; details?: { maxMb?: number } };
                    } | null;
                    if (errBody?.error?.code === 'ERR_UPLOAD_TOO_LARGE') {
                        showUploadError(
                            t('docs.uploadTooLarge').replace(
                                '{maxMb}',
                                String(errBody.error.details?.maxMb ?? limitMb)
                            )
                        );
                    } else if (errBody?.error?.code) {
                        showUploadError(t(`errors.${errBody.error.code}`));
                    }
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
        [onUploadStatus, showUploadError, t, workspaceId]
    );

    const syncGutterToSelection = useCallback((ed: Editor) => {
        const wrapper = containerRef.current;
        if (!wrapper) return;
        const { $from } = ed.state.selection;
        if ($from.depth < 1) return;
        const blockIndex = $from.index(0);
        const pmRoot = wrapper.querySelector('.ProseMirror');
        const blockEl = pmRoot?.children[blockIndex];
        if (blockEl instanceof HTMLElement) {
            const wRect = wrapper.getBoundingClientRect();
            const bRect = blockEl.getBoundingClientRect();
            setGutter({
                visible: true,
                top: Math.max(0, bRect.top - wRect.top + 2),
                blockIndex
            });
        }
    }, []);

    // 커서 아래(또는 blur 시 문서 끝)의 비어 있는 하단 블록 자동 삭제
    const pruneTrailingEmptyBlocks = useCallback((ed: Editor, onBlur: boolean) => {
        if (trimmingRef.current || isComposingRef.current) {
            return;
        }
        const activeBlockIndex = onBlur
            ? null
            : ed.state.selection.$from.depth >= 1
              ? ed.state.selection.$from.index(0)
              : null;

        const range = getTrailingEmptyTrimRange(ed.state.doc, activeBlockIndex);
        if (!range) {
            return;
        }
        trimmingRef.current = true;
        try {
            const tr = ed.state.tr.delete(range.from, range.to).setMeta('addToHistory', false);
            ed.view.dispatch(tr);
        } finally {
            trimmingRef.current = false;
        }
    }, []);

    const detectTriggers = useCallback(
        (ed: Editor) => {
            if (isComposingRef.current) {
                return;
            }
            const { selection } = ed.state;
            if (!selection.empty && enableIssueIntegration) {
                const coords = ed.view.coordsAtPos(selection.from);
                setSelectionBar({
                    open: true,
                    top: Math.max(12, coords.top - 38),
                    left: Math.min(coords.left, window.innerWidth - 220)
                });
                setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
                setMention((prev) => (prev.open ? { ...prev, open: false } : prev));
                return;
            }
            setSelectionBar((prev) => (prev.open ? { ...prev, open: false } : prev));

            const { $from } = selection;
            if ($from.parent.type.name === 'codeBlock') {
                setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
                setMention((prev) => (prev.open ? { ...prev, open: false } : prev));
                return;
            }

            const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');

            const slashMatch = /(?:^|\s)\/([^\s/]*)$/.exec(textBefore);
            if (slashMatch) {
                const query = slashMatch[1] ?? '';
                const slashFrom = $from.pos - query.length - 1;
                const coords = ed.view.coordsAtPos($from.pos);
                setMention((prev) => (prev.open ? { ...prev, open: false } : prev));
                setSlash({
                    open: true,
                    query,
                    from: slashFrom,
                    to: $from.pos,
                    top: coords.bottom + 6,
                    left: Math.min(coords.left, window.innerWidth - 260)
                });
                setSlashIdx(0);
                return;
            }
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));

            const mentionMatch = /(?:^|\s)([#@])([^\s#@]*)$/.exec(textBefore);
            if (mentionMatch?.[1]) {
                const trigger = mentionMatch[1] as '#' | '@';
                const query = mentionMatch[2] ?? '';
                const fromPos = $from.pos - query.length - 1;
                const coords = ed.view.coordsAtPos($from.pos);
                setMention({
                    open: true,
                    trigger,
                    query,
                    from: fromPos,
                    to: $from.pos,
                    top: coords.bottom + 6,
                    left: Math.min(coords.left, window.innerWidth - 280)
                });
                setMentionIdx(0);
                return;
            }
            setMention((prev) => (prev.open ? { ...prev, open: false } : prev));
        },
        [enableIssueIntegration]
    );

    const editor = useEditor(
        {
            extensions: [
                StarterKit.configure({
                    codeBlock: false,
                    heading: { levels: [1, 2, 3, 4] }
                }),
                ConsiderCodeBlock.configure({ lowlight, defaultLanguage: 'plaintext' }),
                Placeholder.configure({
                    placeholder: t('editor.placeholder')
                }),
                TaskList,
                TaskItem.configure({ nested: true }),
                Table.configure({ resizable: false }),
                TableRow,
                TableHeader,
                TableCell,
                ImageBlockNode,
                VideoNode,
                Link.configure({
                    openOnClick: false,
                    autolink: true,
                    validate: (href) => /^(https?:\/\/|mailto:)/i.test(href)
                }),
                LinkEmbedNode,
                LinkMentionNode,
                PendingBlockNode,
                CalloutNode,
                ToggleBlockNode,
                ToggleSummaryNode,
                ToggleContentNode,
                IssueEmbedNode.configure({ workspaceId }),
                EntityMentionNode,
                InlineDateNode,
                InlineMathNode.configure({
                    onEditRequest: (req) => {
                        if (editable) openEditMathRef.current?.(req);
                    }
                }),
                BlockReorderExtension
            ],
            editable,
            content: initialContent,
            onUpdate: ({ editor: ed, transaction }) => {
                if (applyingRemoteRef.current || transaction.getMeta('skipSync')) return;
                // 임시 플레이스홀더 블록이 열려 있는 동안에는 DB 자동저장/라이브 중계를 보류
                let hasPendingBlock = false;
                ed.state.doc.forEach((child) => {
                    if (child.type.name === 'pendingBlock') {
                        hasPendingBlock = true;
                    }
                });
                if (hasPendingBlock) return;
                setPastedLinkMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
                onChangeRef.current(trimTrailingEmptyBlocksJson(ed.getJSON() as ProseMirrorDoc));
                detectTriggers(ed);
                syncGutterToSelection(ed);
                const wrapper = containerRef.current;
                if (wrapper && onPointerMoveRef.current) {
                    try {
                        const coords = ed.view.coordsAtPos(ed.state.selection.from);
                        const wRect = wrapper.getBoundingClientRect();
                        onPointerMoveRef.current(
                            Math.round(coords.left - wRect.left),
                            Math.round(coords.top - wRect.top),
                            true
                        );
                    } catch {
                        // ignore transient pos lookup errors
                    }
                }
            },
            onSelectionUpdate: ({ editor: ed }) => {
                if (applyingRemoteRef.current) return;
                if (!promptActiveRef.current) {
                    pruneTrailingEmptyBlocks(ed, false);
                }
                detectTriggers(ed);
                syncGutterToSelection(ed);
                const wrapper = containerRef.current;
                if (ed.isFocused && wrapper && onPointerMoveRef.current) {
                    try {
                        const coords = ed.view.coordsAtPos(ed.state.selection.from);
                        const wRect = wrapper.getBoundingClientRect();
                        onPointerMoveRef.current(
                            Math.round(coords.left - wRect.left),
                            Math.round(coords.top - wRect.top),
                            true
                        );
                    } catch {
                        // ignore transient pos lookup errors
                    }
                }
            },
            onBlur: ({ editor: ed }) => {
                // 인라인 입력창·이모지·파일 선택기·링크 메뉴가 열려 있을 때는 현재 빈 블록을 보존
                if (!promptActiveRef.current) {
                    pruneTrailingEmptyBlocks(ed, true);
                }
            },
            editorProps: {
                handlePaste: (view, event) => {
                    const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
                        f.type.startsWith('image/')
                    );
                    if (files.length > 0) {
                        event.preventDefault();
                        for (const file of files) {
                            void uploadImageFile(file).then((url) => {
                                if (!url) return;
                                const { state } = view;
                                const imgNode = state.schema.nodes.image!.create({
                                    src: url,
                                    alt: file.name
                                });
                                const paraNode = state.schema.nodes.paragraph!.create();
                                const { $from } = state.selection;
                                const insertPos =
                                    $from.depth >= 1 ? $from.after(1) : state.doc.content.size;
                                const isEmptyCurrentBlock =
                                    $from.depth === 1 &&
                                    $from.parent.type.name === 'paragraph' &&
                                    $from.parent.content.size === 0;
                                const tr = isEmptyCurrentBlock
                                    ? state.tr.replaceWith(
                                          $from.before(1),
                                          $from.after(1),
                                          [imgNode, paraNode]
                                      )
                                    : state.tr.insert(insertPos, [imgNode, paraNode]);
                                view.dispatch(tr);
                            });
                        }
                        return true;
                    }

                    // 단독 http(s) URL 붙여넣기: 클릭 가능한 링크로 삽입하고 노션 스타일 선택 메뉴(URL/임베드/멘션) 표시
                    const plain = event.clipboardData?.getData('text/plain')?.trim() ?? '';
                    const parsedUrl = parseExternalHttpUrl(plain);
                    if (parsedUrl && view.state.selection.$from.parent.type.name !== 'codeBlock') {
                        event.preventDefault();
                        const { from, to } = view.state.selection;
                        const linkMark = view.state.schema.marks.link?.create({
                            href: parsedUrl.url
                        });
                        const textNode = view.state.schema.text(
                            parsedUrl.url,
                            linkMark ? [linkMark] : undefined
                        );
                        view.dispatch(view.state.tr.replaceWith(from, to, textNode));
                        const insertedTo = from + parsedUrl.url.length;
                        requestAnimationFrame(() => {
                            try {
                                const coords = view.coordsAtPos(insertedTo);
                                const anchor = clampPopoverPosition(coords, 224, 136);
                                setPastedLinkMenu({
                                    open: true,
                                    url: parsedUrl.url,
                                    host: parsedUrl.host,
                                    label: parsedUrl.label,
                                    from,
                                    to: insertedTo,
                                    top: anchor.top,
                                    left: anchor.left
                                });
                            } catch {
                                // ignore transient coords lookup
                            }
                        });
                        return true;
                    }

                    return false;
                },
                handleDrop: (view, event) => {
                    // 블록 핸들 드래그는 래퍼 onDrop이 처리하므로 ProseMirror 기본 드롭 무시
                    if (
                        dragBlockIdxRef.current !== null ||
                        event.dataTransfer?.types.includes(BLOCK_DRAG_MIME)
                    ) {
                        return true;
                    }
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
                            if (!url) return;
                            const { state } = view;
                            const imgNode = state.schema.nodes.image!.create({
                                src: url,
                                alt: file.name
                            });
                            const paraNode = state.schema.nodes.paragraph!.create();
                            const resolved = pos
                                ? state.doc.resolve(Math.min(pos.pos, state.doc.content.size))
                                : state.selection.$from;
                            const insertPos =
                                resolved.depth >= 1 ? resolved.after(1) : state.doc.content.size;
                            view.dispatch(state.tr.insert(insertPos, [imgNode, paraNode]));
                        });
                    }
                    return true;
                }
            }
        },
        [docId, workspaceId]
    );

    useEffect(() => {
        if (editorRef) {
            editorRef.current = editor;
        }
        if (editor) {
            requestAnimationFrame(() => syncGutterToSelection(editor));
        }
    }, [editor, editorRef, syncGutterToSelection]);

    // 한글 IME 조합 구간 동안 슬래시·멘션 트리거 차단
    useEffect(() => {
        if (!editor) {
            return;
        }
        const dom = editor.view.dom;
        const onStart = () => {
            isComposingRef.current = true;
            setSlash((prev) => (prev.open ? { ...prev, open: false } : prev));
            setMention((prev) => (prev.open ? { ...prev, open: false } : prev));
        };
        const onEnd = () => {
            isComposingRef.current = false;
            // 한글 IME 조합이 끝난 직후 @멤버/문서 멘션과 / 슬래시 트리거를 다시 감지
            requestAnimationFrame(() => detectTriggers(editor));
        };
        dom.addEventListener('compositionstart', onStart);
        dom.addEventListener('compositionend', onEnd);
        return () => {
            dom.removeEventListener('compositionstart', onStart);
            dom.removeEventListener('compositionend', onEnd);
        };
    }, [detectTriggers, editor]);

    useEffect(() => {
        if (!editor || !externalSync) return;
        applyingRemoteRef.current = true;
        try {
            editor.commands.setContent(externalSync.contentJson, false);
        } finally {
            applyingRemoteRef.current = false;
        }
    }, [editor, externalSync]);

    useEffect(() => {
        if (!mention.open || !workspaceId) {
            return;
        }
        const targetType = mention.searchType ?? (mention.trigger === '#' ? 'issue' : 'mention');
        const timer = window.setTimeout(() => {
            const params = new URLSearchParams({ q: mention.query, type: targetType });
            apiRequest<SearchHitDto[]>(`/api/v1/w/${workspaceId}/search?${params.toString()}`)
                .then((hits) => {
                    setMentionHits(hits);
                    setMentionIdx(0);
                })
                .catch(() => setMentionHits([]));
        }, 120);
        return () => window.clearTimeout(timer);
    }, [mention.open, mention.query, mention.searchType, mention.trigger, workspaceId]);

    useEffect(() => {
        if (editor && editor.isEditable !== editable) {
            editor.setEditable(editable);
        }
    }, [editor, editable]);

    const getTopLevelRange = useCallback(
        (index: number): { start: number; end: number } | null => {
            if (!editor) return null;
            const doc = editor.state.doc;
            if (index < 0 || index >= doc.childCount) return null;
            let pos = 0;
            for (let i = 0; i < index; i++) {
                pos += doc.child(i).nodeSize;
            }
            return { start: pos, end: pos + doc.child(index).nodeSize };
        },
        [editor]
    );

    // insertIndex(0..childCount) 슬롯으로 최상위 블록 이동 (드롭 시 스크롤 위치 고정해 맨 아래 점프 방지)
    const moveBlockToInsertIndex = useCallback(
        (fromIdx: number, insertIndex: number, preserveScroll = false) => {
            if (!editor) return;
            const doc = editor.state.doc;
            if (
                fromIdx < 0 ||
                fromIdx >= doc.childCount ||
                insertIndex < 0 ||
                insertIndex > doc.childCount ||
                insertIndex === fromIdx ||
                insertIndex === fromIdx + 1
            ) {
                return;
            }

            const fromRange = getTopLevelRange(fromIdx);
            if (!fromRange) return;

            const scrollEl = findScrollableAncestor(containerRef.current);
            const savedScrollTop = scrollEl?.scrollTop ?? 0;

            const movingNode = doc.child(fromIdx);
            const rawTargetPos =
                insertIndex === doc.childCount
                    ? doc.content.size
                    : (getTopLevelRange(insertIndex)?.start ?? doc.content.size);

            const tr = editor.state.tr;
            tr.delete(fromRange.start, fromRange.end);
            const adjustedPos =
                rawTargetPos > fromRange.start ? rawTargetPos - movingNode.nodeSize : rawTargetPos;
            tr.insert(adjustedPos, movingNode);
            const safePos = Math.min(Math.max(1, adjustedPos + 1), tr.doc.content.size);
            tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));

            if (preserveScroll) {
                editor.view.dispatch(tr);
                if (scrollEl) {
                    scrollEl.scrollTop = savedScrollTop;
                    requestAnimationFrame(() => {
                        scrollEl.scrollTop = savedScrollTop;
                    });
                }
            } else {
                editor.view.dispatch(tr.scrollIntoView());
            }
            setBlockMenuOpen(false);
        },
        [editor, getTopLevelRange]
    );

    const moveBlockStep = useCallback(
        (fromIdx: number, delta: -1 | 1) => {
            const targetInsert = delta === -1 ? fromIdx - 1 : fromIdx + 2;
            moveBlockToInsertIndex(fromIdx, targetInsert);
        },
        [moveBlockToInsertIndex]
    );

    const deleteBlockByIndex = useCallback(
        (index: number) => {
            if (!editor) return;
            const range = getTopLevelRange(index);
            if (!range) return;
            const tr = editor.state.tr.delete(range.start, range.end);
            editor.view.dispatch(tr);
            setBlockMenuOpen(false);
        },
        [editor, getTopLevelRange]
    );

    // 블록 본문뿐 아니라 좌측 거터 영역에 마우스를 올려도 가장 가까운 블록 핸들을 표시 + 협업 포인터 좌표 공유
    const handleWrapperMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
        const wrapper = containerRef.current;
        if (!wrapper) return;
        const wRect = wrapper.getBoundingClientRect();
        onPointerMoveRef.current?.(
            Math.round(e.clientX - wRect.left),
            Math.round(e.clientY - wRect.top),
            false
        );

        if (blockMenuOpen || dragBlockIdxRef.current !== null || promptActiveRef.current) return;
        const pmRoot = wrapper.querySelector('.ProseMirror');
        if (!pmRoot) return;

        const children = Array.from(pmRoot.children);
        let bestIdx = -1;
        let bestTop = 0;
        let bestDist = Infinity;

        for (let i = 0; i < children.length; i++) {
            const el = children[i];
            if (!(el instanceof HTMLElement)) continue;
            const r = el.getBoundingClientRect();
            if (e.clientY >= r.top && e.clientY <= r.bottom) {
                setGutter({
                    visible: true,
                    top: Math.max(0, r.top - wRect.top + 2),
                    blockIndex: i
                });
                return;
            }
            const dist = e.clientY < r.top ? r.top - e.clientY : e.clientY - r.bottom;
            if (dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
                bestTop = Math.max(0, r.top - wRect.top + 2);
            }
        }

        if (bestIdx >= 0 && bestDist <= 28) {
            setGutter({
                visible: true,
                top: bestTop,
                blockIndex: bestIdx
            });
        }
    };

    const stopDragAutoScroll = useCallback(() => {
        if (dragScrollRafRef.current !== null) {
            cancelAnimationFrame(dragScrollRafRef.current);
            dragScrollRafRef.current = null;
        }
        dragClientYRef.current = null;
    }, []);

    useEffect(() => {
        return () => stopDragAutoScroll();
    }, [stopDragAutoScroll]);

    const updateDropIndicatorForY = useCallback((clientY: number) => {
        const wrapper = containerRef.current;
        const pmRoot = wrapper?.querySelector('.ProseMirror');
        if (!wrapper || !pmRoot) return;

        const wRect = wrapper.getBoundingClientRect();
        const children = Array.from(pmRoot.children).filter(
            (el): el is HTMLElement => el instanceof HTMLElement
        );
        if (children.length === 0) return;

        for (let i = 0; i < children.length; i++) {
            const r = children[i]!.getBoundingClientRect();
            if (clientY < r.top + r.height / 2) {
                setDropIndicator({
                    insertIndex: i,
                    top: Math.max(0, r.top - wRect.top - 4)
                });
                return;
            }
        }

        const lastRect = children[children.length - 1]!.getBoundingClientRect();
        setDropIndicator({
            insertIndex: children.length,
            top: lastRect.bottom - wRect.top + 4
        });
    }, []);

    const ensureDragAutoScroll = useCallback(() => {
        if (dragScrollRafRef.current !== null) return;
        const tick = () => {
            if (dragBlockIdxRef.current === null || dragClientYRef.current === null) {
                dragScrollRafRef.current = null;
                return;
            }
            const scrollEl = findScrollableAncestor(containerRef.current);
            if (scrollEl) {
                const rect = scrollEl.getBoundingClientRect();
                const y = dragClientYRef.current;
                let delta = 0;
                if (y < rect.top + DRAG_SCROLL_EDGE_PX) {
                    const ratio = Math.min(1, Math.max(0.15, (rect.top + DRAG_SCROLL_EDGE_PX - y) / DRAG_SCROLL_EDGE_PX));
                    delta = -Math.round(ratio * DRAG_SCROLL_MAX_SPEED);
                } else if (y > rect.bottom - DRAG_SCROLL_EDGE_PX) {
                    const ratio = Math.min(1, Math.max(0.15, (y - (rect.bottom - DRAG_SCROLL_EDGE_PX)) / DRAG_SCROLL_EDGE_PX));
                    delta = Math.round(ratio * DRAG_SCROLL_MAX_SPEED);
                }
                if (delta !== 0) {
                    scrollEl.scrollTop += delta;
                    updateDropIndicatorForY(y);
                }
            }
            dragScrollRafRef.current = requestAnimationFrame(tick);
        };
        dragScrollRafRef.current = requestAnimationFrame(tick);
    }, [updateDropIndicatorForY]);

    const handleBlockDragOver = (e: React.DragEvent<HTMLDivElement>) => {
        if (dragBlockIdxRef.current === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        dragClientYRef.current = e.clientY;
        ensureDragAutoScroll();
        updateDropIndicatorForY(e.clientY);
    };

    const handleBlockDrop = (e: React.DragEvent<HTMLDivElement>) => {
        const fromIdx = dragBlockIdxRef.current;
        if (fromIdx === null) return;
        e.preventDefault();
        e.stopPropagation();

        const targetInsert = dropIndicator?.insertIndex;
        dragBlockIdxRef.current = null;
        stopDragAutoScroll();
        setDropIndicator(null);

        if (targetInsert !== undefined) {
            moveBlockToInsertIndex(fromIdx, targetInsert, true);
        }
    };

    const findPendingBlockRange = useCallback((ed: Editor) => {
        let found: { pos: number; end: number } | null = null;
        let offset = 0;
        for (let i = 0; i < ed.state.doc.childCount; i++) {
            const child = ed.state.doc.child(i);
            if (child.type.name === 'pendingBlock') {
                found = { pos: offset, end: offset + child.nodeSize };
                break;
            }
            offset += child.nodeSize;
        }
        return found;
    }, []);

    const cancelPendingPrompt = useCallback(() => {
        setPendingPrompt((current) => {
            if (!current || !editor) return null;
            editor.setEditable(true);
            if (current.editingMathPos !== null) {
                // 기존 수식 편집 중 Esc 취소: 원래 공식으로 원복
                const node = editor.state.doc.nodeAt(current.editingMathPos);
                if (node && node.type.name === 'inlineMath' && current.originalFormula !== null) {
                    const tr = editor.state.tr
                        .setNodeMarkup(current.editingMathPos, undefined, {
                            ...node.attrs,
                            formula: current.originalFormula
                        })
                        .setMeta('addToHistory', false)
                        .setMeta('skipSync', true);
                    editor.view.dispatch(tr);
                }
                editor.commands.focus();
                return null;
            }
            const range = findPendingBlockRange(editor);
            if (range) {
                const tr = editor.state.tr.setMeta('addToHistory', false);
                if (current.inlineInsertPos !== null) {
                    tr.delete(range.pos, range.end);
                    const safePos = Math.max(1, Math.min(current.inlineInsertPos, tr.doc.content.size));
                    tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
                } else {
                    const para = editor.state.schema.nodes.paragraph!.create();
                    tr.replaceWith(range.pos, range.end, para);
                    tr.setSelection(TextSelection.near(tr.doc.resolve(range.pos + 1)));
                }
                editor.view.dispatch(tr);
            }
            editor.commands.focus();
            return null;
        });
    }, [editor, findPendingBlockRange]);

    const openEditMathPrompt = useCallback(
        (req: InlineMathEditRequest) => {
            if (!editor || promptActiveRef.current) return;
            setEmojiPicker((prev) => (prev.open ? { ...prev, open: false } : prev));
            setPastedLinkMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
            setBlockMenuOpen(false);
            setGutter((prev) => (prev.visible ? { ...prev, visible: false } : prev));
            editor.setEditable(false);
            const anchor = clampPopoverPosition(
                { top: req.rect.top, bottom: req.rect.bottom, left: req.rect.left },
                460,
                140
            );
            setPendingPrompt({
                kind: 'math',
                inlineInsertPos: null,
                editingMathPos: req.pos,
                originalFormula: req.formula,
                imageTab: 'upload',
                value: req.formula,
                error: null,
                submitting: false,
                anchor
            });
        },
        [editor]
    );
    openEditMathRef.current = openEditMathPrompt;

    const closeInlinePrompts = useCallback(() => {
        if (pendingPrompt) {
            cancelPendingPrompt();
        }
        setEmojiPicker((prev) => (prev.open ? { ...prev, open: false } : prev));
        setPastedLinkMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
    }, [cancelPendingPrompt, pendingPrompt]);

    // 임시 플레이스홀더 블록을 현재 위치에 삽입하고, 아래에 입력 팝오버를 고정하며 에디터 편집/이동을 잠금
    const openPendingPrompt = useCallback(
        (ed: Editor, kind: PendingBlockKind) => {
            setEmojiPicker((prev) => (prev.open ? { ...prev, open: false } : prev));
            setPastedLinkMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
            setBlockMenuOpen(false);
            setGutter((prev) => (prev.visible ? { ...prev, visible: false } : prev));

            const labelMap: Record<PendingBlockKind, string> = {
                math: t('editor.pendingMathPlaceholder'),
                video: t('editor.pendingVideoPlaceholder'),
                image: t('editor.pendingImagePlaceholder'),
                page: t('editor.pendingPagePlaceholder'),
                issue: t('editor.pendingIssuePlaceholder')
            };

            const { state } = ed;
            const { $from } = state.selection;
            const isEmptyCurrentBlock =
                $from.depth === 1 &&
                $from.parent.type.name === 'paragraph' &&
                $from.parent.content.size === 0;

            const inlineInsertPos =
                !isEmptyCurrentBlock && (kind === 'math' || kind === 'page') ? $from.pos : null;

            const pendingNode = state.schema.nodes.pendingBlock!.create({
                kind,
                label: labelMap[kind],
                preview: ''
            });

            const existing = findPendingBlockRange(ed);
            const tr = state.tr.setMeta('addToHistory', false);
            if (existing) {
                tr.delete(existing.pos, existing.end);
            }

            const mappedFrom = tr.mapping.map($from.pos);
            const resolved = tr.doc.resolve(Math.min(mappedFrom, tr.doc.content.size));
            if (isEmptyCurrentBlock && resolved.depth === 1) {
                tr.replaceWith(resolved.before(1), resolved.after(1), pendingNode);
            } else {
                const insertAt = resolved.depth >= 1 ? resolved.after(1) : tr.doc.content.size;
                tr.insert(insertAt, pendingNode);
            }
            ed.view.dispatch(tr);
            ed.setEditable(false);

            const fallbackCoords = ed.view.coordsAtPos(Math.min($from.pos, ed.state.doc.content.size));
            const cardWidth = kind === 'math' ? 460 : 340;
            const cardHeight = kind === 'image' ? 190 : 150;
            const initialAnchor = clampPopoverPosition(fallbackCoords, cardWidth, cardHeight);

            setPendingPrompt({
                kind,
                inlineInsertPos,
                editingMathPos: null,
                originalFormula: null,
                imageTab: 'upload',
                value: '',
                error: null,
                submitting: false,
                anchor: initialAnchor
            });

            requestAnimationFrame(() => {
                const blockEl = containerRef.current?.querySelector('[data-pending-block="true"]');
                if (!(blockEl instanceof HTMLElement)) return;
                const rect = blockEl.getBoundingClientRect();
                const rawLeft =
                    kind === 'math'
                        ? rect.left
                        : rect.left + Math.max(0, (rect.width - cardWidth) / 2);
                const anchor = clampPopoverPosition(
                    { top: rect.top, bottom: rect.bottom, left: rawLeft },
                    cardWidth,
                    cardHeight
                );
                setPendingPrompt((prev) => (prev ? { ...prev, anchor } : prev));
            });
        },
        [findPendingBlockRange, t]
    );

    const openScopedMention = useCallback(
        (ed: Editor, searchType: 'doc' | 'user') => {
            closeInlinePrompts();
            const pos = ed.state.selection.from;
            const coords = ed.view.coordsAtPos(pos);
            setMention({
                open: true,
                trigger: '@',
                searchType,
                query: '',
                from: pos,
                to: pos,
                top: coords.bottom + 6,
                left: Math.min(coords.left, window.innerWidth - 280)
            });
            setMentionIdx(0);
        },
        [closeInlinePrompts]
    );

    const blockCommands = useMemo(
        () => [
            // 기본 블록
            {
                id: 'paragraph',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.paragraph'),
                keywords: 'text paragraph 본문 텍스트',
                icon: Type,
                run: (ed: Editor) => ed.chain().focus().setParagraph().run()
            },
            {
                id: 'h1',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.h1'),
                keywords: 'h1 heading 1 제목',
                icon: Heading1,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 1 }).run()
            },
            {
                id: 'h2',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.h2'),
                keywords: 'h2 heading 2 제목',
                icon: Heading2,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 2 }).run()
            },
            {
                id: 'h3',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.h3'),
                keywords: 'h3 heading 3 제목',
                icon: Heading3,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 3 }).run()
            },
            {
                id: 'h4',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.h4'),
                keywords: 'h4 heading 4 제목',
                icon: Heading4,
                run: (ed: Editor) => ed.chain().focus().setHeading({ level: 4 }).run()
            },
            {
                id: 'bullet',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.bulletList'),
                keywords: 'bullet list ul 목록 글머리 기호',
                icon: List,
                run: (ed: Editor) => ed.chain().focus().toggleBulletList().run()
            },
            {
                id: 'ordered',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.orderedList'),
                keywords: 'ordered numbered list ol 번호 목록',
                icon: ListOrdered,
                run: (ed: Editor) => ed.chain().focus().toggleOrderedList().run()
            },
            {
                id: 'task',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.taskList'),
                keywords: 'todo task checklist 체크리스트 할일',
                icon: CheckSquare,
                run: (ed: Editor) => ed.chain().focus().toggleTaskList().run()
            },
            ...(onSubPageCreated
                ? [
                      {
                          id: 'sub-page',
                          category: 'basic' as SlashCategory,
                          label: t('editor.blocks.subPage'),
                          keywords: 'page subpage doc document 페이지 하위 문서 생성',
                          icon: FilePlus2,
                          run: (ed: Editor) => openPendingPrompt(ed, 'page')
                      }
                  ]
                : []),
            {
                id: 'toggle',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.toggle'),
                keywords: 'toggle details collapse 토글 접기',
                icon: ChevronRight,
                run: (ed: Editor) => ed.chain().focus().insertToggleBlock().run()
            },
            {
                id: 'callout-info',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.calloutInfo'),
                keywords: 'callout info note 콜아웃 안내',
                icon: Info,
                run: (ed: Editor) => ed.chain().focus().setCallout('info').run()
            },
            {
                id: 'callout-warn',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.calloutWarn'),
                keywords: 'callout warn warning 콜아웃 주의',
                icon: AlertTriangle,
                run: (ed: Editor) => ed.chain().focus().setCallout('warn').run()
            },
            {
                id: 'callout-danger',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.calloutDanger'),
                keywords: 'callout danger error 콜아웃 경고',
                icon: OctagonAlert,
                run: (ed: Editor) => ed.chain().focus().setCallout('danger').run()
            },
            {
                id: 'quote',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.blockquote'),
                keywords: 'quote blockquote 인용',
                icon: Quote,
                run: (ed: Editor) => ed.chain().focus().toggleBlockquote().run()
            },
            {
                id: 'table',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.table'),
                keywords: 'table grid 표',
                icon: TableIcon,
                run: (ed: Editor) =>
                    ed.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
            },
            {
                id: 'divider',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.divider'),
                keywords: 'divider hr line 구분선',
                icon: Minus,
                run: (ed: Editor) => ed.chain().focus().setHorizontalRule().run()
            },
            {
                id: 'code',
                category: 'basic' as SlashCategory,
                label: t('editor.blocks.codeBlock'),
                keywords: 'code block snippet java python bash 코드 블록',
                icon: Code,
                run: (ed: Editor) => ed.chain().focus().toggleCodeBlock().run()
            },
            // 미디어
            {
                id: 'image',
                category: 'media' as SlashCategory,
                label: t('editor.blocks.image'),
                keywords: 'image photo upload 이미지 사진',
                icon: ImageIcon,
                run: (ed: Editor) => openPendingPrompt(ed, 'image')
            },
            {
                id: 'video',
                category: 'media' as SlashCategory,
                label: t('editor.blocks.video'),
                keywords: 'video youtube vimeo mp4 동영상 영상 비디오',
                icon: Film,
                run: (ed: Editor) => openPendingPrompt(ed, 'video')
            },
            // 인라인 및 링크
            {
                id: 'page-link',
                category: 'inline' as SlashCategory,
                label: t('editor.blocks.pageLink'),
                keywords: 'link page doc reference 페이지 링크 문서 연결',
                icon: Link2,
                run: (ed: Editor) => openScopedMention(ed, 'doc')
            },
            {
                id: 'mention-user',
                category: 'inline' as SlashCategory,
                label: t('editor.blocks.mentionUser'),
                keywords: 'mention user member person @ 사용자 멤버 멘션',
                icon: AtSign,
                run: (ed: Editor) => openScopedMention(ed, 'user')
            },
            ...(enableIssueIntegration
                ? [
                      {
                          id: 'issue-embed',
                          category: 'inline' as SlashCategory,
                          label: t('editor.blocks.issueEmbed'),
                          keywords: 'issue task ticket 이슈 생성 임베드',
                          icon: SquarePlus,
                          run: (ed: Editor) => openPendingPrompt(ed, 'issue')
                      }
                  ]
                : []),
            {
                id: 'date',
                category: 'inline' as SlashCategory,
                label: t('editor.blocks.date'),
                keywords: 'date today calendar 날짜 오늘 달력',
                icon: Calendar,
                run: (ed: Editor) => ed.chain().focus().insertInlineDate().run()
            },
            {
                id: 'emoji',
                category: 'inline' as SlashCategory,
                label: t('editor.blocks.emoji'),
                keywords: 'emoji icon smile 이모지 이모티콘',
                icon: Smile,
                run: (ed: Editor) => {
                    closeInlinePrompts();
                    promptInsertPosRef.current = ed.state.selection.from;
                    promptActiveRef.current = true;
                    const coords = ed.view.coordsAtPos(ed.state.selection.from);
                    const anchor = clampPopoverPosition(coords, 264, 220);
                    setEmojiPicker({
                        open: true,
                        top: anchor.top,
                        left: anchor.left
                    });
                }
            },
            {
                id: 'inline-math',
                category: 'inline' as SlashCategory,
                label: t('editor.blocks.inlineMath'),
                keywords: 'math equation formula latex katex 수학 공식 수식',
                icon: Sigma,
                run: (ed: Editor) => openPendingPrompt(ed, 'math')
            }
        ],
        [
            closeInlinePrompts,
            enableIssueIntegration,
            onSubPageCreated,
            openPendingPrompt,
            openScopedMention,
            t
        ]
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

    const selectMentionHit = useCallback(
        (index: number) => {
            if (!editor) {
                return;
            }
            const hit = mentionHits[index];
            if (!hit) {
                return;
            }
            editor
                .chain()
                .focus()
                .deleteRange({ from: mention.from, to: mention.to })
                .insertEntityMention({
                    entityType: hit.entityType,
                    entityId: hit.id,
                    label: hit.entityType === 'issue' ? (hit.key ?? hit.title) : hit.title
                })
                .run();
            if (hit.entityType === 'user') {
                onMentionUserRef.current?.(hit.id);
            }
            setMention((prev) => ({ ...prev, open: false }));
        },
        [editor, mention.from, mention.to, mentionHits]
    );

    useEffect(() => {
        if (
            !slash.open &&
            !mention.open &&
            !blockMenuOpen &&
            !pastedLinkMenu.open &&
            !pendingPrompt &&
            !emojiPicker.open
        ) {
            return;
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing) {
                return;
            }
            if (pendingPrompt && e.key === 'Escape') {
                e.preventDefault();
                cancelPendingPrompt();
                return;
            }
            if (emojiPicker.open && e.key === 'Escape') {
                e.preventDefault();
                setEmojiPicker((prev) => ({ ...prev, open: false }));
                return;
            }
            if (pastedLinkMenu.open && e.key === 'Escape') {
                e.preventDefault();
                setPastedLinkMenu((prev) => ({ ...prev, open: false }));
                return;
            }
            if (blockMenuOpen && e.key === 'Escape') {
                e.preventDefault();
                setBlockMenuOpen(false);
                return;
            }
            if (slash.open) {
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
            } else if (mention.open) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    setMention((prev) => ({ ...prev, open: false }));
                } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionIdx((i) => (mentionHits.length ? (i + 1) % mentionHits.length : 0));
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionIdx((i) =>
                        mentionHits.length ? (i - 1 + mentionHits.length) % mentionHits.length : 0
                    );
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    selectMentionHit(mentionIdx);
                }
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [
        blockMenuOpen,
        cancelPendingPrompt,
        emojiPicker.open,
        filteredCommands.length,
        mention.open,
        mentionHits.length,
        mentionIdx,
        pastedLinkMenu.open,
        pendingPrompt,
        runSlashCommand,
        selectMentionHit,
        slash.open,
        slashIdx
    ]);

    const getSavedPromptPos = useCallback((ed: Editor): number => {
        const raw = promptInsertPosRef.current ?? ed.state.selection.from;
        return Math.max(1, Math.min(raw, ed.state.doc.content.size));
    }, []);

    const updatePendingMathPreview = useCallback(
        (nextFormula: string) => {
            setPendingPrompt((prev) => (prev ? { ...prev, value: nextFormula, error: null } : prev));
            if (!editor) return;
            if (pendingPrompt?.editingMathPos !== null && pendingPrompt?.editingMathPos !== undefined) {
                const node = editor.state.doc.nodeAt(pendingPrompt.editingMathPos);
                if (!node || node.type.name !== 'inlineMath') return;
                const tr = editor.state.tr
                    .setNodeMarkup(pendingPrompt.editingMathPos, undefined, {
                        ...node.attrs,
                        formula: nextFormula || ' '
                    })
                    .setMeta('addToHistory', false)
                    .setMeta('skipSync', true);
                editor.view.dispatch(tr);
                return;
            }
            const range = findPendingBlockRange(editor);
            if (!range) return;
            const node = editor.state.doc.nodeAt(range.pos);
            if (!node) return;
            const tr = editor.state.tr
                .setNodeMarkup(range.pos, undefined, { ...node.attrs, preview: nextFormula })
                .setMeta('addToHistory', false);
            editor.view.dispatch(tr);
        },
        [editor, findPendingBlockRange, pendingPrompt?.editingMathPos]
    );

    const replacePendingWithNodes = useCallback(
        (
            ed: Editor,
            inlineInsertPos: number | null,
            buildReplacement: () => { inlineNodes?: Parameters<typeof ed.state.tr.insert>[1]; blockNodes?: Parameters<typeof ed.state.tr.replaceWith>[2] }
        ) => {
            const range = findPendingBlockRange(ed);
            ed.setEditable(true);
            const { inlineNodes, blockNodes } = buildReplacement();
            const tr = ed.state.tr;
            if (inlineInsertPos !== null && inlineNodes) {
                if (range) {
                    tr.delete(range.pos, range.end);
                }
                const safePos = Math.max(1, Math.min(inlineInsertPos, tr.doc.content.size));
                tr.insert(safePos, inlineNodes);
            } else if (range && blockNodes) {
                tr.replaceWith(range.pos, range.end, blockNodes);
            } else if (blockNodes) {
                tr.insert(tr.doc.content.size, blockNodes);
            }
            ed.view.dispatch(tr);
            ed.commands.focus();
        },
        [findPendingBlockRange]
    );

    const handleSubmitPendingPrompt = async (e?: FormEvent) => {
        e?.preventDefault();
        if (!editor || !pendingPrompt || pendingPrompt.submitting) return;

        const { kind, value, inlineInsertPos, editingMathPos } = pendingPrompt;
        const trimmed = value.trim();

        if (kind === 'math') {
            if (editingMathPos !== null) {
                editor.setEditable(true);
                const node = editor.state.doc.nodeAt(editingMathPos);
                if (node && node.type.name === 'inlineMath') {
                    if (!trimmed) {
                        editor.view.dispatch(
                            editor.state.tr.delete(editingMathPos, editingMathPos + node.nodeSize)
                        );
                    } else {
                        editor.view.dispatch(
                            editor.state.tr.setNodeMarkup(editingMathPos, undefined, {
                                ...node.attrs,
                                formula: trimmed
                            })
                        );
                    }
                }
                editor.commands.focus();
                setPendingPrompt(null);
                return;
            }
            if (!trimmed) {
                cancelPendingPrompt();
                return;
            }
            const schema = editor.state.schema;
            const mathNode = schema.nodes.inlineMath!.create({ formula: trimmed });
            const spaceNode = schema.text(' ');
            replacePendingWithNodes(editor, inlineInsertPos, () => ({
                inlineNodes: [mathNode, spaceNode],
                blockNodes: [schema.nodes.paragraph!.create(null, [mathNode, spaceNode])]
            }));
            setPendingPrompt(null);
            return;
        }

        if (kind === 'video') {
            const parsed = parseVideoSource(trimmed);
            if (!parsed) {
                setPendingPrompt((prev) =>
                    prev ? { ...prev, error: t('editor.invalidVideoUrl') } : prev
                );
                return;
            }
            const schema = editor.state.schema;
            replacePendingWithNodes(editor, null, () => ({
                blockNodes: [
                    schema.nodes.videoBlock!.create({ src: trimmed }),
                    schema.nodes.paragraph!.create()
                ]
            }));
            setPendingPrompt(null);
            return;
        }

        if (kind === 'image') {
            const parsed = parseExternalHttpUrl(trimmed);
            if (!parsed) {
                setPendingPrompt((prev) =>
                    prev ? { ...prev, error: t('editor.invalidImageUrl') } : prev
                );
                return;
            }
            const schema = editor.state.schema;
            replacePendingWithNodes(editor, null, () => ({
                blockNodes: [
                    schema.nodes.image!.create({ src: parsed.url, alt: parsed.label }),
                    schema.nodes.paragraph!.create()
                ]
            }));
            setPendingPrompt(null);
            return;
        }

        if (kind === 'page') {
            if (!onSubPageCreated) return;
            setPendingPrompt((prev) => (prev ? { ...prev, submitting: true, error: null } : prev));
            try {
                const created = await apiRequest<DocumentDetailDto>(
                    `/api/v1/w/${workspaceId}/docs`,
                    {
                        method: 'POST',
                        body: JSON.stringify({ parentId: docId, title: trimmed })
                    }
                );
                const schema = editor.state.schema;
                const mentionNode = schema.nodes.entityMention!.create({
                    entityType: 'doc',
                    entityId: created.id,
                    label: created.title.trim() || t('docs.untitled')
                });
                const spaceNode = schema.text(' ');
                replacePendingWithNodes(editor, inlineInsertPos, () => ({
                    inlineNodes: [mentionNode, spaceNode],
                    blockNodes: [schema.nodes.paragraph!.create(null, [mentionNode, spaceNode])]
                }));
                onSubPageCreated(created);
                setPendingPrompt(null);
            } catch {
                setPendingPrompt((prev) =>
                    prev ? { ...prev, submitting: false, error: t('errors.ERR_INTERNAL') } : prev
                );
            }
            return;
        }

        if (kind === 'issue') {
            if (!trimmed) return;
            setPendingPrompt((prev) => (prev ? { ...prev, submitting: true, error: null } : prev));
            try {
                const created = await apiRequest<IssueSummaryDto>(
                    `/api/v1/w/${workspaceId}/issues`,
                    {
                        method: 'POST',
                        body: JSON.stringify({ title: trimmed })
                    }
                );
                const schema = editor.state.schema;
                replacePendingWithNodes(editor, null, () => ({
                    blockNodes: [
                        schema.nodes.issueEmbed!.create({ issueId: created.id }),
                        schema.nodes.paragraph!.create()
                    ]
                }));
                setPendingPrompt(null);
            } catch {
                setPendingPrompt((prev) =>
                    prev ? { ...prev, submitting: false, error: t('errors.ERR_INTERNAL') } : prev
                );
            }
        }
    };

    const handleConvertPastedLink = (mode: 'url' | 'embed' | 'mention') => {
        if (!editor) return;
        const menu = pastedLinkMenu;
        setPastedLinkMenu((prev) => ({ ...prev, open: false }));
        if (mode === 'url') {
            editor.chain().focus().run();
            return;
        }
        const maxPos = editor.state.doc.content.size;
        const from = Math.max(0, Math.min(menu.from, maxPos));
        const to = Math.max(from, Math.min(menu.to, maxPos));
        if (mode === 'mention') {
            editor
                .chain()
                .focus()
                .deleteRange({ from, to })
                .insertLinkMention({ url: menu.url, label: menu.label })
                .run();
            return;
        }
        // 동영상 링크(YouTube/Vimeo)는 동영상 플레이어 임베드, 일반 URL은 북마크 임베드 카드로 변환
        const video = parseVideoSource(menu.url);
        if (video?.kind === 'embed') {
            editor
                .chain()
                .focus()
                .deleteRange({ from, to })
                .insertVideoBlock(menu.url)
                .run();
        } else {
            editor
                .chain()
                .focus()
                .deleteRange({ from, to })
                .insertLinkEmbed({ url: menu.url, title: menu.label, host: menu.host })
                .run();
        }
    };

    const handleConvertSelectionToIssue = async () => {
        if (!editor) {
            return;
        }
        const { from, to, empty } = editor.state.selection;
        if (empty) {
            return;
        }
        const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
        if (!selectedText) {
            return;
        }
        setCreatingIssue(true);
        try {
            const created = await apiRequest<IssueSummaryDto>(`/api/v1/w/${workspaceId}/issues`, {
                method: 'POST',
                body: JSON.stringify({ title: selectedText.slice(0, 200) })
            });
            editor
                .chain()
                .focus()
                .deleteRange({ from, to })
                .insertEntityMention({
                    entityType: 'issue',
                    entityId: created.id,
                    label: created.key
                })
                .run();
            setSelectionBar((prev) => ({ ...prev, open: false }));
        } finally {
            setCreatingIssue(false);
        }
    };

    const openGutterInsertMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
        if (!editor) return;
        const range = getTopLevelRange(gutter.blockIndex);
        if (range) {
            const targetPos = Math.min(range.end - 1, editor.state.doc.content.size);
            editor.chain().focus(targetPos).run();
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const pos = editor.state.selection.from;
        setBlockMenuOpen(false);
        setSlash({
            open: true,
            query: '',
            from: pos,
            to: pos,
            top: rect.bottom + 6,
            left: Math.min(rect.left, window.innerWidth - 260)
        });
        setSlashIdx(0);
    };

    // 하단 빈 공간 클릭 시 맨 아래가 빈 단락이 아니면 새 빈 단락을 자동 생성해 즉시 입력 가능하게 함
    const focusBottomLine = useCallback(() => {
        if (!editor) return;
        const { doc } = editor.state;
        const lastChild = doc.lastChild;
        if (lastChild && lastChild.type.name === 'paragraph' && lastChild.content.size === 0) {
            editor.chain().focus('end').run();
            return;
        }
        const endPos = doc.content.size;
        editor
            .chain()
            .insertContentAt(endPos, { type: 'paragraph' })
            .focus(endPos + 1)
            .run();
    }, [editor]);

    const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
        filePickingRef.current = false;
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !editor) {
            return;
        }
        setPendingPrompt((prev) => (prev ? { ...prev, submitting: true, error: null } : prev));
        const url = await uploadImageFile(file);
        if (!url) {
            setPendingPrompt((prev) => (prev ? { ...prev, submitting: false } : prev));
            return;
        }
        const schema = editor.state.schema;
        if (pendingPrompt?.kind === 'image') {
            replacePendingWithNodes(editor, null, () => ({
                blockNodes: [
                    schema.nodes.image!.create({ src: url, alt: file.name }),
                    schema.nodes.paragraph!.create()
                ]
            }));
            setPendingPrompt(null);
            return;
        }
        const { state } = editor;
        const targetPos = getSavedPromptPos(editor);
        const resolved = state.doc.resolve(targetPos);
        const imgNode = schema.nodes.image!.create({ src: url, alt: file.name });
        const paraNode = schema.nodes.paragraph!.create();
        const isEmptyBlock =
            resolved.depth === 1 &&
            resolved.parent.type.name === 'paragraph' &&
            resolved.parent.content.size === 0;
        const tr = isEmptyBlock
            ? state.tr.replaceWith(resolved.before(1), resolved.after(1), [imgNode, paraNode])
            : state.tr.insert(
                  resolved.depth >= 1 ? resolved.after(1) : state.doc.content.size,
                  [imgNode, paraNode]
              );
        editor.view.dispatch(tr);
        editor.commands.focus();
        promptInsertPosRef.current = null;
    };

    return (
        <div
            ref={containerRef}
            onMouseMove={handleWrapperMouseMove}
            onDragOver={handleBlockDragOver}
            onDrop={handleBlockDrop}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDropIndicator(null);
                }
            }}
            className="consider-editor relative -ml-6 pl-[72px]"
        >
            {/* 다른 협업자의 실시간 커서: 입력 중엔 텍스트 캐럿 바, 이동 중엔 마우스 포인터 */}
            {remoteCollaborators.map((collab) =>
                collab.cursorX !== null && collab.cursorY !== null ? (
                    <div
                        key={collab.userId}
                        style={{
                            transform: `translate3d(${collab.cursorX}px, ${collab.cursorY}px, 0)`
                        }}
                        className="pointer-events-none absolute top-0 left-0 z-30 transition-transform duration-100 ease-out"
                    >
                        {collab.isTyping ? (
                            <div className="relative">
                                <span
                                    style={{ backgroundColor: collab.color }}
                                    className="absolute -top-4 left-0 inline-flex items-center rounded-[4px] rounded-bl-none px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap text-white shadow-xs"
                                >
                                    {collab.name}
                                </span>
                                <div
                                    style={{ backgroundColor: collab.color }}
                                    className="h-[20px] w-[2px] animate-pulse rounded-full"
                                />
                            </div>
                        ) : (
                            <>
                                <svg
                                    width="14"
                                    height="16"
                                    viewBox="0 0 14 16"
                                    fill="none"
                                    aria-hidden="true"
                                    className="drop-shadow-xs"
                                >
                                    <path
                                        d="M1 1L12.5 7.2L7.1 8.9L5.2 14.5L1 1Z"
                                        fill={collab.color}
                                        stroke="#ffffff"
                                        strokeWidth="1.2"
                                        strokeLinejoin="round"
                                    />
                                </svg>
                                <span
                                    style={{ backgroundColor: collab.color }}
                                    className="ml-3 -mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium whitespace-nowrap text-white shadow-xs"
                                >
                                    {collab.name}
                                </span>
                            </>
                        )}
                    </div>
                ) : null
            )}

            {/* 블록 드래그 중 삽입 위치 표시선 */}
            {dropIndicator ? (
                <div
                    style={{ top: dropIndicator.top }}
                    className="pointer-events-none absolute right-0 left-[72px] z-30 flex items-center"
                >
                    <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                    <div className="h-0.5 flex-1 bg-[var(--accent)]" />
                </div>
            ) : null}

            {/* 좌측 거터 (+ 블록 삽입 · ⋮⋮ 드래그/메뉴 핸들) — 좌측 여백까지 containerRef 내부로 포함해 호버·드래그 반응 */}
            {editable && gutter.visible && !pendingPrompt ? (
                <div
                    style={{ top: gutter.top }}
                    className="absolute left-7 z-20 flex items-center gap-0.5 select-none"
                >
                    <button
                        type="button"
                        onClick={openGutterInsertMenu}
                        title={t('editor.insertBlock')}
                        aria-label={t('editor.insertBlock')}
                        className="flex h-6 w-5 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                    >
                        <Plus size={14} strokeWidth={1.5} />
                    </button>
                    <div
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={(e) => {
                            dragBlockIdxRef.current = gutter.blockIndex;
                            didDragRef.current = true;
                            setBlockMenuOpen(false);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData(BLOCK_DRAG_MIME, String(gutter.blockIndex));
                            const pmRoot = containerRef.current?.querySelector('.ProseMirror');
                            const blockEl = pmRoot?.children[gutter.blockIndex];
                            if (blockEl instanceof HTMLElement) {
                                e.dataTransfer.setDragImage(blockEl, 16, 16);
                            }
                        }}
                        onDragEnd={() => {
                            dragBlockIdxRef.current = null;
                            stopDragAutoScroll();
                            setDropIndicator(null);
                            window.setTimeout(() => {
                                didDragRef.current = false;
                            }, 50);
                        }}
                        onClick={() => {
                            if (didDragRef.current) return;
                            setBlockMenuOpen((o) => !o);
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setBlockMenuOpen((o) => !o);
                            }
                        }}
                        title={t('editor.blockMenu')}
                        aria-label={t('editor.blockMenu')}
                        className="flex h-6 w-4 cursor-grab items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] active:cursor-grabbing"
                    >
                        <GripVertical size={14} strokeWidth={1.5} />
                    </div>

                    {blockMenuOpen ? (
                        <div
                            role="menu"
                            className="absolute top-7 left-0 z-40 w-[184px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1"
                        >
                            <button
                                type="button"
                                onClick={() => moveBlockStep(gutter.blockIndex, -1)}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <ArrowUp size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                                {t('editor.moveBlockUp')}
                            </button>
                            <button
                                type="button"
                                onClick={() => moveBlockStep(gutter.blockIndex, 1)}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <ArrowDown size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                                {t('editor.moveBlockDown')}
                            </button>
                            <div className="my-1 h-px bg-[var(--border-hairline)]" />
                            <button
                                type="button"
                                onClick={() => deleteBlockByIndex(gutter.blockIndex)}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--negative)] hover:bg-[var(--bg-raised)]"
                            >
                                <Trash2 size={14} strokeWidth={1.5} />
                                {t('editor.deleteBlock')}
                            </button>
                        </div>
                    ) : null}
                </div>
            ) : null}

            <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleFilePicked}
                className="hidden"
            />

            {selectionBar.open ? (
                <div
                    style={{ top: selectionBar.top, left: selectionBar.left }}
                    className="fixed z-40"
                >
                    <button
                        type="button"
                        disabled={creatingIssue}
                        onMouseDown={(e) => {
                            e.preventDefault();
                            void handleConvertSelectionToIssue();
                        }}
                        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                        <SquarePlus size={14} strokeWidth={1.5} className="text-[var(--accent)]" />
                        <span>{t('editor.convertSelectionToIssue')}</span>
                    </button>
                </div>
            ) : null}

            {uploadErrorMsg ? (
                <div className="mb-3 flex items-center justify-between gap-2 rounded-[8px] border border-[var(--negative)]/40 bg-[var(--negative)]/10 px-3 py-2 text-[12px] text-[var(--negative)]">
                    <span>{uploadErrorMsg}</span>
                    <button
                        type="button"
                        onClick={() => setUploadErrorMsg(null)}
                        className="cursor-pointer text-[11px] underline"
                    >
                        {t('common.dismiss')}
                    </button>
                </div>
            ) : null}

            {/* 임시 플레이스홀더 블록 입력 팝오버 — 열려 있는 동안 백드롭이 에디터 조작·스크롤을 차단 */}
            {pendingPrompt ? (
                <>
                    <div
                        className="fixed inset-0 z-40"
                        onMouseDown={(e) => {
                            e.preventDefault();
                            if (pendingPrompt.editingMathPos !== null) {
                                void handleSubmitPendingPrompt();
                            } else {
                                cancelPendingPrompt();
                            }
                        }}
                        onWheel={(e) => e.preventDefault()}
                    />
                    {pendingPrompt.kind === 'math' ? (
                        <form
                            onSubmit={(e) => void handleSubmitPendingPrompt(e)}
                            style={{
                                top: pendingPrompt.anchor.top,
                                left: pendingPrompt.anchor.left
                            }}
                            className="fixed z-50 flex w-[460px] max-w-[calc(100vw-24px)] items-start gap-2.5 rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3 shadow-xl"
                        >
                            <textarea
                                autoFocus
                                rows={3}
                                value={pendingPrompt.value}
                                onChange={(e) => updatePendingMathPreview(e.target.value)}
                                onKeyDown={(e) => {
                                    if (
                                        e.key === 'Enter' &&
                                        !e.shiftKey &&
                                        !e.nativeEvent.isComposing
                                    ) {
                                        e.preventDefault();
                                        void handleSubmitPendingPrompt();
                                    } else if (e.key === 'Escape') {
                                        e.preventDefault();
                                        cancelPendingPrompt();
                                    }
                                }}
                                placeholder={t('editor.mathFormulaPrompt')}
                                className="font-mono-tabular min-h-[72px] flex-1 resize-none bg-transparent text-[13px] leading-[1.6] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                            />
                            <button
                                type="submit"
                                className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--accent)] px-3 text-[12px] font-medium text-white hover:opacity-90"
                            >
                                <span>{t('editor.done')}</span>
                                <CornerDownLeft size={12} strokeWidth={2} />
                            </button>
                        </form>
                    ) : pendingPrompt.kind === 'image' ? (
                        <div
                            style={{
                                top: pendingPrompt.anchor.top,
                                left: pendingPrompt.anchor.left
                            }}
                            className="fixed z-50 w-[340px] max-w-[calc(100vw-24px)] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl"
                        >
                            <div className="flex items-center gap-4 border-b border-[var(--border-hairline)] px-4 pt-2.5">
                                <button
                                    type="button"
                                    onClick={() =>
                                        setPendingPrompt((prev) =>
                                            prev
                                                ? { ...prev, imageTab: 'upload', error: null }
                                                : prev
                                        )
                                    }
                                    className={`cursor-pointer border-b-2 pb-2 text-[12px] font-medium ${
                                        pendingPrompt.imageTab === 'upload'
                                            ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                            : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                    }`}
                                >
                                    {t('editor.tabUpload')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setPendingPrompt((prev) =>
                                            prev ? { ...prev, imageTab: 'link', error: null } : prev
                                        )
                                    }
                                    className={`cursor-pointer border-b-2 pb-2 text-[12px] font-medium ${
                                        pendingPrompt.imageTab === 'link'
                                            ? 'border-[var(--text-primary)] text-[var(--text-primary)]'
                                            : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                    }`}
                                >
                                    {t('editor.tabLink')}
                                </button>
                            </div>

                            {pendingPrompt.imageTab === 'upload' ? (
                                <div className="p-4">
                                    <button
                                        type="button"
                                        disabled={pendingPrompt.submitting}
                                        onClick={() => {
                                            filePickingRef.current = true;
                                            fileInputRef.current?.click();
                                        }}
                                        className="flex h-9 w-full cursor-pointer items-center justify-center gap-2 rounded-[8px] bg-[var(--accent)] text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                                    >
                                        <Upload size={14} strokeWidth={1.75} />
                                        <span>{t('editor.chooseImageFile')}</span>
                                    </button>
                                    <p className="mt-2.5 text-center text-[11px] text-[var(--text-muted)]">
                                        {t('editor.imageUploadHint').replace(
                                            '{maxMb}',
                                            String(maxUploadMb)
                                        )}
                                    </p>
                                </div>
                            ) : (
                                <form
                                    onSubmit={(e) => void handleSubmitPendingPrompt(e)}
                                    className="p-4"
                                >
                                    <input
                                        autoFocus
                                        type="url"
                                        value={pendingPrompt.value}
                                        onChange={(e) =>
                                            setPendingPrompt((prev) =>
                                                prev
                                                    ? { ...prev, value: e.target.value, error: null }
                                                    : prev
                                            )
                                        }
                                        placeholder={t('editor.imageUrlPrompt')}
                                        className="h-9 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                                    />
                                    {pendingPrompt.error ? (
                                        <p className="mt-1.5 text-[11px] text-[var(--negative)]">
                                            {pendingPrompt.error}
                                        </p>
                                    ) : null}
                                    <button
                                        type="submit"
                                        className="mt-2.5 h-9 w-full cursor-pointer rounded-[8px] bg-[var(--accent)] text-[13px] font-medium text-white hover:opacity-90"
                                    >
                                        {t('editor.embedImageBtn')}
                                    </button>
                                </form>
                            )}
                        </div>
                    ) : (
                        <form
                            onSubmit={(e) => void handleSubmitPendingPrompt(e)}
                            style={{
                                top: pendingPrompt.anchor.top,
                                left: pendingPrompt.anchor.left
                            }}
                            className="fixed z-50 w-[340px] max-w-[calc(100vw-24px)] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-4 shadow-xl"
                        >
                            <input
                                autoFocus
                                type={pendingPrompt.kind === 'video' ? 'url' : 'text'}
                                value={pendingPrompt.value}
                                onChange={(e) =>
                                    setPendingPrompt((prev) =>
                                        prev
                                            ? { ...prev, value: e.target.value, error: null }
                                            : prev
                                    )
                                }
                                placeholder={
                                    pendingPrompt.kind === 'video'
                                        ? t('editor.videoUrlPrompt')
                                        : pendingPrompt.kind === 'page'
                                          ? t('editor.createPagePrompt')
                                          : t('editor.createIssuePrompt')
                                }
                                className="h-9 w-full rounded-[7px] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                            />
                            {pendingPrompt.error ? (
                                <p className="mt-1.5 text-[11px] text-[var(--negative)]">
                                    {pendingPrompt.error}
                                </p>
                            ) : null}
                            <button
                                type="submit"
                                disabled={pendingPrompt.submitting}
                                className="mt-2.5 h-9 w-full cursor-pointer rounded-[8px] bg-[var(--accent)] text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                            >
                                {pendingPrompt.kind === 'video'
                                    ? t('editor.embedVideoBtn')
                                    : pendingPrompt.kind === 'page'
                                      ? t('editor.createPageBtn')
                                      : t('editor.createIssueBtn')}
                            </button>
                            {pendingPrompt.kind === 'video' ? (
                                <p className="mt-2 text-center text-[11px] text-[var(--text-muted)]">
                                    {t('editor.videoEmbedHint')}
                                </p>
                            ) : null}
                        </form>
                    )}
                </>
            ) : null}

            {pastedLinkMenu.open ? (
                <>
                    <div
                        className="fixed inset-0 z-40"
                        onMouseDown={() =>
                            setPastedLinkMenu((prev) => ({ ...prev, open: false }))
                        }
                    />
                    <div
                        style={{ top: pastedLinkMenu.top, left: pastedLinkMenu.left }}
                        onMouseDown={(e) => e.preventDefault()}
                        role="menu"
                        className="fixed z-50 w-[224px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-lg"
                    >
                        <div className="px-2 py-1 text-[10px] font-medium text-[var(--text-muted)]">
                            {t('editor.linkPasteTitle')}
                        </div>
                        <button
                            type="button"
                            onClick={() => handleConvertPastedLink('url')}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <ExternalLink
                                size={14}
                                strokeWidth={1.5}
                                className="text-[var(--text-muted)]"
                            />
                            <span>{t('editor.linkAsUrl')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => handleConvertPastedLink('embed')}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Bookmark
                                size={14}
                                strokeWidth={1.5}
                                className="text-[var(--text-muted)]"
                            />
                            <span>{t('editor.linkAsEmbed')}</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => handleConvertPastedLink('mention')}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <AtSign
                                size={14}
                                strokeWidth={1.5}
                                className="text-[var(--text-muted)]"
                            />
                            <span>{t('editor.linkAsMention')}</span>
                        </button>
                    </div>
                </>
            ) : null}

            <EditorContent editor={editor} />

            {/* 에디터 하단 빈 공간 클릭 시 맨 아래줄(비단락 블록 뒤면 새 단락 생성)에 즉시 포커스 */}
            <div
                onMouseDown={(e) => {
                    e.preventDefault();
                    focusBottomLine();
                }}
                className="min-h-[260px] w-full cursor-text"
            />

            {slash.open ? (
                <div
                    style={{
                        top: Math.min(slash.top, window.innerHeight - 360),
                        left: slash.left
                    }}
                    className="fixed z-50 max-h-[340px] w-[256px] overflow-y-auto rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5"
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
                            const prevCategory = idx > 0 ? filteredCommands[idx - 1]?.category : null;
                            const showCategoryHeader = cmd.category !== prevCategory;
                            return (
                                <div key={cmd.id}>
                                    {showCategoryHeader ? (
                                        <div
                                            className={`px-2 py-1 text-[10px] font-medium tracking-[0.03em] text-[var(--text-muted)] ${
                                                idx > 0
                                                    ? 'mt-1.5 border-t border-[var(--border-hairline)] pt-2'
                                                    : ''
                                            }`}
                                        >
                                            {t(`editor.categories.${cmd.category}`)}
                                        </div>
                                    ) : null}
                                    <button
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
                                </div>
                            );
                        })
                    )}
                </div>
            ) : null}

            {emojiPicker.open ? (
                <>
                    <div
                        className="fixed inset-0 z-40"
                        onMouseDown={() => setEmojiPicker((p) => ({ ...p, open: false }))}
                    />
                    <div
                        style={{ top: emojiPicker.top, left: emojiPicker.left }}
                        onMouseDown={(e) => e.preventDefault()}
                        className="fixed z-50 w-[264px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 shadow-lg"
                    >
                    <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-[var(--text-muted)]">
                        <span>{t('editor.blocks.emoji')}</span>
                        <button
                            type="button"
                            onClick={() => setEmojiPicker((p) => ({ ...p, open: false }))}
                            className="cursor-pointer text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        >
                            {t('common.cancel')}
                        </button>
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                        {QUICK_EMOJIS.map((emoji) => (
                            <button
                                key={emoji}
                                type="button"
                                onClick={() => {
                                    if (editor) {
                                        const targetPos = getSavedPromptPos(editor);
                                        editor.chain().focus(targetPos).insertContent(emoji).run();
                                        promptInsertPosRef.current = null;
                                    }
                                    setEmojiPicker((p) => ({ ...p, open: false }));
                                }}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[16px] hover:bg-[var(--bg-raised)]"
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                </div>
                </>
            ) : null}

            {mention.open ? (
                <div
                    style={{ top: mention.top, left: mention.left }}
                    className="fixed z-50 max-h-[260px] w-[270px] overflow-y-auto rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5"
                    role="listbox"
                >
                    {mentionHits.length === 0 ? (
                        <div className="px-2.5 py-3 text-center text-[12px] text-[var(--text-muted)]">
                            {t('editor.mentionEmpty')}
                        </div>
                    ) : (
                        mentionHits.map((hit, idx) => {
                            const Icon =
                                hit.entityType === 'user'
                                    ? User
                                    : hit.entityType === 'issue'
                                      ? CheckSquare
                                      : FileText;
                            const isActive = idx === mentionIdx;
                            return (
                                <button
                                    key={`${hit.entityType}:${hit.id}`}
                                    type="button"
                                    role="option"
                                    aria-selected={isActive}
                                    onMouseEnter={() => setMentionIdx(idx)}
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                        selectMentionHit(idx);
                                    }}
                                    className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[13px] ${
                                        isActive
                                            ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]'
                                    }`}
                                >
                                    <Icon
                                        size={14}
                                        strokeWidth={1.5}
                                        className="shrink-0 text-[var(--text-muted)]"
                                    />
                                    {hit.entityType === 'issue' && hit.key ? (
                                        <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                                            {hit.key}
                                        </span>
                                    ) : null}
                                    <span className="truncate">{hit.title}</span>
                                    {hit.entityType === 'user' && hit.key ? (
                                        <span className="ml-auto truncate text-[11px] text-[var(--text-muted)]">
                                            {hit.key}
                                        </span>
                                    ) : null}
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
