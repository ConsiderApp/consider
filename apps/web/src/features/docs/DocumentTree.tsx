import type { DocumentTreeItemDto } from '@consider/shared';
import {
    ArrowDown,
    ArrowUp,
    ChevronDown,
    ChevronRight,
    FileText,
    Plus
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useI18n } from '../../i18n/index.js';

interface DocumentTreeProps {
    items: DocumentTreeItemDto[];
    activeDocId: string | null;
    onSelect: (id: string) => void;
    onCreateChild: (parentId: string | null) => void;
    onMove: (docId: string, parentId: string | null, position: number) => void;
}

const DocumentTree = ({
    items,
    activeDocId,
    onSelect,
    onCreateChild,
    onMove
}: DocumentTreeProps) => {
    const { t } = useI18n();
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    const [draggingId, setDraggingId] = useState<string | null>(null);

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

    const reorderSibling = (
        siblings: DocumentTreeItemDto[],
        index: number,
        direction: 'up' | 'down'
    ) => {
        const current = siblings[index];
        if (!current) {
            return;
        }
        if (direction === 'up' && index > 0) {
            const prev = siblings[index - 1]!;
            const beforePrev = siblings[index - 2];
            const nextPos = beforePrev ? (beforePrev.position + prev.position) / 2 : prev.position - 500;
            onMove(current.id, current.parentId, nextPos);
        } else if (direction === 'down' && index < siblings.length - 1) {
            const next = siblings[index + 1]!;
            const afterNext = siblings[index + 2];
            const nextPos = afterNext ? (next.position + afterNext.position) / 2 : next.position + 500;
            onMove(current.id, current.parentId, nextPos);
        }
    };

    const renderBranch = (parentId: string | null, depth: number) => {
        const siblings = childrenByParent.get(parentId) ?? [];
        return siblings.map((doc, index) => {
            const kids = childrenByParent.get(doc.id) ?? [];
            const isCollapsed = collapsed.has(doc.id);
            const isActive = doc.id === activeDocId;

            return (
                <div key={doc.id}>
                    <div
                        draggable
                        onDragStart={(e) => {
                            setDraggingId(doc.id);
                            e.dataTransfer.setData('text/plain', doc.id);
                        }}
                        onDragOver={(e) => {
                            if (draggingId && draggingId !== doc.id) {
                                e.preventDefault();
                            }
                        }}
                        onDrop={(e) => {
                            e.preventDefault();
                            const sourceId = e.dataTransfer.getData('text/plain') || draggingId;
                            setDraggingId(null);
                            if (!sourceId || sourceId === doc.id) {
                                return;
                            }
                            const lastChild = kids[kids.length - 1];
                            const nextPos = (lastChild?.position ?? 0) + 1000;
                            onMove(sourceId, doc.id, nextPos);
                        }}
                        style={{ paddingLeft: `${8 + depth * 14}px` }}
                        className={`group flex h-8 items-center gap-1 rounded-[7px] pr-1.5 text-[13px] ${
                            isActive
                                ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                        <button
                            type="button"
                            onClick={() => kids.length > 0 && toggleCollapse(doc.id)}
                            aria-label="Toggle"
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[var(--text-muted)] ${
                                kids.length > 0 ? 'cursor-pointer hover:bg-[var(--bg-surface)]' : 'opacity-30'
                            }`}
                        >
                            {kids.length > 0 ? (
                                isCollapsed ? (
                                    <ChevronRight size={14} strokeWidth={1.5} />
                                ) : (
                                    <ChevronDown size={14} strokeWidth={1.5} />
                                )
                            ) : (
                                <FileText size={13} strokeWidth={1.5} />
                            )}
                        </button>

                        <button
                            type="button"
                            onClick={() => onSelect(doc.id)}
                            className="min-w-0 flex-1 cursor-pointer truncate text-left"
                        >
                            {doc.title.trim() || t('docs.untitled')}
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                            {index > 0 ? (
                                <button
                                    type="button"
                                    onClick={() => reorderSibling(siblings, index, 'up')}
                                    title={t('docs.moveUp')}
                                    aria-label={t('docs.moveUp')}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                >
                                    <ArrowUp size={12} strokeWidth={1.5} />
                                </button>
                            ) : null}
                            {index < siblings.length - 1 ? (
                                <button
                                    type="button"
                                    onClick={() => reorderSibling(siblings, index, 'down')}
                                    title={t('docs.moveDown')}
                                    aria-label={t('docs.moveDown')}
                                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                                >
                                    <ArrowDown size={12} strokeWidth={1.5} />
                                </button>
                            ) : null}
                            <button
                                type="button"
                                onClick={() => onCreateChild(doc.id)}
                                title={t('docs.newSubDoc')}
                                aria-label={t('docs.newSubDoc')}
                                className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                            >
                                <Plus size={13} strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>

                    {!isCollapsed && kids.length > 0 ? renderBranch(doc.id, depth + 1) : null}
                </div>
            );
        });
    };

    const roots = childrenByParent.get(null) ?? [];

    return (
        <div
            className="flex flex-col gap-0.5"
            onDragOver={(e) => {
                if (draggingId) {
                    e.preventDefault();
                }
            }}
            onDrop={(e) => {
                if (e.target !== e.currentTarget) {
                    return;
                }
                const sourceId = e.dataTransfer.getData('text/plain') || draggingId;
                setDraggingId(null);
                if (!sourceId) {
                    return;
                }
                const lastRoot = roots[roots.length - 1];
                onMove(sourceId, null, (lastRoot?.position ?? 0) + 1000);
            }}
        >
            {roots.length === 0 ? (
                <div className="px-2 py-4 text-[12px] text-[var(--text-muted)]">
                    {t('docs.emptyTree')}
                </div>
            ) : (
                renderBranch(null, 0)
            )}
        </div>
    );
};

export default DocumentTree;
