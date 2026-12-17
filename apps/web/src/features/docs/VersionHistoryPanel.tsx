import {
    computeLineDiff,
    prosemirrorToMarkdown,
    type DocumentVersionDetailDto,
    type DocumentVersionSummaryDto,
    type ProseMirrorDoc
} from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import { Eye, GitCompareArrows, History, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';

interface VersionHistoryPanelProps {
    workspaceId: string;
    docId: string;
    currentTitle: string;
    currentContent: ProseMirrorDoc;
    isRestoring: boolean;
    restoreError: string | null;
    onRestore: (versionId: string) => void;
    onClose: () => void;
}

interface PMNodeLike {
    type?: string;
    text?: string;
    attrs?: Record<string, unknown>;
    content?: PMNodeLike[];
}

function renderInlineText(nodes?: PMNodeLike[]): string {
    if (!nodes) return '';
    return nodes
        .map((node) => {
            if (typeof node.text === 'string') return node.text;
            if (node.type === 'mention') return `@${String(node.attrs?.label ?? '')}`;
            if (node.type === 'docLink') return `[${String(node.attrs?.label ?? 'Page')}]`;
            if (node.type === 'inlineMath') return `$${String(node.attrs?.latex ?? '')}$`;
            if (node.type === 'hardBreak') return '\n';
            return renderInlineText(node.content);
        })
        .join('');
}

function renderPreviewNode(node: PMNodeLike, key: string): ReactNode {
    switch (node.type) {
        case 'heading': {
            const level = Number(node.attrs?.level ?? 1);
            const sizeClass =
                level === 1
                    ? 'text-[18px] font-semibold'
                    : level === 2
                      ? 'text-[15px] font-semibold'
                      : 'text-[13px] font-semibold';
            return (
                <div key={key} className={`mt-3 mb-1 text-[var(--text-primary)] ${sizeClass}`}>
                    {renderInlineText(node.content) || '\u00A0'}
                </div>
            );
        }
        case 'paragraph': {
            const text = renderInlineText(node.content);
            return (
                <p
                    key={key}
                    className="my-1 whitespace-pre-wrap text-[13px] leading-[1.6] text-[var(--text-secondary)]"
                >
                    {text || '\u00A0'}
                </p>
            );
        }
        case 'bulletList':
            return (
                <ul key={key} className="my-1.5 list-disc space-y-0.5 pl-5 text-[13px]">
                    {(node.content ?? []).map((item, idx) => (
                        <li key={`${key}-${idx}`} className="text-[var(--text-secondary)]">
                            {renderInlineText(item.content)}
                        </li>
                    ))}
                </ul>
            );
        case 'orderedList':
            return (
                <ol key={key} className="my-1.5 list-decimal space-y-0.5 pl-5 text-[13px]">
                    {(node.content ?? []).map((item, idx) => (
                        <li key={`${key}-${idx}`} className="text-[var(--text-secondary)]">
                            {renderInlineText(item.content)}
                        </li>
                    ))}
                </ol>
            );
        case 'taskList':
            return (
                <div key={key} className="my-1.5 space-y-1 text-[13px]">
                    {(node.content ?? []).map((item, idx) => {
                        const checked = Boolean(item.attrs?.checked);
                        return (
                            <div
                                key={`${key}-${idx}`}
                                className="flex items-start gap-2 text-[var(--text-secondary)]"
                            >
                                <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                                    {checked ? '[x]' : '[ ]'}
                                </span>
                                <span className={checked ? 'line-through opacity-65' : ''}>
                                    {renderInlineText(item.content)}
                                </span>
                            </div>
                        );
                    })}
                </div>
            );
        case 'blockquote':
        case 'callout':
            return (
                <blockquote
                    key={key}
                    className="my-2 border-l-2 border-[var(--border-strong)] pl-3 text-[13px] text-[var(--text-secondary)]"
                >
                    {(node.content ?? []).map((child, idx) =>
                        renderPreviewNode(child, `${key}-${idx}`)
                    )}
                </blockquote>
            );
        case 'toggleBlock':
            return (
                <div
                    key={key}
                    className="my-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/50 px-3 py-2"
                >
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                        {String(node.attrs?.summary ?? '')}
                    </div>
                    <div className="mt-1 pl-3">
                        {(node.content ?? []).map((child, idx) =>
                            renderPreviewNode(child, `${key}-${idx}`)
                        )}
                    </div>
                </div>
            );
        case 'codeBlock':
            return (
                <pre
                    key={key}
                    className="my-2 overflow-x-auto rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 font-mono text-[12px] text-[var(--text-primary)]"
                >
                    <code>{renderInlineText(node.content)}</code>
                </pre>
            );
        case 'horizontalRule':
            return <hr key={key} className="my-3 border-[var(--border-hairline)]" />;
        default: {
            const fallback = renderInlineText(node.content);
            if (!fallback.trim()) return null;
            return (
                <p
                    key={key}
                    className="my-1 whitespace-pre-wrap text-[13px] text-[var(--text-secondary)]"
                >
                    {fallback}
                </p>
            );
        }
    }
}

const VersionHistoryPanel = ({
    workspaceId,
    docId,
    currentTitle,
    currentContent,
    isRestoring,
    restoreError,
    onRestore,
    onClose
}: VersionHistoryPanelProps) => {
    const { t, formatDate } = useI18n();
    const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);
    const [viewMode, setViewMode] = useState<'preview' | 'diff'>('preview');

    const listQuery = useQuery({
        queryKey: ['doc-versions', workspaceId, docId],
        queryFn: () =>
            apiRequest<DocumentVersionSummaryDto[]>(
                `/api/v1/w/${workspaceId}/docs/${docId}/versions`
            ),
        enabled: Boolean(workspaceId && docId)
    });

    const versions = useMemo(() => listQuery.data ?? [], [listQuery.data]);

    useEffect(() => {
        if (versions.length === 0) {
            setSelectedVersionId(null);
            return;
        }
        if (!selectedVersionId || !versions.some((v) => v.id === selectedVersionId)) {
            setSelectedVersionId(versions[0]!.id);
        }
    }, [selectedVersionId, versions]);

    const detailQuery = useQuery({
        queryKey: ['doc-version-detail', workspaceId, docId, selectedVersionId],
        queryFn: () =>
            apiRequest<DocumentVersionDetailDto>(
                `/api/v1/w/${workspaceId}/docs/${docId}/versions/${selectedVersionId}`
            ),
        enabled: Boolean(workspaceId && docId && selectedVersionId)
    });

    const selectedDetail = detailQuery.data ?? null;

    const diffResult = useMemo(() => {
        if (!selectedDetail || viewMode !== 'diff') {
            return null;
        }
        const versionMd = prosemirrorToMarkdown(
            selectedDetail.title,
            selectedDetail.contentJson
        );
        const currentMd = prosemirrorToMarkdown(currentTitle, currentContent);
        return computeLineDiff(versionMd, currentMd);
    }, [currentContent, currentTitle, selectedDetail, viewMode]);

    return (
        <aside className="flex h-full w-[440px] max-w-[52%] shrink-0 flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4">
                <div className="flex items-center gap-2">
                    <History size={15} strokeWidth={1.5} className="text-[var(--text-secondary)]" />
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">
                        {t('docs.versionHistory')}
                    </span>
                    {versions.length > 0 ? (
                        <span className="font-mono-tabular rounded-full bg-[var(--bg-raised)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                            {versions.length}
                        </span>
                    ) : null}
                </div>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('common.dismiss')}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                >
                    <X size={14} strokeWidth={1.5} />
                </button>
            </div>

            {/* 과거 버전 목록 */}
            <div className="max-h-[36%] shrink-0 overflow-y-auto border-b border-[var(--border-hairline)]">
                {listQuery.isLoading ? (
                    <div className="px-4 py-6 text-center text-[12px] text-[var(--text-muted)]">
                        {t('common.loading')}
                    </div>
                ) : versions.length === 0 ? (
                    <div className="px-4 py-6 text-center text-[12px] text-[var(--text-muted)]">
                        {t('docs.versionEmpty')}
                    </div>
                ) : (
                    <div className="divide-y divide-[var(--border-hairline)]">
                        {versions.map((ver, idx) => {
                            const selected = ver.id === selectedVersionId;
                            return (
                                <button
                                    key={ver.id}
                                    type="button"
                                    onClick={() => setSelectedVersionId(ver.id)}
                                    className={`flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                                        selected
                                            ? 'bg-[var(--bg-raised)]'
                                            : 'hover:bg-[var(--bg-raised)]/50'
                                    }`}
                                >
                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono-tabular text-[12px] font-medium text-[var(--text-primary)]">
                                                v{ver.versionNumber}
                                            </span>
                                            {idx === 0 ? (
                                                <span className="rounded-[4px] bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)]">
                                                    {t('docs.versionLatest')}
                                                </span>
                                            ) : null}
                                            {ver.restoredFromVersion !== null ? (
                                                <span className="rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                                                    {t('docs.versionRestoredFrom').replace(
                                                        '{version}',
                                                        String(ver.restoredFromVersion)
                                                    )}
                                                </span>
                                            ) : null}
                                        </div>
                                        <div className="mt-0.5 truncate text-[12px] text-[var(--text-secondary)]">
                                            {ver.title.trim() || t('docs.untitled')}
                                        </div>
                                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                                            <span>{ver.editorName || t('docs.unknownEditor')}</span>
                                            <span>·</span>
                                            <span>{formatDate(ver.createdAt)}</span>
                                        </div>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* 선택된 버전 미리보기 / Diff 비교 / 복원 */}
            <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2.5">
                    <div className="flex items-center rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5">
                        <button
                            type="button"
                            onClick={() => setViewMode('preview')}
                            className={`flex h-6 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium ${
                                viewMode === 'preview'
                                    ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                            <Eye size={12} strokeWidth={1.5} />
                            {t('docs.versionPreview')}
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('diff')}
                            className={`flex h-6 cursor-pointer items-center gap-1 rounded-[5px] px-2 text-[11px] font-medium ${
                                viewMode === 'diff'
                                    ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                        >
                            <GitCompareArrows size={12} strokeWidth={1.5} />
                            {t('docs.versionCompare')}
                        </button>
                    </div>

                    {selectedDetail ? (
                        <button
                            type="button"
                            disabled={isRestoring}
                            onClick={() => onRestore(selectedDetail.id)}
                            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:cursor-default disabled:opacity-50"
                        >
                            <RotateCcw size={12} strokeWidth={1.5} />
                            {isRestoring ? t('docs.versionRestoring') : t('docs.versionRestore')}
                        </button>
                    ) : null}
                </div>

                {restoreError ? (
                    <div className="border-b border-[var(--negative)]/30 bg-[var(--negative)]/10 px-4 py-2 text-[12px] text-[var(--negative)]">
                        {restoreError}
                    </div>
                ) : null}

                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
                    {!selectedVersionId ? null : detailQuery.isLoading || !selectedDetail ? (
                        <div className="py-8 text-center text-[12px] text-[var(--text-muted)]">
                            {t('common.loading')}
                        </div>
                    ) : viewMode === 'preview' ? (
                        <div>
                            <h3 className="border-b border-[var(--border-hairline)] pb-2 text-[18px] font-medium text-[var(--text-primary)]">
                                {selectedDetail.title.trim() || t('docs.untitled')}
                            </h3>
                            <div className="mt-2">
                                {((selectedDetail.contentJson.content ?? []) as PMNodeLike[]).map(
                                    (node, idx) => renderPreviewNode(node, `node-${idx}`)
                                )}
                            </div>
                        </div>
                    ) : diffResult ? (
                        <div>
                            <div className="mb-3 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                                <span>
                                    {t('docs.versionDiffCaption').replace(
                                        '{version}',
                                        String(selectedDetail.versionNumber)
                                    )}
                                </span>
                                <div className="font-mono-tabular flex items-center gap-2">
                                    <span className="text-[var(--positive)]">
                                        +{diffResult.addedCount}
                                    </span>
                                    <span className="text-[var(--negative)]">
                                        -{diffResult.removedCount}
                                    </span>
                                </div>
                            </div>

                            {diffResult.addedCount === 0 && diffResult.removedCount === 0 ? (
                                <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-6 text-center text-[12px] text-[var(--text-muted)]">
                                    {t('docs.versionNoDiff')}
                                </div>
                            ) : (
                                <div className="overflow-hidden rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[12px] leading-[1.6]">
                                    {diffResult.lines.map((line, idx) => {
                                        const rowClass =
                                            line.type === 'added'
                                                ? 'bg-[var(--positive)]/12 text-[var(--text-primary)]'
                                                : line.type === 'removed'
                                                  ? 'bg-[var(--negative)]/12 text-[var(--text-primary)]'
                                                  : 'text-[var(--text-muted)]';
                                        const sign =
                                            line.type === 'added'
                                                ? '+'
                                                : line.type === 'removed'
                                                  ? '-'
                                                  : ' ';
                                        const signClass =
                                            line.type === 'added'
                                                ? 'text-[var(--positive)]'
                                                : line.type === 'removed'
                                                  ? 'text-[var(--negative)]'
                                                  : 'text-[var(--text-muted)]/50';
                                        return (
                                            <div
                                                key={`${idx}-${line.type}`}
                                                className={`flex items-start gap-2 px-2.5 py-0.5 ${rowClass}`}
                                            >
                                                <span
                                                    className={`w-3 shrink-0 select-none ${signClass}`}
                                                >
                                                    {sign}
                                                </span>
                                                <span className="min-w-0 flex-1 break-words whitespace-pre-wrap">
                                                    {line.text || '\u00A0'}
                                                </span>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    ) : null}
                </div>
            </div>
        </aside>
    );
};

export default VersionHistoryPanel;
