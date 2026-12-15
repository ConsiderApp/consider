import type { SearchHitDto } from '@consider/shared';
import {
    CheckSquare,
    FileText,
    Globe,
    Inbox,
    Moon,
    Search,
    Settings,
    Sun
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';

interface CommandPaletteProps {
    open: boolean;
    workspaceId: string | null;
    onClose: () => void;
}

const CommandPalette = ({ open, workspaceId, onClose }: CommandPaletteProps) => {
    const { t, locale, setLocale } = useI18n();
    const { theme, toggleTheme } = useUIStore();
    const navigate = useNavigate();
    const [query, setQuery] = useState('');
    const [searchHits, setSearchHits] = useState<SearchHitDto[]>([]);
    const [activeIdx, setActiveIdx] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const openerRef = useRef<HTMLElement | null>(null);

    const staticCommands = useMemo(
        () => [
            {
                id: 'docs',
                label: t('palette.goToDocuments'),
                meta: '',
                shortcut: 'G D',
                icon: FileText,
                run: () => navigate('/documents')
            },
            {
                id: 'issues',
                label: t('palette.goToIssues'),
                meta: '',
                shortcut: 'G I',
                icon: CheckSquare,
                run: () => navigate('/issues')
            },
            {
                id: 'inbox',
                label: t('palette.goToInbox'),
                meta: '',
                shortcut: 'G N',
                icon: Inbox,
                run: () => navigate('/inbox')
            },
            {
                id: 'settings',
                label: t('palette.goToSettings'),
                meta: '',
                shortcut: 'G S',
                icon: Settings,
                run: () => navigate('/settings')
            },
            {
                id: 'theme',
                label: t('palette.toggleTheme'),
                meta: '',
                shortcut: '',
                icon: theme === 'dark' ? Sun : Moon,
                run: () => toggleTheme()
            },
            {
                id: 'lang',
                label: t('palette.switchLanguage'),
                meta: '',
                shortcut: locale.toUpperCase(),
                icon: Globe,
                run: () => setLocale(locale === 'en' ? 'ko' : 'en')
            }
        ],
        [locale, navigate, setLocale, t, theme, toggleTheme]
    );

    useEffect(() => {
        if (!open || !workspaceId) {
            return;
        }
        const timer = window.setTimeout(() => {
            const params = new URLSearchParams({ q: query.trim() });
            apiRequest<SearchHitDto[]>(`/api/v1/w/${workspaceId}/search?${params.toString()}`)
                .then((hits) => setSearchHits(hits))
                .catch(() => setSearchHits([]));
        }, 120);
        return () => window.clearTimeout(timer);
    }, [open, query, workspaceId]);

    const items = useMemo(() => {
        const q = query.trim().toLowerCase();
        const hitItems = searchHits.slice(0, 8).map((hit) => ({
            id: `${hit.entityType}:${hit.id}`,
            label: hit.title,
            meta: hit.key ?? '',
            shortcut: '',
            icon: hit.entityType === 'issue' ? CheckSquare : FileText,
            run: () =>
                navigate(
                    hit.entityType === 'issue' ? `/issues/${hit.id}` : `/documents/${hit.id}`
                )
        }));
        const filteredStatic = q
            ? staticCommands.filter((cmd) => cmd.label.toLowerCase().includes(q))
            : staticCommands;
        return [...hitItems, ...filteredStatic];
    }, [navigate, query, searchHits, staticCommands]);

    useEffect(() => {
        if (open) {
            openerRef.current = document.activeElement as HTMLElement | null;
            setQuery('');
            setActiveIdx(0);
            requestAnimationFrame(() => inputRef.current?.focus());
        } else if (openerRef.current) {
            openerRef.current.focus();
            openerRef.current = null;
        }
    }, [open]);

    useEffect(() => {
        setActiveIdx(0);
    }, [query]);

    if (!open) {
        return null;
    }

    const execute = (index: number) => {
        const item = items[index];
        if (!item) {
            return;
        }
        item.run();
        onClose();
    };

    return (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-24"
            role="dialog"
            aria-modal="true"
            aria-label={t('nav.commandPalette')}
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    onClose();
                }
            }}
        >
            <div
                className="w-full max-w-[560px] overflow-hidden rounded-[14px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        onClose();
                    } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0));
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setActiveIdx((i) =>
                            items.length ? (i - 1 + items.length) % items.length : 0
                        );
                    } else if (e.key === 'Enter') {
                        e.preventDefault();
                        execute(activeIdx);
                    }
                }}
            >
                <div className="flex items-center gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
                    <Search size={16} strokeWidth={1.5} className="shrink-0 text-[var(--text-muted)]" />
                    <input
                        ref={inputRef}
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t('palette.placeholder')}
                        className="w-full bg-transparent text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                    />
                    <span className="keycap">ESC</span>
                </div>

                <div className="max-h-[340px] overflow-y-auto p-2">
                    {items.length === 0 ? (
                        <div className="px-3 py-6 text-center text-[13px] text-[var(--text-muted)]">
                            {t('palette.noResults')}
                        </div>
                    ) : (
                        items.map((cmd, idx) => {
                            const Icon = cmd.icon;
                            const isActive = idx === activeIdx;
                            return (
                                <button
                                    key={cmd.id}
                                    type="button"
                                    onMouseEnter={() => setActiveIdx(idx)}
                                    onClick={() => execute(idx)}
                                    className={`flex h-9 w-full cursor-pointer items-center justify-between gap-3 rounded-[8px] px-3 text-left text-[13px] ${
                                        isActive
                                            ? 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                            : 'text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]'
                                    }`}
                                >
                                    <span className="flex min-w-0 items-center gap-2.5">
                                        <Icon
                                            size={16}
                                            strokeWidth={1.5}
                                            className="shrink-0 text-[var(--text-muted)]"
                                        />
                                        {cmd.meta ? (
                                            <span className="font-mono-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
                                                {cmd.meta}
                                            </span>
                                        ) : null}
                                        <span className="truncate">{cmd.label}</span>
                                    </span>
                                    {cmd.shortcut ? (
                                        <span className="keycap shrink-0">{cmd.shortcut}</span>
                                    ) : null}
                                </button>
                            );
                        })
                    )}
                </div>
            </div>
        </div>
    );
};

export default CommandPalette;
