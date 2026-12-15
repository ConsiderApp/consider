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
import {
    Copy,
    Download,
    FilePlus,
    FileText,
    RotateCcw,
    Trash2,
    Upload
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BacklinksPanel from '../../components/editor/BacklinksPanel.js';
import BlockEditor from '../../components/editor/BlockEditor.js';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import DocumentTree from './DocumentTree.js';

interface DocumentsPageProps {
    workspace: WorkspaceSummaryDto | null;
}

const DocumentsPage = ({ workspace }: DocumentsPageProps) => {
    const { docId } = useParams();
    const { t, formatDate } = useI18n();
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
    const [saveState, setSaveState] = useState<'saved' | 'unsaved' | 'saving' | 'conflict'>('saved');
    const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'error'>('idle');
    const [copiedLocal, setCopiedLocal] = useState(false);

    const saveTimerRef = useRef<number | null>(null);
    const editorRef = useRef<Editor | null>(null);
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

    if (!workspace) {
        return null;
    }

    return (
        <div className="flex h-full min-h-0 w-full">
            <section className="flex w-[248px] shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/50">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-2.5">
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">
                        {t('pages.documentsTitle')}
                    </span>
                    <div className="flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => mdInputRef.current?.click()}
                            title={t('docs.importMd')}
                            aria-label={t('docs.importMd')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <Upload size={15} strokeWidth={1.5} />
                        </button>
                        <button
                            type="button"
                            onClick={() => createDocMutation.mutate(null)}
                            title={t('docs.newDoc')}
                            aria-label={t('docs.newDoc')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <FilePlus size={15} strokeWidth={1.5} />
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

                <div className="flex-1 overflow-y-auto p-2">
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

                <div className="border-t border-[var(--border-hairline)] p-2">
                    <button
                        type="button"
                        onClick={() => setShowTrash((v) => !v)}
                        className={`flex h-8 w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-[13px] ${
                            showTrash
                                ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                        <Trash2 size={15} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                        <span>{t('docs.trash')}</span>
                    </button>
                </div>
            </section>

            <section className="flex min-w-0 flex-1 flex-col overflow-y-auto">
                {showTrash ? (
                    <div className="mx-auto w-full max-w-[760px] px-8 py-8">
                        <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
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
                        <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-6">
                            <div className="flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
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
                            </div>
                            <div className="flex items-center gap-1">
                                <a
                                    href={`/api/v1/w/${wsId}/docs/${activeDocId}/export.md`}
                                    download
                                    className="flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                >
                                    <Download size={14} strokeWidth={1.5} />
                                    <span>{t('docs.exportMd')}</span>
                                </a>
                                <button
                                    type="button"
                                    onClick={() => deleteDocMutation.mutate({ id: activeDocId })}
                                    className="flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                                >
                                    <Trash2 size={14} strokeWidth={1.5} />
                                    <span>{t('docs.moveToTrash')}</span>
                                </button>
                            </div>
                        </div>

                        {saveState === 'conflict' ? (
                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--negative)]/30 bg-[var(--negative)]/10 px-6 py-2.5 text-[13px] text-[var(--text-primary)]">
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

                        <div className="mx-auto w-full max-w-[760px] px-8 py-8">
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
                                className="mb-4 w-full bg-transparent text-[32px] font-medium leading-[1.2] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                            />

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

                            <BacklinksPanel
                                workspaceId={wsId}
                                entityType="doc"
                                entityId={docQuery.data.id}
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
                            {t('docs.newDoc')}
                        </button>
                    </div>
                )}
            </section>
        </div>
    );
};

export default DocumentsPage;
