import type {
    Locale,
    SessionUserDto,
    UpdateInfoDto,
    WorkspaceSummaryDto
} from '@consider/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
    Component,
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useRef,
    type ReactNode
} from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import AppShell from '../components/layout/AppShell.js';
import InviteAcceptPage from '../features/auth/InviteAcceptPage.js';
import LoginPage from '../features/auth/LoginPage.js';
import ResetPasswordPage from '../features/auth/ResetPasswordPage.js';
import SetupPage from '../features/auth/SetupPage.js';
import SettingsPage from '../features/workspaces/SettingsPage.js';
import { useI18n } from '../i18n/index.js';
import { ApiClientError, apiRequest, setUnauthorizedHandler } from '../lib/apiClient.js';
import { useUIStore } from '../lib/useUIStore.js';
import {
    connectWorkspaceEvents,
    disconnectWorkspaceEvents,
    subscribeWorkspaceEvents
} from '../lib/workspaceEvents.js';

const DocumentsPage = lazy(() => import('../features/docs/DocumentsPage.js'));
const IssuesPage = lazy(() => import('../features/issues/IssuesPage.js'));
const IssueDetailPage = lazy(() => import('../features/issues/IssueDetailPage.js'));
const InboxPage = lazy(() => import('../features/inbox/InboxPage.js'));
const MessagesPage = lazy(() => import('../features/messages/MessagesPage.js'));

class AppErrorBoundary extends Component<
    { fallbackText: string; retryLabel: string; children: ReactNode },
    { hasError: boolean }
> {
    state = { hasError: false };

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-[13px] text-[var(--text-secondary)]">
                        {this.props.fallbackText}
                    </p>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="h-8 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-fg)]"
                    >
                        {this.props.retryLabel}
                    </button>
                </div>
            );
        }
        return this.props.children;
    }
}

interface SetupStatus {
    setupCompleted: boolean;
    instanceName: string;
    defaultLocale: Locale;
    maxUploadMb?: number;
}

interface AuthMeResponse {
    user: SessionUserDto;
    workspaces: WorkspaceSummaryDto[];
    updateInfo?: UpdateInfoDto | null;
}

