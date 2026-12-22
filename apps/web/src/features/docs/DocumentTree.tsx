import type { DocumentTreeItemDto } from '@consider/shared';
import {
    AppWindow,
    ChevronDown,
    ChevronRight,
    Copy,
    ExternalLink,
    FileText,
    Lock,
    MoreHorizontal,
    Pencil,
    Plus,
    Trash2
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/index.js';
import { computeTreeIndent } from './treeIndent.js';

interface MenuState {
    doc: DocumentTreeItemDto;
    isCategory: boolean;
    top: number;
    left: number;
}

interface DocumentTreeProps {
    items: DocumentTreeItemDto[];
    panelWidth: number;
    activeDocId: string | null;
    autoRenameId: string | null;
    onAutoRenameHandled: () => void;
    onSelect: (id: string) => void;
    onCreateChild: (parentId: string) => void;
    onRename: (doc: DocumentTreeItemDto, nextTitle: string) => void;
    onDuplicate: (docId: string) => void;
    onDelete: (docId: string) => void;
    onMove: (docId: string, parentId: string | null, position: number) => void;
    onOpenPermissions: (doc: DocumentTreeItemDto) => void;
}

const DocumentTree = ({
    items,
    panelWidth,
    activeDocId,
    autoRenameId,
    onAutoRenameHandled,
    onSelect,
    onCreateChild,
    onRename,
    onDuplicate,
    onDelete,
    onMove,
    onOpenPermissions
}: DocumentTreeProps) => {
    const { t } = useI18n();
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [menu, setMenu] = useState<MenuState | null>(null);
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');
    const renameInputRef = useRef<HTMLInputElement>(null);

    const childrenByParent = useMemo(() => {
        const map = new Map<string | null, DocumentTreeItemDto[]>();
        for (const item of items) {
            const key = item.parentId ?? null;
            const list = map.get(key) ?? [];
            list.push(item);
            map.set(key, list);
        }
        for (const list of map.values()) {
            list.sort((a, b) => a.position - b.position);
        }
        return map;
    }, [items]);

    // 새 카테고리 생성 직후 바로 이름을 입력할 수 있도록 인라인 편집 포커스
    useEffect(() => {
        if (!autoRenameId) return;
        const target = items.find((i) => i.id === autoRenameId);
        if (target) {
            setRenamingId(target.id);
            setRenameDraft(target.title);
            onAutoRenameHandled();
        }
    }, [autoRenameId, items, onAutoRenameHandled]);

    useEffect(() => {
        if (renamingId) {
            requestAnimationFrame(() => {
                renameInputRef.current?.focus();
                renameInputRef.current?.select();
            });
        }
    }, [renamingId]);

    useEffect(() => {
        if (!menu) return;
        const close = () => setMenu(null);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setMenu(null);
        };
        window.addEventListener('mousedown', close);
        window.addEventListener('keydown', onKey);
        return () => {
            window.removeEventListener('mousedown', close);
            window.removeEventListener('keydown', onKey);
        };
    }, [menu]);

    const toggleCollapse = (id: string) => {
        setCollapsed((prev) => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    const startRename = (doc: DocumentTreeItemDto) => {
        setMenu(null);
        setRenamingId(doc.id);
        setRenameDraft(doc.title);
    };

    const commitRename = (doc: DocumentTreeItemDto) => {
        const trimmed = renameDraft.trim();
        setRenamingId(null);
        if (trimmed !== doc.title) {
            onRename(doc, trimmed);
        }
    };

    const openKebabMenu = (
        e: React.MouseEvent<HTMLButtonElement>,
        doc: DocumentTreeItemDto,
        isCategory: boolean
    ) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        const menuHeight = isCategory ? 132 : 240;
        const top = Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 12);
        const left = Math.min(rect.left, window.innerWidth - 208);
        setMenu({ doc, isCategory, top, left });
    };

    const openInNewTab = (docId: string) => {
        window.open(`/documents/${docId}`, '_blank', 'noopener,noreferrer');
        setMenu(null);
    };

    const openInNewWindow = (docId: string) => {
        window.open(
            `/documents/${docId}`,
            '_blank',
            'noopener,noreferrer,width=1200,height=820'
        );
        setMenu(null);
    };

    // 현재 펼쳐진 트리의 최대 깊이에 맞춰 들여쓰기를 동적으로 축소해 +/⋯ 버튼 이탈 방지
    const { indentStep, maxIndent } = useMemo(() => {
        const cats = childrenByParent.get(null) ?? [];
        let deepest = 1;
        const walk = (parentId: string, depth: number) => {
            if (collapsed.has(parentId)) return;
            const kids = childrenByParent.get(parentId) ?? [];
            for (const kid of kids) {
                if (depth > deepest) deepest = depth;
                walk(kid.id, depth + 1);
            }
        };
        for (const cat of cats) {
            walk(cat.id, 1);
        }
        return computeTreeIndent(panelWidth, deepest);
    }, [childrenByParent, collapsed, panelWidth]);

    // depth >= 1 실제 문서 페이지 행 렌더링
    const renderDocRows = (parentId: string, depth: number) => {
        const siblings = childrenByParent.get(parentId) ?? [];
        return siblings.map((doc) => {
            const kids = childrenByParent.get(doc.id) ?? [];
            const isCollapsed = collapsed.has(doc.id);
            const isActive = doc.id === activeDocId;
            const isMenuOpen = menu?.doc.id === doc.id;
            const isRenaming = renamingId === doc.id;
            const canEditDoc = doc.access !== 'view' && doc.access !== 'none';
            const indentPx = 6 + Math.min((depth - 1) * indentStep, maxIndent);

            return (
                <div key={doc.id} className="min-w-0">
                    <div
                        draggable={!isRenaming && canEditDoc}
                        onDragStart={(e) => {
                            if (!canEditDoc) return;
                            setDraggingId(doc.id);
                            e.dataTransfer.setData('text/plain', doc.id);
                        }}
                        onDragOver={(e) => {
                            if (canEditDoc && draggingId && draggingId !== doc.id) {
                                e.preventDefault();
                            }
                        }}
                        onDrop={(e) => {
                            e.preventDefault();
                            if (!canEditDoc) return;
                            const sourceId = e.dataTransfer.getData('text/plain') || draggingId;
                            setDraggingId(null);
                            if (!sourceId || sourceId === doc.id) {
                                return;
                            }
                            const lastChild = kids[kids.length - 1];
                            onMove(sourceId, doc.id, (lastChild?.position ?? 0) + 1000);
                        }}
                        style={{ paddingLeft: `${indentPx}px` }}
                        className={`group flex h-8 min-w-0 items-center gap-1.5 overflow-hidden rounded-[8px] border pr-1 text-[13px] ${
                            isActive
                                ? 'border-[var(--border-hairline)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                        }`}
                    >
                        {kids.length > 0 ? (
                            <button
                                type="button"
                                onClick={() => toggleCollapse(doc.id)}
                                aria-label="Toggle"
                                className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)]"
                            >
                                {isCollapsed ? (
                                    <ChevronRight size={13} strokeWidth={1.5} />
                                ) : (
                                    <ChevronDown size={13} strokeWidth={1.5} />
                                )}
                            </button>
                        ) : (
                            <FileText
                                size={14}
                                strokeWidth={1.5}
                                className="ml-0.5 shrink-0 text-[var(--text-muted)]"
                            />
                        )}

                        {isRenaming ? (
                            <input
                                ref={renameInputRef}
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => commitRename(doc)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                        e.preventDefault();
                                        commitRename(doc);
                                    } else if (e.key === 'Escape') {
                                        setRenamingId(null);
                                    }
                                }}
                                className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--accent)] bg-[var(--bg-canvas)] px-1.5 text-[12px] text-[var(--text-primary)] focus:outline-none"
                            />
                        ) : (
                            <button
                                type="button"
                                onClick={() => onSelect(doc.id)}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left"
                            >
                                <span className="truncate">
                                    {doc.title.trim() || t('docs.untitled')}
                                </span>
                                {doc.isRestricted ? (
                                    <Lock
                                        size={11}
                                        strokeWidth={1.6}
                                        className="shrink-0 text-[var(--text-muted)]"
                                    />
                                ) : null}
                            </button>
                        )}

                        {!isRenaming ? (
                            <div
                                className={`shrink-0 items-center gap-0.5 ${
                                    isMenuOpen
                                        ? 'flex'
                                        : 'hidden group-focus-within:flex group-hover:flex'
                                }`}
                            >
                                {canEditDoc ? (
                                    <button
                                        type="button"
                                        onClick={() => onCreateChild(doc.id)}
                                        title={t('docs.newSubDoc')}
                                        aria-label={t('docs.newSubDoc')}
                                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                    >
                                        <Plus size={13} strokeWidth={1.5} />
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    onClick={(e) => openKebabMenu(e, doc, false)}
                                    title={t('docs.moreActions')}
                                    aria-label={t('docs.moreActions')}
                                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                >
                                    <MoreHorizontal size={14} strokeWidth={1.5} />
                                </button>
                            </div>
                        ) : null}
                    </div>

                    {!isCollapsed && kids.length > 0 ? renderDocRows(doc.id, depth + 1) : null}
                </div>
            );
        });
    };

    // 최상위(parentId === null)는 문서를 묶는 순수 카테고리 구분 섹션으로만 동작
    const categories = childrenByParent.get(null) ?? [];

    return (
        <div className="flex min-w-0 flex-col gap-5">
            {categories.length === 0 ? (
                <div className="px-2 py-4 text-[12px] text-[var(--text-muted)]">
                    {t('docs.emptyTree')}
                </div>
            ) : (
                categories.map((cat) => {
                    const children = childrenByParent.get(cat.id) ?? [];
                    const isCollapsed = collapsed.has(cat.id);
                    const isRenaming = renamingId === cat.id;
                    const isMenuOpen = menu?.doc.id === cat.id;
                    const canEditCat = cat.access !== 'view' && cat.access !== 'none';
                    const canManageCat = cat.access === 'manage';

                    return (
                        <div
                            key={cat.id}
                            onDragOver={(e) => {
                                if (canEditCat && draggingId && draggingId !== cat.id) {
                                    e.preventDefault();
                                }
                            }}
                            onDrop={(e) => {
                                e.preventDefault();
                                if (!canEditCat) return;
                                const sourceId =
                                    e.dataTransfer.getData('text/plain') || draggingId;
                                setDraggingId(null);
                                if (!sourceId || sourceId === cat.id) {
                                    return;
                                }
                                const lastChild = children[children.length - 1];
                                onMove(sourceId, cat.id, (lastChild?.position ?? 0) + 1000);
                            }}
                            className="flex min-w-0 flex-col"
                        >
                            {/* 카테고리 헤더 (클릭 시 접기/펼치기, 문서로 열리지 않음) */}
                            <div className="group flex h-7 min-w-0 items-center justify-between gap-1 border-b border-[var(--border-hairline)] pb-1.5">
                                {isRenaming ? (
                                    <input
                                        ref={renameInputRef}
                                        type="text"
                                        value={renameDraft}
                                        onChange={(e) => setRenameDraft(e.target.value)}
                                        onBlur={() => commitRename(cat)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                                e.preventDefault();
                                                commitRename(cat);
                                            } else if (e.key === 'Escape') {
                                                setRenamingId(null);
                                            }
                                        }}
                                        className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--accent)] bg-[var(--bg-canvas)] px-1.5 text-[12px] font-medium text-[var(--text-primary)] focus:outline-none"
                                    />
                                ) : (
                                    <button
                                        type="button"
                                        onClick={() => toggleCollapse(cat.id)}
                                        onDoubleClick={() => {
                                            if (canEditCat) startRename(cat);
                                        }}
                                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                    >
                                        {isCollapsed ? (
                                            <ChevronRight
                                                size={13}
                                                strokeWidth={1.5}
                                                className="shrink-0 text-[var(--text-muted)]"
                                            />
                                        ) : (
                                            <ChevronDown
                                                size={13}
                                                strokeWidth={1.5}
                                                className="shrink-0 text-[var(--text-muted)]"
                                            />
                                        )}
                                        <span className="truncate">
                                            {cat.title.trim() || t('docs.categoryUntitled')}
                                        </span>
                                        {cat.isRestricted ? (
                                            <Lock
                                                size={11}
                                                strokeWidth={1.6}
                                                className="shrink-0 text-[var(--text-muted)]"
                                            />
                                        ) : null}
                                    </button>
                                )}

                                {!isRenaming && (canEditCat || canManageCat) ? (
                                    <div className="flex shrink-0 items-center gap-0.5">
                                        {canEditCat ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setCollapsed((prev) => {
                                                        const next = new Set(prev);
                                                        next.delete(cat.id);
                                                        return next;
                                                    });
                                                    onCreateChild(cat.id);
                                                }}
                                                title={t('docs.addPageToCategory')}
                                                aria-label={t('docs.addPageToCategory')}
                                                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                            >
                                                <Plus size={14} strokeWidth={1.5} />
                                            </button>
                                        ) : null}
                                        <button
                                            type="button"
                                            onClick={(e) => openKebabMenu(e, cat, true)}
                                            title={t('docs.moreActions')}
                                            aria-label={t('docs.moreActions')}
                                            className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] ${
                                                isMenuOpen
                                                    ? 'opacity-100'
                                                    : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                                            }`}
                                        >
                                            <MoreHorizontal size={14} strokeWidth={1.5} />
                                        </button>
                                    </div>
                                ) : null}
                            </div>

                            {!isCollapsed ? (
                                <div className="mt-1.5 flex flex-col gap-0.5">
                                    {children.length === 0 ? (
                                        <div className="px-2 py-1.5 text-[11px] text-[var(--text-muted)]">
                                            {t('docs.categoryEmpty')}
                                        </div>
                                    ) : (
                                        renderDocRows(cat.id, 1)
                                    )}
                                </div>
                            ) : null}
                        </div>
                    );
                })
            )}

            {/* 스크롤 컨테이너에 잘리지 않는 fixed 가로 케밥(⋯) 컨텍스트 메뉴 */}
            {menu ? (
                <div
                    role="menu"
                    style={{ top: menu.top, left: menu.left }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="fixed z-50 w-[196px] rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1"
                >
                    {!menu.isCategory &&
                    menu.doc.access !== 'view' &&
                    menu.doc.access !== 'none' ? (
                        <button
                            type="button"
                            onClick={() => {
                                onDuplicate(menu.doc.id);
                                setMenu(null);
                            }}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Copy size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                            {t('docs.duplicate')}
                        </button>
                    ) : null}

                    {menu.doc.access !== 'view' && menu.doc.access !== 'none' ? (
                        <button
                            type="button"
                            onClick={() => startRename(menu.doc)}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Pencil
                                size={14}
                                strokeWidth={1.5}
                                className="text-[var(--text-muted)]"
                            />
                            {t('docs.rename')}
                        </button>
                    ) : null}

                    {menu.doc.access === 'manage' ? (
                        <button
                            type="button"
                            onClick={() => {
                                onOpenPermissions(menu.doc);
                                setMenu(null);
                            }}
                            className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Lock size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                            {t('docs.permissions')}
                        </button>
                    ) : null}

                    {!menu.isCategory ? (
                        <>
                            <div className="my-1 h-px bg-[var(--border-hairline)]" />
                            <button
                                type="button"
                                onClick={() => openInNewTab(menu.doc.id)}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <ExternalLink
                                    size={14}
                                    strokeWidth={1.5}
                                    className="text-[var(--text-muted)]"
                                />
                                {t('docs.openInNewTab')}
                            </button>
                            <button
                                type="button"
                                onClick={() => openInNewWindow(menu.doc.id)}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <AppWindow
                                    size={14}
                                    strokeWidth={1.5}
                                    className="text-[var(--text-muted)]"
                                />
                                {t('docs.openInNewWindow')}
                            </button>
                        </>
                    ) : null}

                    {menu.doc.access !== 'view' && menu.doc.access !== 'none' ? (
                        <>
                            <div className="my-1 h-px bg-[var(--border-hairline)]" />
                            <button
                                type="button"
                                onClick={() => {
                                    onDelete(menu.doc.id);
                                    setMenu(null);
                                }}
                                className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-[6px] px-2.5 text-left text-[12px] text-[var(--negative)] hover:bg-[var(--bg-raised)]"
                            >
                                <Trash2 size={14} strokeWidth={1.5} />
                                {t('docs.moveToTrash')}
                            </button>
                        </>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};

export default DocumentTree;
