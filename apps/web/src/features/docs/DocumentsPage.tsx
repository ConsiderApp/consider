import {
    DEFAULT_MEMBER_PERMISSIONS,
    prosemirrorToMarkdown,
    type DocPresenceUserDto,
    type DocumentDetailDto,
    type DocumentTreeItemDto,
    type ProseMirrorDoc,
    type TrashDocumentDto,
    type WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import {
    ArrowLeft,
    ArrowRight,
    ChevronRight,
    Copy,
    Download,
    FileText,
    History,
    Lock,
    Plus,
    RefreshCw,
    RotateCcw,
    Trash2,
    Upload
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import BlockEditor from '../../components/editor/BlockEditor.js';
import { trimTrailingEmptyBlocksJson } from '../../components/editor/trailingEmptyBlocks.js';
import PanelResizeHandle from '../../components/ui/PanelResizeHandle.js';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';
import { subscribeWorkspaceEvents } from '../../lib/workspaceEvents.js';
import {
    DocumentAutosaveController,
    type AutosaveStatus
} from './autosaveController.js';
import DocumentOutline from './DocumentOutline.js';
import DocumentPermissionsModal from './DocumentPermissionsModal.js';
import DocumentTree from './DocumentTree.js';
import VersionHistoryPanel from './VersionHistoryPanel.js';

interface DocumentsPageProps {
    workspace: WorkspaceSummaryDto | null;
    currentUserId: string;
    maxUploadMb?: number;
}

const LIVE_THROTTLE_MS = 280;
const POINTER_THROTTLE_MS = 90;
const LOCAL_TYPING_GRACE_MS = 450;

const DocumentsPage = ({ workspace, currentUserId, maxUploadMb = 10 }: DocumentsPageProps) => {
    const { docId } = useParams();
    const { t, formatDate } = useI18n();
    const {
        docsPanelWidth,
        setDocsPanelWidth,
        autosaveDebounceMs,
        autosaveIntervalSec
    } = useUIStore();
    const navigate = useNavigate();
    const queryClient = useQueryClient();

    const wsId = workspace?.id ?? '';
    const wsPerms = workspace?.permissions ?? DEFAULT_MEMBER_PERMISSIONS;
    const [showTrash, setShowTrash] = useState(false);
    const [showHistory, setShowHistory] = useState(false);
    const [permissionsTarget, setPermissionsTarget] = useState<DocumentTreeItemDto | null>(null);
    const [restoreError, setRestoreError] = useState<string | null>(null);
    const [autoRenameId, setAutoRenameId] = useState<string | null>(null);
    const [title, setTitle] = useState('');
    const [content, setContent] = useState<ProseMirrorDoc>({
        type: 'doc',
        content: [{ type: 'paragraph' }]
    });
    const [version, setVersion] = useState(1);
    const [saveState, setSaveState] = useState<AutosaveStatus>('saved');
    const [retryAttempt, setRetryAttempt] = useState(0);
    const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'error'>('idle');
    const [copiedLocal, setCopiedLocal] = useState(false);
    const [collaborators, setCollaborators] = useState<DocPresenceUserDto[]>([]);
    const [externalSync, setExternalSync] = useState<{
        seq: number;
        contentJson: ProseMirrorDoc;
    } | null>(null);

    // 문서 페이지 방문 히스토리 (상단 네비게이터 바 이전/다음 이동용)
    const [docHistory, setDocHistory] = useState<{ stack: string[]; index: number }>({
        stack: [],
        index: -1
    });
    const navigatingHistoryRef = useRef(false);

    const controllerRef = useRef<DocumentAutosaveController | null>(null);
    const controllerDocIdRef = useRef<string | null>(null);
    const autosaveDebounceMsRef = useRef(autosaveDebounceMs);
    autosaveDebounceMsRef.current = autosaveDebounceMs;
    const autosaveIntervalSecRef = useRef(autosaveIntervalSec);
    autosaveIntervalSecRef.current = autosaveIntervalSec;

    const liveTimerRef = useRef<number | null>(null);
    const pendingLiveRef = useRef<{
        docId: string;
        title: string;
        contentJson: ProseMirrorDoc;
        cursorX: number | null;
        cursorY: number | null;
    } | null>(null);
    const lastLocalInputAtRef = useRef<number>(0);
    const cursorPosRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
    const presenceThrottleRef = useRef<number>(0);
    const editorRef = useRef<Editor | null>(null);
    const editorScrollRef = useRef<HTMLDivElement>(null);
    const mdInputRef = useRef<HTMLInputElement>(null);
    const versionRef = useRef(1);

    const treeQuery = useQuery({
        queryKey: ['docs-tree', wsId],
        queryFn: () => apiRequest<DocumentTreeItemDto[]>(`/api/v1/w/${wsId}/docs/tree`),
        enabled: Boolean(wsId) && wsPerms.docView
    });

    const trashQuery = useQuery({
        queryKey: ['docs-trash', wsId],
        queryFn: () => apiRequest<TrashDocumentDto[]>(`/api/v1/w/${wsId}/docs/trash`),
        enabled: Boolean(wsId) && showTrash && wsPerms.docView
    });

    const treeItems = useMemo(() => treeQuery.data ?? [], [treeQuery.data]);
    const treeById = useMemo(
        () => new Map(treeItems.map((item) => [item.id, item])),
        [treeItems]
    );

    // 카테고리는 parentId === null인 구분용 섹션이고, 실제 문서 페이지는 parentId !== null
    const firstDocPage = useMemo(
        () => treeItems.find((item) => item.parentId !== null && item.access !== 'none') ?? null,
        [treeItems]
    );

    const requestedItem = docId ? treeById.get(docId) : undefined;
    const isRequestedCategory = requestedItem?.parentId === null;
    const isRequestedUnavailable = Boolean(
        docId &&
            treeQuery.isSuccess &&
            (!requestedItem || requestedItem.access === 'none')
    );
    const activeDocId =
        docId && !isRequestedCategory && !isRequestedUnavailable
            ? docId
            : (firstDocPage?.id ?? null);

    // URL에 docId가 없거나 카테고리 ID·권한 회수/삭제된 문서로 들어온 경우 즉시 이동 및 캐시 제거
    useEffect(() => {
        if (isRequestedUnavailable && docId) {
            if (controllerDocIdRef.current === docId && controllerRef.current) {
                controllerRef.current.dispose();
                controllerRef.current = null;
                controllerDocIdRef.current = null;
            }
            queryClient.removeQueries({ queryKey: ['doc-detail', wsId, docId] });
            navigate(firstDocPage ? `/documents/${firstDocPage.id}` : '/documents', {
                replace: true
            });
            return;
        }
        if ((!docId || isRequestedCategory) && firstDocPage) {
            navigate(`/documents/${firstDocPage.id}`, { replace: true });
        }
    }, [
        docId,
        firstDocPage,
        isRequestedCategory,
        isRequestedUnavailable,
        navigate,
        queryClient,
        wsId
    ]);

    // 문서 페이지 이동 히스토리 기록
    useEffect(() => {
        if (!activeDocId) return;
        if (navigatingHistoryRef.current) {
            navigatingHistoryRef.current = false;
            return;
        }
        setDocHistory((prev) => {
            if (prev.stack[prev.index] === activeDocId) {
                return prev;
            }
            const nextStack = [...prev.stack.slice(0, prev.index + 1), activeDocId];
            return { stack: nextStack, index: nextStack.length - 1 };
        });
    }, [activeDocId]);

    const docQuery = useQuery({
        queryKey: ['doc-detail', wsId, activeDocId],
        queryFn: () => apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${activeDocId}`),
        enabled: Boolean(wsId && activeDocId),
        retry: (failureCount, err) => {
            if (err instanceof ApiClientError && (err.status === 403 || err.status === 404)) {
                return false;
            }
            return failureCount < 1;
        }
    });

    // 열려 있던 문서의 권한이 회수(403)되거나 삭제(404)되면 즉시 캐시 제거 및 화면 전환
    useEffect(() => {
        if (!docQuery.isError || !activeDocId) return;
        const err = docQuery.error;
        if (err instanceof ApiClientError && (err.status === 403 || err.status === 404)) {
            if (controllerDocIdRef.current === activeDocId && controllerRef.current) {
                controllerRef.current.dispose();
                controllerRef.current = null;
                controllerDocIdRef.current = null;
            }
            queryClient.removeQueries({ queryKey: ['doc-detail', wsId, activeDocId] });
            void queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            const fallback = treeItems.find(
                (item) =>
                    item.parentId !== null && item.access !== 'none' && item.id !== activeDocId
            );
            navigate(fallback ? `/documents/${fallback.id}` : '/documents', { replace: true });
        }
    }, [activeDocId, docQuery.error, docQuery.isError, navigate, queryClient, treeItems, wsId]);

    // 실시간으로 읽기 전용(view)으로 하향된 경우 대기 중인 자동저장 드래프트 폐기
    useEffect(() => {
        if (docQuery.data?.access === 'view' && controllerRef.current) {
            controllerRef.current.reset(docQuery.data.version, {
                title: docQuery.data.title,
                contentJson: trimTrailingEmptyBlocksJson(docQuery.data.contentJson)
            });
            setSaveState('saved');
        }
    }, [docQuery.data?.access, docQuery.data?.contentJson, docQuery.data?.title, docQuery.data?.version]);

    useEffect(() => {
        if (!docQuery.data || docQuery.data.id !== activeDocId || !wsId) {
            return;
        }
        const doc = docQuery.data;
        const normalizedContent = trimTrailingEmptyBlocksJson(doc.contentJson);

        if (controllerDocIdRef.current !== doc.id || !controllerRef.current) {
            const prevCtrl = controllerRef.current;
            if (prevCtrl) {
                void prevCtrl.flush({ forceSnapshot: true, keepalive: true });
            }

            const ctrl = new DocumentAutosaveController({
                initialRevision: doc.version,
                initialDraft: { title: doc.title, contentJson: normalizedContent },
                debounceMs: autosaveDebounceMsRef.current,
                saveFn: async ({ draft, revision, createVersionSnapshot, keepalive }) => {
                    const updated = await apiRequest<DocumentDetailDto>(
                        `/api/v1/w/${wsId}/docs/${doc.id}`,
                        {
                            method: 'PATCH',
                            keepalive,
                            body: JSON.stringify({
                                version: revision,
                                title: draft.title,
                                contentJson: draft.contentJson,
                                createVersionSnapshot,
                                versionWindowSec: autosaveIntervalSecRef.current
                            })
                        }
                    );
                    return {
                        revision: updated.version,
                        title: updated.title,
                        contentJson: trimTrailingEmptyBlocksJson(updated.contentJson),
                        versionSnapshotCreated: updated.versionSnapshotCreated,
                        latestVersionNumber: updated.latestVersionNumber
                    };
                },
                isConflictError: (err) => err instanceof ApiClientError && err.status === 409,
                onStatusChange: (status, attempt) => {
                    if (controllerRef.current !== ctrl) return;
                    setSaveState(status);
                    setRetryAttempt(attempt);
                },
                onSaved: (saved) => {
                    queryClient.setQueryData<DocumentTreeItemDto[]>(['docs-tree', wsId], (prev) =>
                        prev?.map((item) =>
                            item.id === doc.id
                                ? {
                                      ...item,
                                      title: saved.title,
                                      version: saved.revision,
                                      updatedAt: new Date().toISOString()
                                  }
                                : item
                        )
                    );
                    queryClient.setQueryData<DocumentDetailDto>(
                        ['doc-detail', wsId, doc.id],
                        (prev) =>
                            prev
                                ? {
                                      ...prev,
                                      title: saved.title,
                                      contentJson: saved.contentJson,
                                      version: saved.revision
                                  }
                                : prev
                    );
                    if (saved.versionSnapshotCreated) {
                        queryClient.invalidateQueries({
                            queryKey: ['doc-versions', wsId, doc.id]
                        });
                    }
                    if (controllerRef.current !== ctrl) return;
                    versionRef.current = saved.revision;
                    setVersion(saved.revision);
                }
            });

            controllerRef.current = ctrl;
            controllerDocIdRef.current = doc.id;
            setTitle(doc.title);
            setContent(normalizedContent);
            setVersion(doc.version);
            versionRef.current = doc.version;
            setSaveState('saved');
            setRetryAttempt(0);
            setCopiedLocal(false);
            setRestoreError(null);
            setExternalSync(null);
        } else if (
            doc.version > controllerRef.current.getRevision() &&
            !controllerRef.current.hasUnsavedChanges()
        ) {
            controllerRef.current.reset(doc.version, {
                title: doc.title,
                contentJson: normalizedContent
            });
            setTitle(doc.title);
            setContent(normalizedContent);
            setVersion(doc.version);
            versionRef.current = doc.version;
            setSaveState('saved');
            setExternalSync((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                contentJson: normalizedContent
            }));
        }
    }, [activeDocId, docQuery.data, queryClient, wsId]);

    useEffect(() => {
        controllerRef.current?.setDebounceMs(autosaveDebounceMs);
    }, [autosaveDebounceMs]);

    useEffect(() => {
        return () => {
            const ctrl = controllerRef.current;
            if (ctrl) {
                void ctrl.flush({ forceSnapshot: true, keepalive: true });
                controllerRef.current = null;
                controllerDocIdRef.current = null;
            }
        };
    }, []);

    // 상단 네비게이터 바용 계층 브레드크럼 ([카테고리, ...상위문서, 현재문서])
    const breadcrumbs = useMemo(() => {
        if (!activeDocId) return [];
        const chain: DocumentTreeItemDto[] = [];
        const visited = new Set<string>();
        let cur = treeById.get(activeDocId);
        while (cur && !visited.has(cur.id)) {
            visited.add(cur.id);
            chain.unshift(cur);
            cur = cur.parentId ? treeById.get(cur.parentId) : undefined;
        }
        return chain;
    }, [activeDocId, treeById]);

    const canGoBack = docHistory.index > 0;
    const canGoForward = docHistory.index >= 0 && docHistory.index < docHistory.stack.length - 1;

    const stepHistory = (delta: -1 | 1) => {
        const nextIdx = docHistory.index + delta;
        const targetId = docHistory.stack[nextIdx];
        if (nextIdx < 0 || nextIdx >= docHistory.stack.length || !targetId) return;
        navigatingHistoryRef.current = true;
        setDocHistory((prev) => ({ ...prev, index: nextIdx }));
        setShowTrash(false);
        navigate(`/documents/${targetId}`);
    };

    const sendLiveBroadcast = useCallback(
        (targetDocId: string, nextTitle: string, nextContent: ProseMirrorDoc) => {
            if (!wsId) return;
            pendingLiveRef.current = {
                docId: targetDocId,
                title: nextTitle,
                contentJson: nextContent,
                cursorX: cursorPosRef.current.x,
                cursorY: cursorPosRef.current.y
            };
            if (liveTimerRef.current !== null) return;
            liveTimerRef.current = window.setTimeout(() => {
                liveTimerRef.current = null;
                const pending = pendingLiveRef.current;
                pendingLiveRef.current = null;
                if (!pending) return;
                void apiRequest(`/api/v1/w/${wsId}/docs/${pending.docId}/live`, {
                    method: 'POST',
                    body: JSON.stringify({
                        title: pending.title,
                        contentJson: pending.contentJson,
                        cursorX: pending.cursorX,
                        cursorY: pending.cursorY
                    })
                }).catch(() => undefined);
            }, LIVE_THROTTLE_MS);
        },
        [wsId]
    );

    // 1초 디바운스 순차 자동 저장 + 열람 중인 팀원에게 즉시 라이브 중계
    const scheduleSave = useCallback(
        (nextTitle: string, nextContent: ProseMirrorDoc) => {
            if (!activeDocId || saveState === 'conflict') {
                return;
            }
            lastLocalInputAtRef.current = Date.now();
            sendLiveBroadcast(activeDocId, nextTitle, nextContent);
            controllerRef.current?.schedule({
                title: nextTitle,
                contentJson: nextContent
            });
        },
        [activeDocId, saveState, sendLiveBroadcast]
    );

    // Ctrl/Cmd+S 스냅샷 생성, 네트워크 복구 자동 재시도, 탭 이탈/종료 시 유실 방지
    useEffect(() => {
        if (!activeDocId) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                void controllerRef.current?.flush({ forceSnapshot: true });
            }
        };
        const onVisibility = () => {
            if (document.visibilityState === 'hidden') {
                void controllerRef.current?.flush({ forceSnapshot: true, keepalive: true });
            }
        };
        const onPageHide = () => {
            void controllerRef.current?.flush({ forceSnapshot: true, keepalive: true });
        };
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            if (controllerRef.current?.hasUnsavedChanges()) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        const onOnline = () => {
            void controllerRef.current?.retryNow();
        };

        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pagehide', onPageHide);
        window.addEventListener('beforeunload', onBeforeUnload);
        window.addEventListener('online', onOnline);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pagehide', onPageHide);
            window.removeEventListener('beforeunload', onBeforeUnload);
            window.removeEventListener('online', onOnline);
        };
    }, [activeDocId]);

    // 실시간 프레즌스 입장/하트비트/이탈 및 SSE 라이브 문서 동기화 구독
    useEffect(() => {
        if (!wsId || !activeDocId) {
            setCollaborators([]);
            return;
        }
        let cancelled = false;
        const sendPresence = (opts: {
            cursorX?: number | null;
            cursorY?: number | null;
            isTyping?: boolean;
            leaving?: boolean;
        }) => {
            void apiRequest<{ users: DocPresenceUserDto[] }>(
                `/api/v1/w/${wsId}/docs/${activeDocId}/presence`,
                {
                    method: 'POST',
                    body: JSON.stringify(opts)
                }
            )
                .then((res) => {
                    if (!cancelled && !opts.leaving) {
                        setCollaborators(res.users.filter((u) => u.userId !== currentUserId));
                    }
                })
                .catch(() => undefined);
        };

        sendPresence({
            cursorX: cursorPosRef.current.x,
            cursorY: cursorPosRef.current.y,
            isTyping: false
        });
        const heartbeat = window.setInterval(() => {
            sendPresence({
                cursorX: cursorPosRef.current.x,
                cursorY: cursorPosRef.current.y,
                isTyping: false
            });
        }, 15_000);

        const unsubscribe = subscribeWorkspaceEvents((event) => {
            if (event.type === 'doc.presence' && event.docId === activeDocId) {
                setCollaborators(event.users.filter((u) => u.userId !== currentUserId));
            } else if (event.type === 'doc.live' && event.docId === activeDocId) {
                // 로컬이 직전 450ms 이내 직접 타이핑 중이 아니면 상대방 라이브 편집을 즉시 반영
                if (Date.now() - lastLocalInputAtRef.current > LOCAL_TYPING_GRACE_MS) {
                    const normalized = trimTrailingEmptyBlocksJson(event.contentJson);
                    setTitle(event.title);
                    setContent(normalized);
                    setSaveState('unsaved');
                    setExternalSync((prev) => ({
                        seq: (prev?.seq ?? 0) + 1,
                        contentJson: normalized
                    }));
                }
            } else if (event.type === 'doc.saved' && event.docId === activeDocId) {
                queryClient.setQueryData<DocumentTreeItemDto[]>(['docs-tree', wsId], (prev) =>
                    prev?.map((item) =>
                        item.id === event.docId
                            ? {
                                  ...item,
                                  title: event.title,
                                  version: event.version,
                                  updatedAt: event.updatedAt
                              }
                            : item
                    )
                );
                queryClient.setQueryData<DocumentDetailDto>(
                    ['doc-detail', wsId, event.docId],
                    (prev) =>
                        prev
                            ? {
                                  ...prev,
                                  title: event.title,
                                  contentJson: event.contentJson,
                                  version: event.version,
                                  updatedAt: event.updatedAt
                              }
                            : prev
                );
                queryClient.invalidateQueries({
                    queryKey: ['doc-versions', wsId, event.docId]
                });
                const normalized = trimTrailingEmptyBlocksJson(event.contentJson);
                const canApplyToEditor =
                    Date.now() - lastLocalInputAtRef.current > LOCAL_TYPING_GRACE_MS;
                versionRef.current = event.version;
                setVersion(event.version);
                controllerRef.current?.applyRemoteSaved(
                    event.version,
                    { title: event.title, contentJson: normalized },
                    canApplyToEditor
                );
                if (canApplyToEditor) {
                    setSaveState('saved');
                    setTitle(event.title);
                    setContent(normalized);
                    setExternalSync((prev) => ({
                        seq: (prev?.seq ?? 0) + 1,
                        contentJson: normalized
                    }));
                }
            }
        });

        return () => {
            cancelled = true;
            window.clearInterval(heartbeat);
            unsubscribe();
            if (liveTimerRef.current) {
                window.clearTimeout(liveTimerRef.current);
                liveTimerRef.current = null;
            }
            sendPresence({ leaving: true });
        };
    }, [activeDocId, currentUserId, queryClient, wsId]);

    const handlePointerMove = useCallback(
        (x: number, y: number, isTyping: boolean) => {
            cursorPosRef.current = { x, y };
            if (!wsId || !activeDocId) return;
            const now = Date.now();
            if (now - presenceThrottleRef.current < POINTER_THROTTLE_MS) return;
            presenceThrottleRef.current = now;
            void apiRequest(`/api/v1/w/${wsId}/docs/${activeDocId}/presence`, {
                method: 'POST',
                body: JSON.stringify({ cursorX: x, cursorY: y, isTyping })
            }).catch(() => undefined);
        },
        [activeDocId, wsId]
    );

    const handleMentionUser = useCallback(
        (targetUserId: string) => {
            if (!wsId || !activeDocId) return;
            void apiRequest(`/api/v1/w/${wsId}/docs/${activeDocId}/mention`, {
                method: 'POST',
                body: JSON.stringify({ userId: targetUserId })
            }).catch(() => undefined);
        },
        [activeDocId, wsId]
    );

    const createCategoryMutation = useMutation({
        mutationFn: () => {
            const categoryCount = treeItems.filter((i) => i.parentId === null).length;
            return apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs`, {
                method: 'POST',
                body: JSON.stringify({
                    parentId: null,
                    title: `${t('docs.newCategory')} ${categoryCount + 1}`
                })
            });
        },
        onSuccess: (created) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            setAutoRenameId(created.id);
        }
    });

    const ensureCategoryId = async (): Promise<string> => {
        const existingCat = treeItems.find(
            (i) => i.parentId === null && i.access !== 'view' && i.access !== 'none'
        );
        if (existingCat) return existingCat.id;
        const newCat = await apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs`, {
            method: 'POST',
            body: JSON.stringify({ parentId: null, title: `${t('docs.newCategory')} 1` })
        });
        return newCat.id;
    };

    const createPageMutation = useMutation({
        mutationFn: async (parentId: string | null) => {
            const targetParentId = parentId ?? (await ensureCategoryId());
            return apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs`, {
                method: 'POST',
                body: JSON.stringify({ parentId: targetParentId, title: '' })
            });
        },
        onSuccess: (created) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            setShowTrash(false);
            navigate(`/documents/${created.id}`);
        }
    });

    const renameDocMutation = useMutation({
        mutationFn: (vars: { doc: DocumentTreeItemDto; nextTitle: string }) =>
            apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${vars.doc.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ version: vars.doc.version, title: vars.nextTitle })
            }),
        onSuccess: (updated) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            queryClient.setQueryData<DocumentDetailDto>(['doc-detail', wsId, updated.id], updated);
            if (updated.id === activeDocId) {
                const normalized = trimTrailingEmptyBlocksJson(updated.contentJson);
                setTitle(updated.title);
                setVersion(updated.version);
                versionRef.current = updated.version;
                controllerRef.current?.reset(updated.version, {
                    title: updated.title,
                    contentJson: normalized
                });
            }
        }
    });

    const duplicateDocMutation = useMutation({
        mutationFn: (id: string) =>
            apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${id}/duplicate`, {
                method: 'POST'
            }),
        onSuccess: (duplicated) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            setShowTrash(false);
            navigate(`/documents/${duplicated.id}`);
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
            apiRequest<{ deletedIds: string[]; permanent: boolean }>(
                `/api/v1/w/${wsId}/docs/${vars.id}${vars.permanent ? '?permanent=true' : ''}`,
                { method: 'DELETE' }
            ),
        onSuccess: (res) => {
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            queryClient.invalidateQueries({ queryKey: ['docs-trash', wsId] });
            const removed = new Set(res.deletedIds);
            setDocHistory((prev) => {
                const kept = prev.stack.filter((id) => !removed.has(id));
                const nextIndex = Math.min(prev.index, kept.length - 1);
                return { stack: kept, index: nextIndex };
            });
            if (activeDocId && removed.has(activeDocId)) {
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
        mutationFn: async (vars: { title: string; markdown: string }) => {
            const parentId = await ensureCategoryId();
            return apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/import-markdown`, {
                method: 'POST',
                body: JSON.stringify({ ...vars, parentId })
            });
        },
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

    const restoreVersionMutation = useMutation({
        mutationFn: async (versionId: string) => {
            if (!activeDocId) {
                throw new Error('No active document');
            }
            setRestoreError(null);
            // 복원 직전 진행 중인 저장을 먼저 완료해 최신 revision으로 낙관적 잠금 검증
            if (controllerRef.current?.hasUnsavedChanges()) {
                await controllerRef.current.flush();
            }
            const expectedRevision = controllerRef.current?.getRevision() ?? versionRef.current;
            return apiRequest<DocumentDetailDto>(
                `/api/v1/w/${wsId}/docs/${activeDocId}/versions/${versionId}/restore`,
                {
                    method: 'POST',
                    body: JSON.stringify({ expectedRevision })
                }
            );
        },
        onSuccess: (restored) => {
            const normalized = trimTrailingEmptyBlocksJson(restored.contentJson);
            setTitle(restored.title);
            setContent(normalized);
            setVersion(restored.version);
            versionRef.current = restored.version;
            controllerRef.current?.reset(restored.version, {
                title: restored.title,
                contentJson: normalized
            });
            setSaveState('saved');
            setRestoreError(null);
            setExternalSync((prev) => ({
                seq: (prev?.seq ?? 0) + 1,
                contentJson: normalized
            }));
            queryClient.setQueryData<DocumentDetailDto>(['doc-detail', wsId, restored.id], restored);
            queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
            queryClient.invalidateQueries({ queryKey: ['doc-versions', wsId, restored.id] });
        },
        onError: (err) => {
            if (err instanceof ApiClientError && err.status === 409) {
                setSaveState('conflict');
                setRestoreError(t('docs.conflictBanner'));
            } else {
                setRestoreError(t('docs.versionRestoreFailed'));
            }
        }
    });

    const handleReloadLatest = async () => {
        if (!activeDocId) {
            return;
        }
        const fresh = await queryClient.fetchQuery({
            queryKey: ['doc-detail', wsId, activeDocId],
            queryFn: () => apiRequest<DocumentDetailDto>(`/api/v1/w/${wsId}/docs/${activeDocId}`),
            staleTime: 0
        });
        const normalized = trimTrailingEmptyBlocksJson(fresh.contentJson);
        setTitle(fresh.title);
        setContent(normalized);
        setVersion(fresh.version);
        versionRef.current = fresh.version;
        controllerRef.current?.reset(fresh.version, {
            title: fresh.title,
            contentJson: normalized
        });
        setExternalSync((prev) => ({
            seq: (prev?.seq ?? 0) + 1,
            contentJson: normalized
        }));
        setSaveState('saved');
        setRestoreError(null);
    };

    const handleCopyLocalMarkdown = async () => {
        const md = prosemirrorToMarkdown(title, content);
        await navigator.clipboard?.writeText(md).catch(() => undefined);
        setCopiedLocal(true);
    };

    const handleJumpToHeading = (headingIndex: number) => {
        const container = editorScrollRef.current;
        if (!container) return;
        const headingEls = container.querySelectorAll(
            '.ProseMirror h1, .ProseMirror h2, .ProseMirror h3, .ProseMirror h4'
        );
        const target = headingEls[headingIndex];
        if (target instanceof HTMLElement) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    };

    if (!workspace) {
        return null;
    }

    if (!wsPerms.docView) {
        return (
            <section className="flex min-w-0 flex-1 flex-col items-center justify-center rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-6 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                    <Lock size={18} strokeWidth={1.5} />
                </div>
                <p className="mt-3 text-[13px] text-[var(--text-secondary)]">
                    {t('settings.noPermissionDocs')}
                </p>
            </section>
        );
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
                    {wsPerms.docCreate ? (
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
                                onClick={() => createCategoryMutation.mutate()}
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
                    ) : null}
                </div>

                <div className="flex-1 overflow-x-hidden overflow-y-auto px-3 py-4">
                    <DocumentTree
                        items={treeItems}
                        panelWidth={docsPanelWidth}
                        activeDocId={showTrash ? null : activeDocId}
                        autoRenameId={autoRenameId}
                        onAutoRenameHandled={() => setAutoRenameId(null)}
                        onSelect={(id) => {
                            setShowTrash(false);
                            navigate(`/documents/${id}`);
                        }}
                        onCreateChild={(parentId) => createPageMutation.mutate(parentId)}
                        onRename={(doc, nextTitle) =>
                            renameDocMutation.mutate({ doc, nextTitle })
                        }
                        onDuplicate={(id) => duplicateDocMutation.mutate(id)}
                        onDelete={(id) => deleteDocMutation.mutate({ id })}
                        onMove={(id, parentId, position) =>
                            moveDocMutation.mutate({ docId: id, parentId, position })
                        }
                        onOpenPermissions={(doc) => setPermissionsTarget(doc)}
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

            {/* 3열: 상단 네비게이터 바 + 메인 에디터 캔버스 + 우측 플로팅 목차 카드 */}
            <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                {showTrash ? (
                    <div className="flex-1 overflow-y-auto">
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
                    </div>
                ) : activeDocId &&
                  docQuery.data &&
                  !docQuery.isError &&
                  docQuery.data.id === activeDocId &&
                  (!treeQuery.isSuccess ||
                      (treeById.has(activeDocId) &&
                          treeById.get(activeDocId)?.access !== 'none')) ? (
                    <>
                        {/* 상단 네비게이터 바: 이전/다음 문서 이동 + 계층 브레드크럼 + 저장 상태 */}
                        <div className="flex h-11 shrink-0 items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-4">
                            <div className="flex min-w-0 items-center gap-1">
                                <button
                                    type="button"
                                    disabled={!canGoBack}
                                    onClick={() => stepHistory(-1)}
                                    title={t('docs.navBack')}
                                    aria-label={t('docs.navBack')}
                                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] disabled:cursor-default disabled:opacity-30"
                                >
                                    <ArrowLeft size={15} strokeWidth={1.5} />
                                </button>
                                <button
                                    type="button"
                                    disabled={!canGoForward}
                                    onClick={() => stepHistory(1)}
                                    title={t('docs.navForward')}
                                    aria-label={t('docs.navForward')}
                                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)] disabled:cursor-default disabled:opacity-30"
                                >
                                    <ArrowRight size={15} strokeWidth={1.5} />
                                </button>

                                <div className="mx-1.5 h-3.5 w-px shrink-0 bg-[var(--border-hairline)]" />

                                <nav
                                    aria-label="Breadcrumb"
                                    className="flex min-w-0 items-center gap-1 text-[12px]"
                                >
                                    {breadcrumbs.map((crumb, idx) => {
                                        const isLast = idx === breadcrumbs.length - 1;
                                        const isCat = crumb.parentId === null;
                                        const label = isLast
                                            ? title.trim() || t('docs.untitled')
                                            : crumb.title.trim() ||
                                              (isCat
                                                  ? t('docs.categoryUntitled')
                                                  : t('docs.untitled'));

                                        return (
                                            <span
                                                key={crumb.id}
                                                className="flex min-w-0 items-center gap-1"
                                            >
                                                {idx > 0 ? (
                                                    <ChevronRight
                                                        size={13}
                                                        strokeWidth={1.5}
                                                        className="shrink-0 text-[var(--text-muted)]"
                                                    />
                                                ) : null}
                                                {isLast ? (
                                                    <span className="truncate font-medium text-[var(--text-primary)]">
                                                        {label}
                                                    </span>
                                                ) : isCat ? (
                                                    <span className="truncate text-[var(--text-muted)]">
                                                        {label}
                                                    </span>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            navigate(`/documents/${crumb.id}`)
                                                        }
                                                        className="cursor-pointer truncate rounded-[5px] px-1.5 py-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                                    >
                                                        {label}
                                                    </button>
                                                )}
                                            </span>
                                        );
                                    })}
                                </nav>
                            </div>

                            <div className="flex shrink-0 items-center gap-2 text-[12px] text-[var(--text-muted)]">
                                {collaborators.length > 0 ? (
                                    <>
                                        <div className="flex items-center gap-1">
                                            {collaborators.map((collab) => (
                                                <span
                                                    key={collab.userId}
                                                    style={{
                                                        borderColor: `${collab.color}55`,
                                                        backgroundColor: `${collab.color}1a`,
                                                        color: collab.color
                                                    }}
                                                    title={
                                                        collab.isTyping
                                                            ? `${collab.name} (${t('docs.editingNow')})`
                                                            : collab.name
                                                    }
                                                    className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium"
                                                >
                                                    <span
                                                        style={{ backgroundColor: collab.color }}
                                                        className={`h-1.5 w-1.5 rounded-full ${
                                                            collab.isTyping ? 'animate-pulse' : ''
                                                        }`}
                                                    />
                                                    <span className="max-w-[90px] truncate">
                                                        {collab.name}
                                                    </span>
                                                </span>
                                            ))}
                                        </div>
                                        <div className="mx-0.5 h-3.5 w-px bg-[var(--border-hairline)]" />
                                    </>
                                ) : null}
                                <span className="font-mono-tabular">r{version}</span>
                                {docQuery.data.access === 'view' ? (
                                    <span className="inline-flex h-6 items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[11px] font-medium text-[var(--text-secondary)]">
                                        <Lock size={11} strokeWidth={1.6} />
                                        {t('docs.readOnlyBadge')}
                                    </span>
                                ) : saveState === 'error' ? (
                                    <button
                                        type="button"
                                        onClick={() => void controllerRef.current?.retryNow()}
                                        className="flex h-6 cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--negative)]/40 bg-[var(--negative)]/10 px-2 text-[11px] font-medium text-[var(--negative)] hover:bg-[var(--negative)]/20"
                                        title={t('docs.saveRetryHint')}
                                    >
                                        <RefreshCw size={11} strokeWidth={1.75} />
                                        <span>
                                            {t('docs.saveFailed')}
                                            {retryAttempt > 1 ? ` (${retryAttempt})` : ''}
                                        </span>
                                    </button>
                                ) : (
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
                                )}
                                <div className="mx-0.5 h-3.5 w-px bg-[var(--border-hairline)]" />
                                {docQuery.data.access === 'manage' ? (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            setPermissionsTarget({
                                                id: docQuery.data.id,
                                                workspaceId: docQuery.data.workspaceId,
                                                parentId: docQuery.data.parentId,
                                                title: title || docQuery.data.title,
                                                icon: docQuery.data.icon,
                                                position: docQuery.data.position,
                                                version: docQuery.data.version,
                                                updatedAt: docQuery.data.updatedAt,
                                                access: docQuery.data.access,
                                                defaultAccess: docQuery.data.defaultAccess,
                                                isRestricted: docQuery.data.isRestricted
                                            })
                                        }
                                        title={t('docs.permissions')}
                                        aria-label={t('docs.permissions')}
                                        className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] ${
                                            docQuery.data.isRestricted
                                                ? 'text-[var(--accent)] hover:bg-[var(--bg-raised)]'
                                                : 'text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
                                        }`}
                                    >
                                        <Lock size={14} strokeWidth={1.5} />
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    onClick={() => setShowHistory((v) => !v)}
                                    title={t('docs.versionHistory')}
                                    aria-label={t('docs.versionHistory')}
                                    className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] ${
                                        showHistory
                                            ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                            : 'text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
                                    }`}
                                >
                                    <History size={14} strokeWidth={1.5} />
                                </button>
                                <a
                                    href={`/api/v1/w/${wsId}/docs/${activeDocId}/export.md`}
                                    download
                                    title={t('docs.exportMd')}
                                    aria-label={t('docs.exportMd')}
                                    className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                >
                                    <Download size={14} strokeWidth={1.5} />
                                </a>
                                {docQuery.data.access !== 'view' && wsPerms.docDelete ? (
                                    <button
                                        type="button"
                                        onClick={() => deleteDocMutation.mutate({ id: activeDocId })}
                                        title={t('docs.moveToTrash')}
                                        aria-label={t('docs.moveToTrash')}
                                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                                    >
                                        <Trash2 size={14} strokeWidth={1.5} />
                                    </button>
                                ) : null}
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

                        {/* 본문 영역 + 우측 목차 / 버전 기록 패널 */}
                        <div className="flex min-h-0 flex-1 overflow-hidden">
                            <div
                                ref={editorScrollRef}
                                onMouseDown={(e) => {
                                    if (docQuery.data?.access === 'view') return;
                                    const target = e.target as HTMLElement | null;
                                    if (
                                        !target ||
                                        target.closest(
                                            '.ProseMirror, input, textarea, button, a, aside, form, [role="menu"], [role="listbox"]'
                                        )
                                    ) {
                                        return;
                                    }
                                    const ed = editorRef.current;
                                    if (!ed) return;
                                    const pmRoot =
                                        editorScrollRef.current?.querySelector('.ProseMirror');
                                    const lastBlock = pmRoot?.lastElementChild;
                                    if (
                                        lastBlock &&
                                        e.clientY < lastBlock.getBoundingClientRect().bottom
                                    ) {
                                        return;
                                    }
                                    e.preventDefault();
                                    const lastChild = ed.state.doc.lastChild;
                                    if (
                                        lastChild &&
                                        lastChild.type.name === 'paragraph' &&
                                        lastChild.content.size === 0
                                    ) {
                                        ed.chain().focus('end').run();
                                    } else {
                                        const endPos = ed.state.doc.content.size;
                                        ed.chain()
                                            .insertContentAt(endPos, { type: 'paragraph' })
                                            .focus(endPos + 1)
                                            .run();
                                    }
                                }}
                                className="min-h-0 min-w-0 flex-1 overflow-y-auto"
                            >
                                <div className="mx-auto flex w-full max-w-[1060px] items-start justify-center gap-10 px-8 pt-8 pb-24">
                                    <div className="min-w-0 max-w-[720px] flex-1">
                                        <div className="mb-6 pl-12">
                                            <div className="border-b border-[var(--border-hairline)] pb-4">
                                                <input
                                                    type="text"
                                                    value={title}
                                                    readOnly={docQuery.data.access === 'view'}
                                                    placeholder={t('docs.titlePlaceholder')}
                                                    onChange={(e) => {
                                                        if (docQuery.data?.access === 'view') {
                                                            return;
                                                        }
                                                        const nextTitle = e.target.value;
                                                        setTitle(nextTitle);
                                                        scheduleSave(nextTitle, content);
                                                    }}
                                                    onKeyDown={(e) => {
                                                        if (
                                                            e.key === 'Enter' &&
                                                            !e.nativeEvent.isComposing
                                                        ) {
                                                            e.preventDefault();
                                                            editorRef.current?.commands.focus(
                                                                'start'
                                                            );
                                                        }
                                                    }}
                                                    className="w-full bg-transparent text-[32px] font-medium leading-[1.2] tracking-[-0.02em] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                                                />
                                            </div>
                                        </div>

                                        <BlockEditor
                                            key={docQuery.data.id}
                                            docId={docQuery.data.id}
                                            workspaceId={wsId}
                                            initialContent={docQuery.data.contentJson}
                                            editorRef={editorRef}
                                            editable={docQuery.data.access !== 'view'}
                                            maxUploadMb={maxUploadMb}
                                            remoteCollaborators={collaborators}
                                            externalSync={externalSync}
                                            onPointerMove={handlePointerMove}
                                            onMentionUser={handleMentionUser}
                                            onUploadStatus={setUploadStatus}
                                            onSubPageCreated={() => {
                                                queryClient.invalidateQueries({
                                                    queryKey: ['docs-tree', wsId]
                                                });
                                            }}
                                            onChange={(nextDoc) => {
                                                if (docQuery.data?.access === 'view') return;
                                                setContent(nextDoc);
                                                scheduleSave(title, nextDoc);
                                            }}
                                        />
                                    </div>

                                    {!showHistory ? (
                                        <DocumentOutline
                                            workspaceId={wsId}
                                            docId={docQuery.data.id}
                                            content={content}
                                            onJumpToHeading={handleJumpToHeading}
                                        />
                                    ) : null}
                                </div>
                            </div>

                            {showHistory ? (
                                <VersionHistoryPanel
                                    workspaceId={wsId}
                                    docId={docQuery.data.id}
                                    currentTitle={title}
                                    currentContent={content}
                                    isRestoring={restoreVersionMutation.isPending}
                                    restoreError={restoreError}
                                    onRestore={(versionId) =>
                                        restoreVersionMutation.mutate(versionId)
                                    }
                                    onClose={() => setShowHistory(false)}
                                />
                            ) : null}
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
                        {wsPerms.docCreate ? (
                            <button
                                type="button"
                                onClick={() => createPageMutation.mutate(null)}
                                className="mt-5 h-9 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90"
                            >
                                {t('docs.newDoc')}
                            </button>
                        ) : null}
                    </div>
                )}
            </section>

            {permissionsTarget && wsId ? (
                <DocumentPermissionsModal
                    workspaceId={wsId}
                    target={permissionsTarget}
                    onClose={() => setPermissionsTarget(null)}
                />
            ) : null}
        </>
    );
};

export default DocumentsPage;
