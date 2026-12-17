import type { BacklinkItemDto, ProseMirrorDoc } from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckSquare, FileText, Link2 } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';

interface HeadingItem {
    index: number;
    level: number;
    text: string;
}

interface PMNodeLike {
    type?: string;
    text?: string;
    attrs?: Record<string, unknown>;
    content?: PMNodeLike[];
}

function extractText(nodes?: PMNodeLike[]): string {
    if (!nodes) return '';
    return nodes
        .map((n) => (typeof n.text === 'string' ? n.text : extractText(n.content)))
        .join('');
}

function extractHeadings(doc: ProseMirrorDoc): HeadingItem[] {
    const items: HeadingItem[] = [];
    const topNodes = (doc.content ?? []) as unknown as PMNodeLike[];
    let idx = 0;

    for (const node of topNodes) {
        if (node.type === 'heading') {
            const level = Number(node.attrs?.level ?? 1);
            const text = extractText(node.content).trim();
            if (text) {
                items.push({ index: idx, level, text });
            }
            idx += 1;
        }
    }
    return items;
}

interface DocumentOutlineProps {
    workspaceId: string;
    docId: string;
    content: ProseMirrorDoc;
    onJumpToHeading: (headingIndex: number) => void;
}

const DocumentOutline = ({
    workspaceId,
    docId,
    content,
    onJumpToHeading
}: DocumentOutlineProps) => {
    const { t } = useI18n();
    const headings = useMemo(() => extractHeadings(content), [content]);

    const backlinksQuery = useQuery({
        queryKey: ['backlinks', workspaceId, 'doc', docId],
        queryFn: () =>
            apiRequest<BacklinkItemDto[]>(`/api/v1/w/${workspaceId}/links/doc/${docId}`),
        enabled: Boolean(workspaceId && docId)
    });

    const backlinks = backlinksQuery.data ?? [];

    return (
        <aside className="sticky top-6 hidden w-[224px] shrink-0 xl:block">
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="text-[12px] font-medium text-[var(--text-secondary)]">
                    {t('docs.outline')}
                </div>

                {headings.length === 0 ? (
                    <div className="mt-3 flex flex-col gap-2">
                        <div className="h-1.5 w-3/4 rounded-full bg-[var(--bg-raised)]" />
                        <div className="ml-3 h-1.5 w-2/3 rounded-full bg-[var(--bg-raised)]" />
                        <div className="ml-6 h-1.5 w-1/2 rounded-full bg-[var(--bg-raised)]" />
                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                            {t('docs.outlineEmpty')}
                        </p>
                    </div>
                ) : (
                    <nav className="mt-2.5 flex flex-col gap-0.5" aria-label={t('docs.outline')}>
                        {headings.map((h) => {
                            const padClass =
                                h.level === 1
                                    ? 'pl-0'
                                    : h.level === 2
                                      ? 'pl-3'
                                      : h.level === 3
                                        ? 'pl-6'
                                        : 'pl-8';
                            return (
                                <button
                                    key={`${h.index}-${h.text}`}
                                    type="button"
                                    onClick={() => onJumpToHeading(h.index)}
                                    className={`cursor-pointer truncate rounded-[6px] py-1 pr-2 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] ${padClass}`}
                                >
                                    {h.text}
                                </button>
                            );
                        })}
                    </nav>
                )}

                <div className="mt-5 border-t border-[var(--border-hairline)] pt-3.5">
                    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                        <Link2 size={13} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                        <span>
                            {t('links.backlinks')}
                            {backlinks.length > 0 ? ` · ${backlinks.length}` : ''}
                        </span>
                    </div>

                    {backlinks.length === 0 ? (
                        <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                            {t('links.empty')}
                        </p>
                    ) : (
                        <div className="mt-2 flex flex-col gap-1">
                            {backlinks.map((item) => {
                                const to =
                                    item.sourceType === 'doc'
                                        ? `/documents/${item.sourceId}`
                                        : `/issues/${item.sourceId}`;
                                const Icon = item.sourceType === 'doc' ? FileText : CheckSquare;
                                return (
                                    <Link
                                        key={`${item.sourceType}:${item.sourceId}:${item.linkKind}`}
                                        to={to}
                                        className="flex items-center gap-1.5 rounded-[6px] px-1.5 py-1 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                    >
                                        <Icon
                                            size={13}
                                            strokeWidth={1.5}
                                            className="shrink-0 text-[var(--text-muted)]"
                                        />
                                        {item.key ? (
                                            <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                                                {item.key}
                                            </span>
                                        ) : null}
                                        <span className="truncate">{item.title}</span>
                                    </Link>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </aside>
    );
};

export default DocumentOutline;
