import type {
    NotificationDto,
    SessionUserDto,
    UpdateInfoDto,
    WorkspaceSummaryDto
} from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import {
    ArrowUpRight,
    CheckSquare,
    FileText,
    Globe,
    Inbox,
    LogOut,
    MessageSquare,
    Moon,
    PanelLeft,
    Search,
    Settings,
    Sun,
    X
} from 'lucide-react';
import { type ReactNode, useCallback, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useShortcuts } from '../../lib/useShortcuts.js';
import { useUIStore } from '../../lib/useUIStore.js';
import ConsiderMark from '../ui/ConsiderMark.js';
import PanelResizeHandle from '../ui/PanelResizeHandle.js';
import CommandPalette from './CommandPalette.js';

interface AppShellProps {
    user: SessionUserDto;
    workspaces: WorkspaceSummaryDto[];
    activeWorkspace: WorkspaceSummaryDto | null;
    updateInfo: UpdateInfoDto | null;
    onSignOut: () => void;
    children: ReactNode;
}

const AppShell = ({
    user,
    workspaces,
    activeWorkspace,
    updateInfo,
    onSignOut,
    children
}: AppShellProps) => {
    const { t, locale, setLocale } = useI18n();
    const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
    const {
        theme,
        toggleTheme,
        sidebarOpen,
        sidebarWidth,
        setSidebarWidth,
        toggleSidebar,
        paletteOpen,
        setPaletteOpen,
        setActiveWorkspaceId,
        unreadByThread
    } = useUIStore();
    const navigate = useNavigate();
    const location = useLocation();

    const handleTogglePalette = useCallback(() => {
        setPaletteOpen(!paletteOpen);
    }, [paletteOpen, setPaletteOpen]);

    useShortcuts({
        onTogglePalette: handleTogglePalette,
        onToggleSidebar: toggleSidebar,
        onNavigate: navigate
    });

    const inboxQuery = useQuery({
        queryKey: ['notifications', activeWorkspace?.id],
        queryFn: () =>
            apiRequest<{ items: NotificationDto[]; unreadCount: number }>(
                `/api/v1/w/${activeWorkspace!.id}/notifications`
            ),
        enabled: Boolean(activeWorkspace?.id),
        refetchInterval: 30_000,
        refetchOnWindowFocus: true
    });

    const unreadCount = inboxQuery.data?.unreadCount ?? 0;
    const totalUnreadMessages = Object.values(unreadByThread).reduce((sum, n) => sum + n, 0);

    // 와이어프레임 순서: 문서 -> 이슈 -> 수신함 -> 메시지 (설정은 하단 고정)
    const primaryNav = [
        { to: '/documents', label: t('nav.documents'), icon: FileText, badge: 0 },
        { to: '/issues', label: t('nav.issues'), icon: CheckSquare, badge: 0 },
        { to: '/inbox', label: t('nav.inbox'), icon: Inbox, badge: unreadCount },
        { to: '/messages', label: t('nav.messages'), icon: MessageSquare, badge: totalUnreadMessages }
    ];

    // 문서·메시지 페이지는 자체 2-패널을 렌더링하므로 셸 래퍼 생략
    const isSplitPanelRoute =
        location.pathname.startsWith('/documents') || location.pathname.startsWith('/messages');

    return (
        <div className="flex h-full w-full overflow-hidden bg-[var(--bg-shell)] p-2 text-[var(--text-primary)]">
            {sidebarOpen ? (
                <>
                    <aside
                        style={{ width: sidebarWidth }}
                        className="flex h-full shrink-0 flex-col rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] p-2.5 select-none"
                    >
                    {/* 로고 & 워크스페이스 */}
                    <div className="flex h-9 items-center justify-between px-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                            <ConsiderMark size={20} className="text-[var(--text-primary)]" />
                            {workspaces.length > 1 ? (
                                <select
                                    aria-label={t('nav.workspace')}
                                    value={activeWorkspace?.id ?? ''}
                                    onChange={(e) => setActiveWorkspaceId(e.target.value)}
                                    className="truncate bg-transparent text-[14px] font-medium text-[var(--text-primary)] focus:outline-none"
                                >
                                    {workspaces.map((ws) => (
                                        <option key={ws.id} value={ws.id}>
                                            {ws.name}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <span className="truncate text-[14px] font-medium tracking-[-0.01em] text-[var(--text-primary)]">
                                    {t('common.appName')}
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            aria-label={t('nav.toggleSidebar')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <PanelLeft size={15} strokeWidth={1.5} />
                        </button>
                    </div>

                    {/* 전체 검색 */}
                    <button
                        type="button"
                        onClick={() => setPaletteOpen(true)}
                        className="mt-2.5 flex h-8 w-full cursor-pointer items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]"
                    >
                        <Search size={14} strokeWidth={1.5} className="shrink-0" />
                        <span className="truncate">{t('common.globalSearch')}</span>
                    </button>

                    {/* 문서 / 이슈 / 수신함 */}
                    <nav className="mt-3 flex flex-1 flex-col gap-1" aria-label="Primary">
                        {primaryNav.map((item) => {
                            const Icon = item.icon;
                            return (
                                <NavLink
                                    key={item.to}
                                    to={item.to}
                                    className={({ isActive }) =>
                                        `group flex h-9 items-center justify-between rounded-[8px] border px-2.5 text-[13px] ${
                                            isActive
                                                ? 'border-[var(--border-hairline)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                                        }`
                                    }
                                >
                                    <span className="flex items-center gap-2.5">
                                        <Icon
                                            size={16}
                                            strokeWidth={1.5}
                                            className="text-[var(--text-muted)]"
                                        />
                                        <span>{item.label}</span>
                                    </span>
                                    {item.badge > 0 ? (
                                        <span className="font-mono-tabular text-[11px] font-medium text-[var(--accent)]">
                                            {item.badge}
                                        </span>
                                    ) : null}
                                </NavLink>
                            );
                        })}
                    </nav>

                    {/* 하단 고정: 설정 & 유틸리티 */}
                    <div className="mt-2 flex flex-col gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                        <NavLink
                            to="/settings"
                            className={({ isActive }) =>
                                `flex h-9 items-center justify-between rounded-[8px] border px-2.5 text-[13px] ${
                                    isActive
                                        ? 'border-[var(--border-hairline)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                        : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                                }`
                            }
                        >
                            <span className="flex items-center gap-2.5">
                                <Settings
                                    size={16}
                                    strokeWidth={1.5}
                                    className="text-[var(--text-muted)]"
                                />
                                <span>{t('nav.settings')}</span>
                            </span>
                            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                {activeWorkspace?.issuePrefix ?? 'CON'}
                            </span>
                        </NavLink>

                        <div className="flex items-center justify-between px-1">
                            <span
                                title={user.email}
                                className="max-w-[78px] truncate text-[12px] text-[var(--text-muted)]"
                            >
                                {user.name}
                            </span>
                            <div className="flex items-center gap-0.5">
                                <button
                                    type="button"
                                    onClick={toggleTheme}
                                    aria-label={
                                        theme === 'dark'
                                            ? t('common.lightMode')
                                            : t('common.darkMode')
                                    }
                                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                >
                                    {theme === 'dark' ? (
                                        <Sun size={14} strokeWidth={1.5} />
                                    ) : (
                                        <Moon size={14} strokeWidth={1.5} />
                                    )}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setLocale(locale === 'en' ? 'ko' : 'en')}
                                    aria-label={t('common.language')}
                                    className="flex h-7 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                >
                                    <Globe size={13} strokeWidth={1.5} />
                                    <span className="font-mono-tabular uppercase">{locale}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={onSignOut}
                                    aria-label={t('common.signOut')}
                                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                                >
                                    <LogOut size={14} strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>
                    </div>
                </aside>
                <PanelResizeHandle
                    width={sidebarWidth}
                    onResize={setSidebarWidth}
                    direction="left"
                    label="Resize navigation panel"
                />
                </>
            ) : (
                <button
                    type="button"
                    onClick={toggleSidebar}
                    aria-label={t('nav.toggleSidebar')}
                    className="fixed top-4 left-4 z-30 flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                    <PanelLeft size={16} strokeWidth={1.5} />
                </button>
            )}

            <div className="flex min-w-0 flex-1 flex-col gap-2">
                {updateInfo && dismissedVersion !== updateInfo.latestVersion ? (
                    <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-[12px] text-[var(--text-secondary)]">
                        <span className="truncate">
                            {t('common.updateAvailable')}{' '}
                            <span className="font-mono-tabular font-medium text-[var(--text-primary)]">
                                v{updateInfo.currentVersion} → v{updateInfo.latestVersion}
                            </span>
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                            <a
                                href={updateInfo.releaseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
                            >
                                {t('common.viewRelease')}
                                <ArrowUpRight size={13} strokeWidth={1.5} />
                            </a>
                            <button
                                type="button"
                                onClick={() => setDismissedVersion(updateInfo.latestVersion)}
                                aria-label={t('common.dismiss')}
                                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <X size={13} strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>
                ) : null}

                {user.mustChangePassword ? (
                    <div className="flex items-center justify-between rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-[13px] text-[var(--text-secondary)]">
                        <span>{t('auth.mustChangeBanner')}</span>
                        <Link
                            to="/settings"
                            className="font-medium text-[var(--accent)] hover:underline"
                        >
                            {t('auth.changePassword')}
                        </Link>
                    </div>
                ) : null}

                {isSplitPanelRoute ? (
                    <main className="flex min-h-0 flex-1 overflow-hidden">{children}</main>
                ) : (
                    <main className="min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                        {children}
                    </main>
                )}
            </div>

            <CommandPalette
                open={paletteOpen}
                workspaceId={activeWorkspace?.id ?? null}
                onClose={() => setPaletteOpen(false)}
            />
        </div>
    );
};

export default AppShell;
