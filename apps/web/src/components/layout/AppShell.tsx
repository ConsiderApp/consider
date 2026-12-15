import type { NotificationDto, SessionUserDto, WorkspaceSummaryDto } from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import {
    CheckSquare,
    FileText,
    Globe,
    Inbox,
    LogOut,
    Moon,
    PanelLeft,
    Search,
    Settings,
    Sun
} from 'lucide-react';
import { type ReactNode, useCallback } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useShortcuts } from '../../lib/useShortcuts.js';
import { useUIStore } from '../../lib/useUIStore.js';
import ConsiderMark from '../ui/ConsiderMark.js';
import CommandPalette from './CommandPalette.js';

interface AppShellProps {
    user: SessionUserDto;
    workspaces: WorkspaceSummaryDto[];
    activeWorkspace: WorkspaceSummaryDto | null;
    onSignOut: () => void;
    children: ReactNode;
}

const AppShell = ({
    user,
    workspaces,
    activeWorkspace,
    onSignOut,
    children
}: AppShellProps) => {
    const { t, locale, setLocale } = useI18n();
    const {
        theme,
        toggleTheme,
        sidebarOpen,
        sidebarWidth,
        setSidebarWidth,
        toggleSidebar,
        paletteOpen,
        setPaletteOpen,
        setActiveWorkspaceId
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

    const navItems = [
        { to: '/inbox', label: t('nav.inbox'), icon: Inbox, shortcut: 'G N', badge: unreadCount },
        { to: '/issues', label: t('nav.issues'), icon: CheckSquare, shortcut: 'G I', badge: 0 },
        { to: '/documents', label: t('nav.documents'), icon: FileText, shortcut: 'G D', badge: 0 },
        { to: '/settings', label: t('nav.settings'), icon: Settings, shortcut: 'G S', badge: 0 }
    ];

    const currentSection =
        navItems.find((item) => location.pathname.startsWith(item.to))?.label ??
        t('common.appName');

    const startResize = (e: React.MouseEvent) => {
        e.preventDefault();
        const startX = e.clientX;
        const startW = sidebarWidth;
        const onMove = (ev: MouseEvent) => setSidebarWidth(startW + (ev.clientX - startX));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    return (
        <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
            {sidebarOpen ? (
                <aside
                    style={{ width: sidebarWidth }}
                    className="relative flex h-full shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-sidebar)] select-none"
                >
                    <div className="flex h-12 items-center justify-between border-b border-[var(--border-hairline)] px-4">
                        <div className="flex min-w-0 items-center gap-2">
                            <ConsiderMark size={18} className="text-[var(--text-primary)]" />
                            <span className="font-mono-tabular inline-flex h-5 items-center rounded-[4px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                {activeWorkspace?.issuePrefix ?? 'CON'}
                            </span>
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
                                <span className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                                    {activeWorkspace?.name ?? t('common.appName')}
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            aria-label={t('nav.toggleSidebar')}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <PanelLeft size={16} strokeWidth={1.5} />
                        </button>
                    </div>

                    <div className="px-3 pt-3">
                        <button
                            type="button"
                            onClick={() => setPaletteOpen(true)}
                            className="flex h-8 w-full cursor-pointer items-center justify-between rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-secondary)]"
                        >
                            <span className="flex items-center gap-2">
                                <Search size={16} strokeWidth={1.5} />
                                {t('common.search')}
                            </span>
                            <span className="keycap">⌘K</span>
                        </button>
                    </div>

                    <nav className="mt-4 flex flex-1 flex-col gap-0.5 px-3" aria-label="Main">
                        {navItems.map((item) => {
                            const Icon = item.icon;
                            return (
                                <NavLink
                                    key={item.to}
                                    to={item.to}
                                    className={({ isActive }) =>
                                        `group flex h-8 items-center justify-between rounded-[8px] px-2.5 text-[13px] ${
                                            isActive
                                                ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]'
                                        }`
                                    }
                                >
                                    <span className="flex items-center gap-2.5">
                                        <Icon
                                            size={16}
                                            strokeWidth={1.5}
                                            className="text-[var(--text-muted)]"
                                        />
                                        {item.label}
                                    </span>
                                    <span className="flex items-center gap-1.5">
                                        {item.badge > 0 ? (
                                            <span className="font-mono-tabular text-[11px] font-medium text-[var(--accent)]">
                                                {item.badge}
                                            </span>
                                        ) : null}
                                        <span className="keycap opacity-0 group-hover:opacity-100">
                                            {item.shortcut}
                                        </span>
                                    </span>
                                </NavLink>
                            );
                        })}
                    </nav>

                    <div className="border-t border-[var(--border-hairline)] p-3">
                        <div className="mb-2 flex items-center justify-between px-1">
                            <div className="min-w-0">
                                <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                    {user.name}
                                </div>
                                <div className="truncate text-[12px] text-[var(--text-muted)]">
                                    {user.email}
                                </div>
                            </div>
                        </div>
                        <div className="flex items-center gap-1">
                            <button
                                type="button"
                                onClick={toggleTheme}
                                aria-label={
                                    theme === 'dark' ? t('common.lightMode') : t('common.darkMode')
                                }
                                className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                {theme === 'dark' ? (
                                    <Sun size={16} strokeWidth={1.5} />
                                ) : (
                                    <Moon size={16} strokeWidth={1.5} />
                                )}
                            </button>
                            <button
                                type="button"
                                onClick={() => setLocale(locale === 'en' ? 'ko' : 'en')}
                                aria-label={t('common.language')}
                                className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <Globe size={16} strokeWidth={1.5} />
                                <span className="font-mono-tabular uppercase">{locale}</span>
                            </button>
                            <button
                                type="button"
                                onClick={onSignOut}
                                aria-label={t('common.signOut')}
                                className="flex h-8 flex-1 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                            >
                                <LogOut size={16} strokeWidth={1.5} />
                            </button>
                        </div>
                    </div>

                    <div
                        onMouseDown={startResize}
                        role="separator"
                        aria-orientation="vertical"
                        className="absolute top-0 right-0 h-full w-1 cursor-col-resize hover:bg-[var(--accent)]"
                    />
                </aside>
            ) : null}

            <div className="flex min-w-0 flex-1 flex-col">
                <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-4">
                    <div className="flex items-center gap-2">
                        {!sidebarOpen ? (
                            <button
                                type="button"
                                onClick={toggleSidebar}
                                aria-label={t('nav.toggleSidebar')}
                                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                            >
                                <PanelLeft size={16} strokeWidth={1.5} />
                            </button>
                        ) : null}
                        <span className="text-[14px] font-medium text-[var(--text-primary)]">
                            {currentSection}
                        </span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setPaletteOpen(true)}
                        className="flex h-7 cursor-pointer items-center gap-2 rounded-[6px] px-2 text-[12px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                    >
                        <span>{t('common.search')}</span>
                        <span className="keycap">⌘K</span>
                    </button>
                </header>

                {user.mustChangePassword ? (
                    <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2.5 text-[13px] text-[var(--text-secondary)]">
                        <span>{t('auth.mustChangeBanner')}</span>
                        <Link
                            to="/settings"
                            className="font-medium text-[var(--accent)] hover:underline"
                        >
                            {t('auth.changePassword')}
                        </Link>
                    </div>
                ) : null}

                <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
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
