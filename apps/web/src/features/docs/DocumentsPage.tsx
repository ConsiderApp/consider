import {
    prosemirrorToMarkdown,
    type DocumentDetailDto,
    type DocumentTreeItemDto,
    type ProseMirrorDoc,
    type TrashDocumentDto,
    type WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { Copy, Download, FileText, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BlockEditor from '../../components/editor/BlockEditor.js';
import PanelResizeHandle from '../../components/ui/PanelResizeHandle.js';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';
import DocumentOutline from './DocumentOutline.js';
import DocumentTree from './DocumentTree.js';

interface DocumentsPageProps {
    workspace: WorkspaceSummaryDto | null;
}

const DocumentsPage = ({ workspace }: DocumentsPageProps) => {
    const { docId } = useParams();
    const { t, formatDate } = useI18n();
    const { docsPanelWidth, setDocsPanelWidth } = useUIStore();
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const wsId = workspace?.id ?? '';
    const [showTrash, setShowTrash] = useState(false);
    const [title, setTitle] = useState('');
    const [content, setContent] = useState<ProseMirrorDoc>({
        type: 'doc',
        content: [{ type: 'paragraph' }]
    });
    const [version, setVersion] = useState(1);
    const [saveState, setSaveState] = useState<'saved' | 'unsaved' | 'saving' | 'conflict'>(
        'saved'
    );
    const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'error'>('idle');
    const [copiedLocal, setCopiedLocal] = useState(false);

    const saveTimerRef = useRef<number | null>(null);
    const editorRef = useRef<Editor | null>(null);
    const editorScrollRef = useRef<HTMLDivElement>(null);
    const mdInputRef = useRef<HTMLInputElement>(null);
    const pendingPayloadRef = useRef<{ title: string; contentJson: ProseMirrorDoc } | null>(null);
    const versionRef = useRef(1);

    const treeQuery = useQuery({
        queryKey: ['docs-tree', wsId],
        queryFn: () => apiRequest<DocumentTreeItemDto[]>(`/api/v1/w/${wsId}/docs/tree`),
        enabled: Boolean(wsId)
    });

    const trashQuery = useQuery({
        queryKey: ['docs-trash', wsId],
        queryFn: () => apiRequest<TrashDocumentDto[]>(`/api/v1/w/${wsId}/docs/trash`),
        enabled: Boolean(wsId) && showTrash
    });

    const activeDocId = docId ?? treeQuery.data?.[0]?.id ?? null;

    const docQuery = useQuery({
        queryKey: ['doc-detail', wsId, activeDocId],
        queryFn: () => apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${activeDocId}`),
        enabled: Boolean(wsId && activeDocId)
    });

    useEffect(() => {
        if (!docId && treeQuery.data && treeQuery.data.length > 0) {
            navigate(`/documents/${treeQuery.data[0]!.id}`, { replace: true });
        }
    }, [docId, navigate, treeQuery.data]);

    useEffect(() => {
        if (docQuery.data && docQuery.data.id === activeDocId) {
            setTitle(docQuery.data.title);
            setContent(docQuery.data.contentJson);
            setVersion(docQuery.data.version);
            versionRef.current = docQuery.data.version;
            setSaveState('saved');
            setCopiedLocal(false);
            pendingPayloadRef.current = null;
        }
    }, [activeDocId, docQuery.data]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                window.clearTimeout(saveTimerRef.current);
            }
        };
    }, []);

    const flushSave = useCallback(
        async (targetDocId: string) => {
            const payload = pendingPayloadRef.current;
            if (!payload || !wsId) {
                return;
            }
            setSaveState('saving');
            try {
                const updated = await apiRequest<DocumentDetailDto>(
                    `/api/v1/w/${wsId}/docs/${targetDocId}`,
                    {
                        method: 'PATCH',
                        body: JSON.stringify({
                            version: versionRef.current,
                            title: payload.title,
                            contentJson: payload.contentJson
                        })
                    }
                );
                versionRef.current = updated.version;
                setVersion(updated.version);
                pendingPayloadRef.current = null;
                setSaveState('saved');
                queryClient.setQueryData<DocumentTreeItemDto[]>(['docs-tree', wsId], (prev) =>
                    prev?.map((item) =>
                        item.id === updated.id
                            ? {
                                  ...item,
                                  title: updated.title,
                                  version: updated.version,
                                  updatedAt: updated.updatedAt
                              }
                            : item
                    )
                );
            } catch (err) {
                if (err instanceof ApiClientError && err.status === 409) {
                    setSaveState('conflict');
                } else {
                    setSaveState('unsaved');
                }
            }
        },
        [queryClient, wsId]
    );

    const scheduleSave = useCallback(
        (nextTitle: string, nextContent: ProseMirrorDoc) => {
            if (!activeDocId || saveState === 'conflict') {
                return;
            }
            pendingPayloadRef.current = { title: nextTitle, contentJson: nextContent };
            setSaveState('unsaved');
            if (saveTimerRef.current) {
                window.clearTimeout(saveTimerRef.current);
            }
            saveTimerRef.current = window.setTimeout(() => {
                void flushSave(activeDocId);
            }, 600);
        },
        [activeDocId, flushSave, saveState]
    );

    const createDocMutation = useMutation({
        mutationFn: (parentId: string | null) =>
            apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs`, {
                method: 'POST',
                body: JSON.stringify({ parentId, title: '' })
            }),
        onSuccess: (created) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            setShowTrash(false);
            navigate(`/documents/${created.id}`);
        }
    });

    const moveDocMutation = useMutation({
        mutationFn: (vars: { docId: string; parentId: string | null; position: number }) =>
            apiRequest(`/api/v1/w/${wsId}/docs/${vars.docId}/move`, {
                method: 'PATCH',
                body: JSON.stringify({ parentId: vars.parentId, position: vars.position })
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
        }
    });

    const deleteDocMutation = useMutation({
        mutationFn: (vars: { id: string; permanent?: boolean }) =>
            apiRequest(
                `/api/v1/w/${wsId}/docs/${vars.id}${vars.permanent ? '?permanent=true' : ''}`,
                { method: 'DELETE' }
            ),
        onSuccess: (_data, vars) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            queryClient.invalidateQueries({ queryKey: ['docs-trash', wsId] });
            if (vars.id === activeDocId) {
                navigate('/documents', { replace: true });
            }
        }
    });

    const restoreDocMutation = useMutation({
        mutationFn: (id: string) =>
            apiRequest(`/api/v1/w/${wsId}/docs/${id}/restore`, { method: 'POST' }),
        onSuccess: (_data, id) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            queryClient.invalidateQueries({ queryKey: ['docs-trash', wsId] });
            setShowTrash(false);
            navigate(`/documents/${id}`);
        }
    });

    const importMdMutation = useMutation({
        mutationFn: (vars: { title: string; markdown: string }) =>
            apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/import-markdown`, {
                method: 'POST',
                body: JSON.stringify(vars)
            }),
        onSuccess: (created) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            setShowTrash(false);
            navigate(`/documents/${created.id}`);
        }
    });

    const handleImportMarkdownFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) {
            return;
        }
        const text = await file.text();
        const fallbackTitle = file.name.replace(/\.(md|markdown|txt)$/i, '');
        importMdMutation.mutate({ title: fallbackTitle, markdown: text });
    };

    const handleReloadLatest = async () => {
        if (!activeDocId) {
            return;
        }
        const fresh = await queryClient.fetchQuery({
            queryKey: ['doc-detail', wsId, activeDocId],
            queryFn: () => apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${activeDocId}`),
            staleTime: 0
        });
        setTitle(fresh.title);
        setContent(fresh.contentJson);
        setVersion(fresh.version);
        versionRef.current = fresh.version;
        editorRef.current?.commands.setContent(fresh.contentJson, false);
        pendingPayloadRef.current = null;
        setSaveState('saved');
    };

    const handleCopyLocalMarkdown = async () => {
        const md = prosemirrorToMarkdown(title, content);
        await navigator.clipboard?.writeText(md).catch(() => undefined);
        setCopiedLocal(true);
    };

    const handleJumpToHeading = (headingIndex: number) => {
        const container = editorScrollRef.current;
        if (!container) return;
        const headingEls = container.querySelectorAll('.ProseMirror h1, .ProseMirror h2, .ProseMirror h3');
        const target = headingEls[headingIndex];
        if (target instanceof HTMLElement) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    if (!workspace) {
        return null;
    }

    return (
        <>
            {/* 2열: 카테고리 그룹형 문서 패널 (좌우 리사이즈 가능) */}
            <section
                style={{ width: docsPanelWidth }}
                className="flex h-full shrink-0 flex-col rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]"
            >
                <div className="flex h-12 items-center justify-between border-b border-[var(--border-hairline)] px-4">
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">
                        {t('pages.documentsTitle')}
                    </span>
                    <div className="flex items-center gap-0.5">
                        <button
                            type="button"
                            onClick={() => mdInputRef.current?.click()}
                            title={t('docs.importMd')}
                            aria-label={t('docs.importMd')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Upload size={14} strokeWidth={1.5} />
                        </button>
                        <button
                            type="button"
                            onClick={() => createDocMutation.mutate(null)}
                            title={t('docs.newCategory')}
                            aria-label={t('docs.newCategory')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Plus size={16} strokeWidth={1.5} />
                        </button>
                        <input
                            ref={mdInputRef}
                            type="file"
                            accept=".md,.markdown,.txt,text/markdown,text/plain"
                            onChange={handleImportMarkdownFile}
                            className="hidden"
                        />
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto px-3 py-4">
                    <DocumentTree
                        items={treeQuery.data ?? []}
                        activeDocId={showTrash ? null : activeDocId}
                        onSelect={(id) => {
                            setShowTrash(false);
                            navigate(`/documents/${id}`);
                        }}
                        onCreateChild={(parentId) => createDocMutation.mutate(parentId)}
                        onMove={(id, parentId, position) =>
                            moveDocMutation.mutate({ docId: id, parentId, position })
                        }
                    />
                </div>

                <div className="border-t border-[var(--border-hairline)] p-2.5">
                    <button
                        type="button"
                        onClick={() => setShowTrash((v) => !v)}
                        className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-[8px] px-2.5 text-[13px] ${
                            showTrash
                                ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                        }`}
                    >
                        <Trash2 size={15} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                        <span>{t('docs.trash')}</span>
                    </button>
                </div>
            </section>

            <PanelResizeHandle
                width={docsPanelWidth}
                onResize={setDocsPanelWidth}
                direction="left"
                label="Resize documents panel"
            />

            {/* 3열: 메인 에디터 캔버스 + 우측 플로팅 목차/역링크 카드 */}
            <section
                ref={editorScrollRef}
                className="flex min-w-0 flex-1 flex-col overflow-y-auto rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            >
                {showTrash ? (
                    <div className="mx-auto w-full max-w-[740px] px-10 py-10">
                        <h1 className="text-[22px] font-medium text-[var(--text-primary)]">
                            {t('docs.trash')}
                        </h1>
                        <div className="mt-4 divide-y divide-[var(--border-hairline)] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                            {(trashQuery.data ?? []).length === 0 ? (
                                <div className="px-4 py-8 text-center text-[13px] text-[var(--text-muted)]">
                                    {t('docs.trashEmpty')}
                                </div>
                            ) : (
                                (trashQuery.data ?? []).map((item) => (
                                    <div
                                        key={item.id}
                                        className="flex items-center justify-between gap-4 px-4 py-3"
                                    >
                                        <div className="min-w-0">
                                            <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                                {item.title.trim() || t('docs.untitled')}
                                            </div>
                                            <div className="text-[12px] text-[var(--text-muted)]">
                                                {formatDate(item.deletedAt)}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => restoreDocMutation.mutate(item.id)}
                                                className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                                            >
                                                <RotateCcw size={13} strokeWidth={1.5} />
                                                {t('docs.restore')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    deleteDocMutation.mutate({
                                                        id: item.id,
                                                        permanent: true
                                                    })
                                                }
                                                className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2.5 text-[12px] text-[var(--negative)] hover:bg-[var(--bg-raised)]"
                                            >
                                                <Trash2 size={13} strokeWidth={1.5} />
                                                {t('docs.deleteForever')}
                                            </button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                ) : activeDocId && docQuery.data ? (
                    <>
                        {saveState === 'conflict' ? (
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--negative)]/30 bg-[var(--negative)]/10 px-8 py-2.5 text-[13px] text-[var(--text-primary)]">
                                <span>{t('docs.conflictBanner')}</span>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={handleCopyLocalMarkdown}
                                        className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-[12px]"
                                    >
                                        <Copy size={13} strokeWidth={1.5} />
                                        {copiedLocal ? t('docs.copiedLocal') : t('docs.copyLocal')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={handleReloadLatest}
                                        className="h-7 cursor-pointer rounded-[6px] bg-[var(--btn-primary-bg)] px-2.5 text-[12px] font-medium text-[var(--btn-primary-fg)]"
                                    >
                                        {t('docs.reloadLatest')}
                                    </button>
                                </div>
                            </div>
                        ) : null}

                        {/* 조용한 상단 우측 문서 메타 액션 */}
                        <div className="flex items-center justify-end gap-2 px-6 pt-3.5 text-[12px] text-[var(--text-muted)]">
                            <span className="font-mono-tabular">v{version}</span>
                            <span>
                                {uploadStatus === 'uploading'
                                    ? t('docs.uploading')
                                    : uploadStatus === 'error'
                                      ? t('docs.uploadFailed')
                                      : saveState === 'saving'
                                        ? t('docs.saving')
                                        : saveState === 'unsaved'
                                          ? t('docs.unsaved')
                                          : saveState === 'saved'
                                            ? t('docs.saved')
                                            : ''}
                            </span>
                            <div className="mx-1 h-3.5 w-px bg-[var(--border-hairline)]" />
                            <a
                                href={`/api/v1/w/${wsId}/docs/${activeDocId}/export.md`}
                                download
                                title={t('docs.exportMd')}
                                aria-label={t('docs.exportMd')}
                                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <Download size={14} strokeWidth={1.5} />
                            </a>
                            <button
                                type="button"
                                onClick={() => deleteDocMutation.mutate({ id: activeDocId })}
                                title={t('docs.moveToTrash')}
                                aria-label={t('docs.moveToTrash')}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                            >
                                <Trash2 size={14} strokeWidth={1.5} />
                            </button>
                        </div>

                        {/* 본문 영역 + 우측 플로팅 목차 카드 */}
                        <div className="mx-auto flex w-full max-w-[1060px] items-start justify-center gap-10 px-8 pt-6 pb-24">
                            <div className="min-w-0 flex-1 max-w-[720px] pl-11">
                                {/* 제목 + 와이어프레임의 깔끔한 전체 폭 구분선 */}
                                <div className="mb-6 border-b border-[var(--border-hairline)] pb-4">
                                    <input
                                        type="text"
                                        value={title}
                                        placeholder={t('docs.titlePlaceholder')}
                                        onChange={(e) => {
                                            const nextTitle = e.target.value;
                                            setTitle(nextTitle);
                                            scheduleSave(nextTitle, content);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                                                e.preventDefault();
                                                editorRef.current?.commands.focus('start');
                                            }
                                        }}
                                        className="w-full bg-transparent text-[32px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                                    />
                                </div>

                                <BlockEditor
                                    key={docQuery.data.id}
                                    docId={docQuery.data.id}
                                    workspaceId={wsId}
                                    initialContent={docQuery.data.contentJson}
                                    editorRef={editorRef}
                                    onUploadStatus={setUploadStatus}
                                    onChange={(nextDoc) => {
                                        setContent(nextDoc);
                                        scheduleSave(title, nextDoc);
                                    }}
                                />
                            </div>

                            <DocumentOutline
                                workspaceId={wsId}
                                docId={docQuery.data.id}
                                content={content}
                                onJumpToHeading={handleJumpToHeading}
                            />
                        </div>
                    </>
                ) : (
                    <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
                        <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                            <FileText size={18} strokeWidth={1.5} />
                        </div>
                        <h1 className="mt-4 text-[16px] font-medium text-[var(--text-primary)]">
                            {t('pages.documentsTitle')}
                        </h1>
                        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                            {t('pages.documentsEmpty')}
                        </p>
                        <button
                            type="button"
                            onClick={() => createDocMutation.mutate(null)}
                            className="mt-5 h-9 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90"
                        >
                            {t('docs.newCategory')}
                        </button>
                    </div>
                )}
            </section>
        </>
    );
};

export default DocumentsPage;
