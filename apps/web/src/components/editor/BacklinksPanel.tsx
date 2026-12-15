import type { BacklinkItemDto } from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckSquare, FileText, Link2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';

interface BacklinksPanelProps {
    workspaceId: string;
    entityType: 'doc' | 'issue';
    entityId: string;
}

const BacklinksPanel = ({ workspaceId, entityType, entityId }: BacklinksPanelProps) => {
    const { t } = useI18n();
    const query = useQuery({
        queryKey: ['backlinks', workspaceId, entityType, entityId],
        queryFn: () =>
            apiRequest<BacklinkItemDto[]>(
                `/api/v1/w/${workspaceId}/links/${entityType}/${entityId}`
            ),
        enabled: Boolean(workspaceId && entityId)
    });

    const items = query.data ?? [];

    return (
        <div className="mt-8 border-t border-[var(--border-hairline)] pt-5">
            <div className="flex items-center gap-2 text-[12px] font-medium text-[var(--text-secondary)]">
                <Link2 size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                <span>
                    {t('links.backlinks')} ({items.length})
                </span>
            </div>

            {items.length === 0 ? (
                <p className="mt-2 text-[12px] text-[var(--text-muted)]">{t('links.empty')}</p>
            ) : (
                <div className="mt-2 flex flex-col gap-1">
                    {items.map((item) => {
                        const to =
                            item.sourceType === 'doc'
                                ? `/documents/${item.sourceId}`
                                : `/issues/${item.sourceId}`;
                        const Icon = item.sourceType === 'doc' ? FileText : CheckSquare;
                        return (
                            <Link
                                key={`${item.sourceType}:${item.sourceId}:${item.linkKind}`}
                                to={to}
                                className="flex h-8 items-center justify-between gap-2 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)]"
                            >
                                <span className="flex min-w-0 items-center gap-2">
                                    <Icon
                                        size={14}
                                        strokeWidth={1.5}
                                        className="shrink-0 text-[var(--text-muted)]"
                                    />
                                    {item.key ? (
                                        <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                                            {item.key}
                                        </span>
                                    ) : null}
                                    <span className="truncate">{item.title}</span>
                                </span>
                                <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                                    {item.linkKind}
                                </span>
                            </Link>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default BacklinksPanel;
