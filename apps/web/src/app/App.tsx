import type { Locale, SessionUserDto, WorkspaceSummaryDto } from '@consider/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckSquare, Inbox } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import AppShell from '../components/layout/AppShell.js';
import SectionPlaceholder from '../components/layout/SectionPlaceholder.js';
import InviteAcceptPage from '../features/auth/InviteAcceptPage.js';
import LoginPage from '../features/auth/LoginPage.js';
import ResetPasswordPage from '../features/auth/ResetPasswordPage.js';
import SetupPage from '../features/auth/SetupPage.js';
import SettingsPage from '../features/workspaces/SettingsPage.js';

const DocumentsPage = lazy(() => import('../features/docs/DocumentsPage.js'));
import { useI18n } from '../i18n/index.js';
import { ApiClientError, apiRequest } from '../lib/apiClient.js';
import { useUIStore } from '../lib/useUIStore.js';

interface SetupStatus {
    setupCompleted: boolean;
    instanceName: string;
    defaultLocale: Locale;
}

interface AuthMeResponse {
    user: SessionUserDto;
    workspaces: WorkspaceSummaryDto[];
}

const App = () => {
    const { t, setLocale } = useI18n();
    const { activeWorkspaceId, setActiveWorkspaceId } = useUIStore();
    const queryClient = useQueryClient();
    const navigate = useNavigate();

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

    const handleSignOut = async () => {
        await apiRequest('/api/v1/auth/logout', { method: 'POST' }).catch(() => undefined);
        queryClient.setQueryData(['auth-me'], null);
        navigate('/login', { replace: true });
    };

    if (setupQuery.isLoading) {
        return (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                {t('common.loading')}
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
                                        element={<DocumentsPage workspace={activeWorkspace} />}
                                    />
                                    <Route
                                        path="/documents/:docId"
                                        element={<DocumentsPage workspace={activeWorkspace} />}
                                    />
                                    <Route
                                        path="/issues"
                                        element={
                                            <SectionPlaceholder
                                                icon={CheckSquare}
                                                title={t('pages.issuesTitle')}
                                                description={t('pages.issuesEmpty')}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/inbox"
                                        element={
                                            <SectionPlaceholder
                                                icon={Inbox}
                                                title={t('pages.inboxTitle')}
                                                description={t('pages.inboxEmpty')}
                                            />
                                        }
                                    />
                                    <Route
                                        path="/settings"
                                        element={
                                            <SettingsPage
                                                user={authData.user}
                                                workspace={activeWorkspace}
                                                onProfileUpdated={(nextUser) => {
                                                    queryClient.setQueryData<AuthMeResponse | null>(
                                                        ['auth-me'],
                                                        (prev) =>
                                                            prev ? { ...prev, user: nextUser } : prev
                                                    );
                                                }}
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
    );
};

export default App;
