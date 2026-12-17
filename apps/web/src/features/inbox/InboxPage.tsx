import type { NotificationDto, WorkspaceSummaryDto } from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, Inbox, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';

interface InboxPageProps {
    workspace: WorkspaceSummaryDto | null;
}

const InboxPage = ({ workspace }: InboxPageProps) => {
    const { t, formatDate } = useI18n();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const wsId = workspace?.id ?? '';

    const query = useQuery({
        queryKey: ['notifications', wsId],
        queryFn: () =>
            apiRequest<{ items: NotificationDto[]; unreadCount: number }>(
                `/api/v1/w/${wsId}/notifications`
            ),
        enabled: Boolean(wsId),
        refetchInterval: 30_000,
        refetchOnWindowFocus: true
    });

    const markReadMutation = useMutation({
        mutationFn: (id: string) =>
            apiRequest(`/api/v1/w/${wsId}/notifications/${id}/read`, { method: 'PATCH' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['notifications', wsId] });
        }
    });

    const markAllMutation = useMutation({
        mutationFn: () =>
            apiRequest(`/api/v1/w/${wsId}/notifications/read-all`, { method: 'POST' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['notifications', wsId] });
        }
    });

    const deleteMutation = useMutation({
        mutationFn: (id: string) =>
            apiRequest(`/api/v1/w/${wsId}/notifications/${id}`, { method: 'DELETE' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['notifications', wsId] });
        }
    });

    const clearAllMutation = useMutation({
        mutationFn: () => apiRequest(`/api/v1/w/${wsId}/notifications`, { method: 'DELETE' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['notifications', wsId] });
        }
    });

    const items = query.data?.items ?? [];

    return (
        <div className="mx-auto max-w-[760px] px-6 py-8">
            <div className="flex items-center justify-between">
                <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                    {t('pages.inboxTitle')}
                </h1>
                <div className="flex items-center gap-2">
                    {items.some((i) => !i.readAt) ? (
                        <button
                            type="button"
                            onClick={() => markAllMutation.mutate()}
                            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        >
                            <CheckCheck size={14} strokeWidth={1.5} />
                            {t('inbox.markAllRead')}
                        </button>
                    ) : null}
                    {items.length > 0 ? (
                        <button
                            type="button"
                            onClick={() => clearAllMutation.mutate()}
                            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                        >
                            <Trash2 size={14} strokeWidth={1.5} />
                            {t('inbox.clearAll')}
                        </button>
                    ) : null}
                </div>
            </div>

            {items.length === 0 ? (
                <div className="mt-12 flex flex-col items-center text-center">
                    <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                        <Inbox size={18} strokeWidth={1.5} />
                    </div>
                    <p className="mt-3 text-[13px] text-[var(--text-muted)]">
                        {t('pages.inboxEmpty')}
                    </p>
                </div>
            ) : (
                <div className="mt-5 divide-y divide-[var(--border-hairline)] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                    {items.map((item) => (
                        <div
                            key={item.id}
                            className="group flex w-full items-center justify-between gap-2 px-4 py-3 hover:bg-[var(--bg-raised)]"
                        >
                            <button
                                type="button"
                                onClick={() => {
                                    if (!item.readAt) {
                                        markReadMutation.mutate(item.id);
                                    }
                                    navigate(
                                        item.entityType === 'issue'
                                            ? `/issues/${item.entityId}`
                                            : `/documents/${item.entityId}`
                                    );
                                }}
                                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                            >
                                <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${
                                        item.readAt ? 'bg-transparent' : 'bg-[var(--accent)]'
                                    }`}
                                />
                                <div className="min-w-0">
                                    <div className="truncate text-[13px] text-[var(--text-primary)]">
                                        <span className="font-medium">
                                            {item.actorName ?? 'Member'}
                                        </span>{' '}
                                        <span className="text-[var(--text-secondary)]">
                                            {t(`inbox.${item.kind}`)}
                                        </span>{' '}
                                        {item.entityKey ? (
                                            <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                                                {item.entityKey}
                                            </span>
                                        ) : null}{' '}
                                        <span className="font-medium">{item.entityTitle}</span>
                                    </div>
                                </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-2">
                                <span className="text-[12px] text-[var(--text-muted)]">
                                    {formatDate(item.createdAt)}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => deleteMutation.mutate(item.id)}
                                    title={t('inbox.delete')}
                                    aria-label={t('inbox.delete')}
                                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] opacity-0 hover:bg-[var(--bg-surface)] hover:text-[var(--negative)] group-focus-within:opacity-100 group-hover:opacity-100"
                                >
                                    <Trash2 size={14} strokeWidth={1.5} />
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default InboxPage;