const App = () => {
    const { t, setLocale } = useI18n();
    const { activeWorkspaceId, setActiveWorkspaceId, incrementUnreadThread } = useUIStore();
    const queryClient = useQueryClient();
    const navigate = useNavigate();
    const location = useLocation();

    const setupQuery = useQuery({
        queryKey: ['setup-status'],
        queryFn: () => apiRequest<SetupStatus>('/api/v1/setup/status'),
        retry: false
    });

    const authQuery = useQuery({
        queryKey: ['auth-me'],
        queryFn: async () => {
            try {
                return await apiRequest<AuthMeResponse>('/api/v1/auth/me');
            } catch (err) {
                if (err instanceof ApiClientError && err.status === 401) {
                    return null;
                }
                throw err;
            }
        },
        enabled: setupQuery.data?.setupCompleted === true,
        retry: false
    });

    const authData = authQuery.data ?? null;
    const activeWorkspace =
        authData?.workspaces.find((ws) => ws.id === activeWorkspaceId) ??
        authData?.workspaces[0] ??
        null;

    useEffect(() => {
        if (authData?.user.locale) {
            setLocale(authData.user.locale);
        }
    }, [authData?.user.locale, setLocale]);

    useEffect(() => {
        if (activeWorkspace && activeWorkspace.id !== activeWorkspaceId) {
            setActiveWorkspaceId(activeWorkspace.id);
        }
    }, [activeWorkspace, activeWorkspaceId, setActiveWorkspaceId]);

    const forceSignOutLocal = useCallback(() => {
        disconnectWorkspaceEvents();
        queryClient.setQueryData(['auth-me'], null);
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'setup-status' });
        navigate('/login', { replace: true });
    }, [navigate, queryClient]);

    const handleFactoryResetLocal = useCallback(() => {
        disconnectWorkspaceEvents();
        setActiveWorkspaceId(null);
        queryClient.clear();
        queryClient.setQueryData<SetupStatus>(['setup-status'], {
            setupCompleted: false,
            instanceName: 'Consider',
            defaultLocale: 'en'
        });
        navigate('/setup', { replace: true });
    }, [navigate, queryClient, setActiveWorkspaceId]);

    const handleWorkspaceResetLocal = useCallback(() => {
        if (!activeWorkspace) return;
        const wsId = activeWorkspace.id;
        queryClient.removeQueries({
            predicate: (q) =>
                Array.isArray(q.queryKey) &&
                q.queryKey.includes(wsId) &&
                q.queryKey[0] !== 'workspace-members'
        });
        void queryClient.invalidateQueries({ queryKey: ['docs-tree', wsId] });
        void queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
        void queryClient.invalidateQueries({ queryKey: ['notifications', wsId] });
    }, [activeWorkspace, queryClient]);

    // API가 401을 반환하면(멤버 삭제·세션 만료 등) 즉시 로그인 페이지로 이동
    useEffect(() => {
        setUnauthorizedHandler(forceSignOutLocal);
        return () => setUnauthorizedHandler(null);
    }, [forceSignOutLocal]);

    // 소속 워크스페이스가 0개인 세션은 앱 내부에 머물지 않도록 즉시 로그아웃
    useEffect(() => {
        if (authData && authData.workspaces.length === 0) {
            forceSignOutLocal();
        }
    }, [authData, forceSignOutLocal]);

    const pathnameRef = useRef(location.pathname);
    pathnameRef.current = location.pathname;
    const workspacesCountRef = useRef(authData?.workspaces.length ?? 0);
    workspacesCountRef.current = authData?.workspaces.length ?? 0;

    const currentUserId = authData?.user.id ?? null;
    const currentWorkspaceId = activeWorkspace?.id ?? null;

    // 활성 워크스페이스 단일 SSE 연결 (라우트 이동 시 끊지 않고 유지하며 실시간 캐시·알림·추방 처리)
    useEffect(() => {
        if (!currentUserId || !currentWorkspaceId) {
            disconnectWorkspaceEvents();
            return;
        }
        const disconnect = connectWorkspaceEvents(currentWorkspaceId);
        const unsubscribe = subscribeWorkspaceEvents((event) => {
            if (event.type === 'instance.reset') {
                handleFactoryResetLocal();
            } else if (event.type === 'member.removed' && event.userId === currentUserId) {
                void queryClient.invalidateQueries({ queryKey: ['auth-me'] });
                if (workspacesCountRef.current <= 1) {
                    forceSignOutLocal();
                }
            } else if (
                event.type === 'notification.created' &&
                event.userId === currentUserId
            ) {
                void queryClient.invalidateQueries({
                    queryKey: ['notifications', currentWorkspaceId]
                });
            } else if (event.type === 'workspace.invalidate') {
                if (event.scope === 'docs') {
                    void queryClient.invalidateQueries({
                        queryKey: ['docs-tree', currentWorkspaceId]
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['docs-trash', currentWorkspaceId]
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['backlinks', currentWorkspaceId]
                    });
                    // 카테고리 권한 변경 시 하위 문서도 함께 갱신되도록 활성 doc-detail 전체 무효화
                    void queryClient.invalidateQueries({
                        queryKey: ['doc-detail', currentWorkspaceId]
                    });
                } else if (event.scope === 'issues') {
                    void queryClient.invalidateQueries({
                        queryKey: ['issues', currentWorkspaceId]
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['cycles', currentWorkspaceId]
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['labels', currentWorkspaceId]
                    });
                    if (event.entityId) {
                        void queryClient.invalidateQueries({
                            queryKey: ['issue-detail', currentWorkspaceId, event.entityId]
                        });
                    }
                } else if (event.scope === 'members') {
                    void queryClient.invalidateQueries({
                        queryKey: ['auth-me']
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['workspace-members', currentWorkspaceId]
                    });
                    void queryClient.invalidateQueries({
                        queryKey: ['workspace-invites', currentWorkspaceId]
                    });
                }
            } else if (event.type === 'message.created') {
                const msg = event.message;
                if (msg.senderId !== currentUserId) {
                    const threadKey = msg.recipientId === null ? 'team' : msg.senderId;
                    const viewingSameThread =
                        pathnameRef.current.startsWith('/messages') &&
                        useUIStore.getState().activeMessageThread === threadKey;
                    if (!viewingSameThread) {
                        incrementUnreadThread(threadKey);
                        void queryClient.invalidateQueries({
                            queryKey: ['messages', currentWorkspaceId, threadKey]
                        });
                    }
                }
            }
        });
        return () => {
            unsubscribe();
            disconnect();
        };
    }, [
        currentUserId,
        currentWorkspaceId,
        forceSignOutLocal,
        handleFactoryResetLocal,
        incrementUnreadThread,
        queryClient
    ]);

    const handleSignOut = async () => {
        await apiRequest('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
        forceSignOutLocal();
    };

    if (setupQuery.isLoading) {
        return (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                {t('common.loading')}
            </div>
        );
    }

    if (setupQuery.isError) {
        return (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <p className="text-[13px] text-[var(--text-secondary)]">
                    {t('common.serverUnreachable')}
                </p>
                <button
                    type="button"
                    onClick={() => void setupQuery.refetch()}
                    className="h-8 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-fg)]"
                >
                    {t('common.retry')}
                </button>
            </div>
        );
    }

    if (setupQuery.data && !setupQuery.data.setupCompleted) {
        return (
            <Routes>
                <Route
                    path="/setup"
                    element={
                        <SetupPage
                            onCompleted={({ user, workspace }) => {
                                queryClient.setQueryData(['setup-status'], {
                                    setupCompleted: true,
                                    instanceName: workspace.name,
                                    defaultLocale: user.locale
                                });
                                queryClient.setQueryData(['auth-me'], {
                                    user,
                                    workspaces: [workspace]
                                });
                                navigate('/documents', { replace: true });
                            }}
                        />
                    }
                />
                <Route path="*" element={<Navigate to="/setup" replace />} />
            </Routes>
        );
    }

    if (authQuery.isLoading) {
        return (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                {t('common.loading')}
            </div>
        );
    }

    return (
        <AppErrorBoundary
            fallbackText={t('common.unexpectedError')}
            retryLabel={t('common.retry')}
        >
        <Routes>
            <Route
                path="/invite/:token"
                element={
                    <InviteAcceptPage
                        onAuthenticated={(data) => queryClient.setQueryData(['auth-me'], data)}
                    />
                }
            />
            <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
            <Route
                path="/login"
                element={
                    authData ? (
                        <Navigate to="/documents" replace />
                    ) : (
                        <LoginPage
                            instanceName={setupQuery.data?.instanceName ?? 'Consider'}
                            onAuthenticated={(data) => {
                                queryClient.setQueryData(['auth-me'], data);
                                navigate('/documents', { replace: true });
                            }}
                        />
                    )
                }
            />
            <Route path="/setup" element={<Navigate to="/" replace />} />
            <Route
                path="/*"
                element={
                    authData ? (
                        <AppShell
                            user={authData.user}
                            workspaces={authData.workspaces}
                            activeWorkspace={activeWorkspace}
                            updateInfo={authData.updateInfo ?? null}
                            onSignOut={handleSignOut}
                        >
                            <Suspense
                                fallback={
                                    <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                                        {t('common.loading')}
                                    </div>
                                }
                            >
                                <Routes>
                                    <Route
                                        path="/documents"
                                        element={
                                            <DocumentsPage
                                                workspace={activeWorkspace}
                                                currentUserId={authData.user.id}
                                                maxUploadMb={setupQuery.data?.maxUploadMb ?? 10}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/documents/:docId"
                                        element={
                                            <DocumentsPage
                                                workspace={activeWorkspace}
                                                currentUserId={authData.user.id}
                                                maxUploadMb={setupQuery.data?.maxUploadMb ?? 10}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/issues"
                                        element={<IssuesPage workspace={activeWorkspace} />}
                                    />
                                    <Route
                                        path="/issues/:issueId"
                                        element={
                                            <IssueDetailPage
                                                workspace={activeWorkspace}
                                                maxUploadMb={setupQuery.data?.maxUploadMb ?? 10}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/inbox"
                                        element={<InboxPage workspace={activeWorkspace} />}
                                    />
                                    <Route
                                        path="/messages"
                                        element={
                                            <MessagesPage
                                                workspace={activeWorkspace}
                                                currentUser={authData.user}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/settings"
                                        element={
                                            <SettingsPage
                                                user={authData.user}
                                                workspace={activeWorkspace}
                                                maxUploadMb={setupQuery.data?.maxUploadMb ?? 10}
                                                onMaxUploadMbChanged={(nextMb) => {
                                                    queryClient.setQueryData<SetupStatus>(
                                                        ['setup-status'],
                                                        (prev) =>
                                                            prev
                                                                ? { ...prev, maxUploadMb: nextMb }
                                                                : prev
                                                    );
                                                }}
                                                onProfileUpdated={(nextUser) => {
                                                    queryClient.setQueryData<AuthMeResponse | null>(
                                                        ['auth-me'],
                                                        (prev) =>
                                                            prev ? { ...prev, user: nextUser } : prev
                                                    );
                                                }}
                                                onWorkspaceReset={handleWorkspaceResetLocal}
                                                onFactoryReset={handleFactoryResetLocal}
                                            />
                                        }
                                    />
                                    <Route path="*" element={<Navigate to="/documents" replace />} />
                                </Routes>
                            </Suspense>
                        </AppShell>
                    ) : (
                        <Navigate to="/login" replace />
                    )
                }
            />
        </Routes>
        </AppErrorBoundary>
    );
};

export default App;
