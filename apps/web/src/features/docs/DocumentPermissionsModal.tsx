import type {
    DocumentAccessLevel,
    DocumentDefaultAccess,
    DocumentPermissionsDto,
    DocumentTreeItemDto,
    WorkspaceMemberDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Shield, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';

interface DocumentPermissionsModalProps {
    workspaceId: string;
    target: DocumentTreeItemDto;
    onClose: () => void;
}

const DocumentPermissionsModal = ({
    workspaceId,
    target,
    onClose
}: DocumentPermissionsModalProps) => {
    const { t } = useI18n();
    const queryClient = useQueryClient();
    const isCategory = target.parentId === null;

    const [defaultAccess, setDefaultAccess] = useState<DocumentDefaultAccess>('inherit');
    const [overrides, setOverrides] = useState<Record<string, DocumentAccessLevel>>({});
    const [errorCode, setErrorCode] = useState<string | null>(null);

    const permissionsQuery = useQuery({
        queryKey: ['doc-permissions', workspaceId, target.id],
        queryFn: () =>
            apiRequest<DocumentPermissionsDto>(
                `/api/v1/w/${workspaceId}/docs/${target.id}/permissions`
            )
    });

    const membersQuery = useQuery({
        queryKey: ['workspace-members', workspaceId],
        queryFn: () =>
            apiRequest<WorkspaceMemberDto[]>(`/api/v1/workspaces/${workspaceId}/members`)
    });

    useEffect(() => {
        if (!permissionsQuery.data) return;
        setDefaultAccess(permissionsQuery.data.defaultAccess);
        const map: Record<string, DocumentAccessLevel> = {};
        for (const item of permissionsQuery.data.overrides) {
            map[item.userId] = item.access;
        }
        setOverrides(map);
    }, [permissionsQuery.data]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    const saveMutation = useMutation({
        mutationFn: () => {
            const overrideList = Object.entries(overrides).map(([userId, access]) => ({
                userId,
                access
            }));
            return apiRequest<DocumentPermissionsDto>(
                `/api/v1/w/${workspaceId}/docs/${target.id}/permissions`,
                {
                    method: 'PUT',
                    body: JSON.stringify({
                        defaultAccess,
                        overrides: overrideList
                    })
                }
            );
        },
        onMutate: () => {
            setErrorCode(null);
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['docs-tree', workspaceId] });
            void queryClient.invalidateQueries({
                queryKey: ['doc-detail', workspaceId, target.id]
            });
            void queryClient.invalidateQueries({
                queryKey: ['doc-permissions', workspaceId, target.id]
            });
            onClose();
        },
        onError: (err) => {
            setErrorCode(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        }
    });

    const handleMemberAccessChange = (userId: string, value: string) => {
        setOverrides((prev) => {
            const next = { ...prev };
            if (value === 'default') {
                delete next[userId];
            } else {
                next[userId] = value as DocumentAccessLevel;
            }
            return next;
        });
    };

    const members = membersQuery.data ?? [];
    const titleLabel =
        target.title.trim() || (isCategory ? t('docs.categoryUntitled') : t('docs.untitled'));

    const selectClass =
        'h-8 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div
            onMouseDown={onClose}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4"
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('docs.permissionsTitle')}
                onMouseDown={(e) => e.stopPropagation()}
                className="flex max-h-[82vh] w-full max-w-[520px] flex-col overflow-hidden rounded-[14px] border border-[var(--border-strong)] bg-[var(--bg-surface)]"
            >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-3.5">
                    <div className="flex min-w-0 items-center gap-2">
                        <Lock size={15} strokeWidth={1.6} className="shrink-0 text-[var(--accent)]" />
                        <div className="min-w-0">
                            <h2 className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                                {t('docs.permissionsTitle')}
                            </h2>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">
                                {isCategory
                                    ? `${t('docs.permissionsCategoryBadge')} · ${titleLabel}`
                                    : titleLabel}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label={t('common.cancel')}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                    >
                        <X size={15} strokeWidth={1.6} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4">
                    {permissionsQuery.isLoading || membersQuery.isLoading ? (
                        <p className="py-6 text-center text-[12px] text-[var(--text-muted)]">
                            {t('common.loading')}
                        </p>
                    ) : permissionsQuery.isError ? (
                        <p className="py-4 text-[12px] text-[var(--negative)]">
                            {t(
                                `errors.${
                                    permissionsQuery.error instanceof ApiClientError
                                        ? permissionsQuery.error.code
                                        : 'ERR_INTERNAL'
                                }`
                            )}
                        </p>
                    ) : (
                        <div className="flex flex-col gap-5">
                            <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-raised)]/60 p-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="text-[13px] font-medium text-[var(--text-primary)]">
                                            {t('docs.permissionsDefaultLabel')}
                                        </div>
                                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                            {isCategory
                                                ? t('docs.permissionsDefaultCategoryDesc')
                                                : t('docs.permissionsDefaultPageDesc')}
                                        </p>
                                    </div>
                                    <select
                                        aria-label={t('docs.permissionsDefaultLabel')}
                                        value={defaultAccess}
                                        onChange={(e) =>
                                            setDefaultAccess(
                                                e.target.value as DocumentDefaultAccess
                                            )
                                        }
                                        className={selectClass}
                                    >
                                        {!isCategory ? (
                                            <option value="inherit">
                                                {t('docs.accessInherit')}
                                            </option>
                                        ) : (
                                            <option value="inherit">
                                                {t('docs.accessEditDefault')}
                                            </option>
                                        )}
                                        <option value="edit">{t('docs.accessEdit')}</option>
                                        <option value="view">{t('docs.accessView')}</option>
                                        <option value="none">{t('docs.accessNone')}</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <div className="mb-2 flex items-center justify-between">
                                    <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                                        {t('docs.permissionsMembersLabel')}
                                    </span>
                                    <span className="text-[11px] text-[var(--text-muted)]">
                                        {t('docs.permissionsAdminNote')}
                                    </span>
                                </div>

                                <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/40">
                                    {members.map((member) => {
                                        const isWsAdmin =
                                            member.role === 'owner' || member.role === 'admin';
                                        const currentVal = overrides[member.userId] ?? 'default';

                                        return (
                                            <div
                                                key={member.userId}
                                                className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                                            >
                                                <div className="min-w-0">
                                                    <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                                        {member.name}
                                                    </div>
                                                    <div className="truncate text-[11px] text-[var(--text-muted)]">
                                                        {member.email}
                                                    </div>
                                                </div>

                                                {isWsAdmin ? (
                                                    <span className="flex shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-1 text-[11px] text-[var(--text-muted)]">
                                                        <Shield size={12} strokeWidth={1.5} />
                                                        {t('docs.permissionsAlwaysManage')}
                                                    </span>
                                                ) : (
                                                    <select
                                                        aria-label={member.name}
                                                        value={currentVal}
                                                        onChange={(e) =>
                                                            handleMemberAccessChange(
                                                                member.userId,
                                                                e.target.value
                                                            )
                                                        }
                                                        className={selectClass}
                                                    >
                                                        <option value="default">
                                                            {t('docs.accessFollowDefault')}
                                                        </option>
                                                        <option value="manage">
                                                            {t('docs.accessManage')}
                                                        </option>
                                                        <option value="edit">
                                                            {t('docs.accessEdit')}
                                                        </option>
                                                        <option value="view">
                                                            {t('docs.accessView')}
                                                        </option>
                                                        <option value="none">
                                                            {t('docs.accessNone')}
                                                        </option>
                                                    </select>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            {errorCode ? (
                                <p className="text-[12px] text-[var(--negative)]">
                                    {t(`errors.${errorCode}`)}
                                </p>
                            ) : null}
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] px-5 py-3">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-8 cursor-pointer rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        type="button"
                        disabled={saveMutation.isPending || permissionsQuery.isLoading}
                        onClick={() => saveMutation.mutate()}
                        className="h-8 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[12px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                    >
                        {t('common.save')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default DocumentPermissionsModal;
