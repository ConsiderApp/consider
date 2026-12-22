import {
    DEFAULT_MEMBER_PERMISSIONS,
    ISSUE_PRIORITIES,
    ISSUE_STATUSES,
    type CycleDto,
    type IssueDetailDto,
    type IssuePriority,
    type IssueStatus,
    type LabelDto,
    type ProseMirrorDoc,
    type WorkspaceMemberDto,
    type WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import BacklinksPanel from '../../components/editor/BacklinksPanel.js';
import BlockEditor from '../../components/editor/BlockEditor.js';
import { StatusIcon } from '../../components/issues/issueMeta.js';
import PanelResizeHandle from '../../components/ui/PanelResizeHandle.js';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';

interface IssueDetailPageProps {
    workspace: WorkspaceSummaryDto | null;
    maxUploadMb?: number;
}

const IssueDetailPage = ({ workspace, maxUploadMb = 10 }: IssueDetailPageProps) => {
    const { issueId = '' } = useParams();
    const { t, formatDate } = useI18n();
    const { inspectorWidth, setInspectorWidth } = useUIStore();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const wsId = workspace?.id ?? '';
    const wsPerms = workspace?.permissions ?? DEFAULT_MEMBER_PERMISSIONS;
    const canViewIssue = wsPerms.issueView;
    const canCreateIssue = wsPerms.issueCreate;
    const canEditIssue = wsPerms.issueEdit;
    const canDeleteIssue = wsPerms.issueDelete;

    const [title, setTitle] = useState('');
    const [subTitle, setSubTitle] = useState('');
    const [commentText, setCommentText] = useState('');
    const saveTimerRef = useRef<number | null>(null);

    const detailQuery = useQuery({
        queryKey: ['issue-detail', wsId, issueId],
        queryFn: () => apiRequest<IssueDetailDto>(`/api/v1/w/${wsId}/issues/${issueId}`),
        enabled: Boolean(wsId && issueId) && canViewIssue
    });

    const membersQuery = useQuery({
        queryKey: ['workspace-members', wsId],
        queryFn: () => apiRequest<WorkspaceMemberDto[]>(`/api/v1/workspaces/${wsId}/members`),
        enabled: Boolean(wsId) && canViewIssue
    });

    const cyclesQuery = useQuery({
        queryKey: ['cycles', wsId],
        queryFn: () => apiRequest<CycleDto[]>(`/api/v1/w/${wsId}/cycles`),
        enabled: Boolean(wsId) && canViewIssue
    });

    const labelsQuery = useQuery({
        queryKey: ['labels', wsId],
        queryFn: () => apiRequest<LabelDto[]>(`/api/v1/w/${wsId}/labels`),
        enabled: Boolean(wsId) && canViewIssue
    });

    const issue = detailQuery.data;

    useEffect(() => {
        if (issue) {
            setTitle(issue.title);
        }
    }, [issue]);

    useEffect(() => {
        return () => {
            if (saveTimerRef.current) {
                window.clearTimeout(saveTimerRef.current);
            }
        };
    }, []);

    const patchMutation = useMutation({
        mutationFn: (patch: Record<string, unknown>) =>
            apiRequest(`/api/v1/w/${wsId}/issues/${issueId}`, {
                method: 'PATCH',
                body: JSON.stringify(patch)
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['issue-detail', wsId, issueId] });
            queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
        }
    });

    const deleteMutation = useMutation({
        mutationFn: () =>
            apiRequest(`/api/v1/w/${wsId}/issues/${issueId}`, { method: 'DELETE' }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
            navigate('/issues', { replace: true });
        }
    });

    const addSubIssueMutation = useMutation({
        mutationFn: (newTitle: string) =>
            apiRequest(`/api/v1/w/${wsId}/issues`, {
                method: 'POST',
                body: JSON.stringify({ title: newTitle, parentIssueId: issueId })
            }),
        onSuccess: () => {
            setSubTitle('');
            queryClient.invalidateQueries({ queryKey: ['issue-detail', wsId, issueId] });
            queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
        }
    });

    const toggleSubDoneMutation = useMutation({
        mutationFn: (vars: { id: string; nextStatus: IssueStatus }) =>
            apiRequest(`/api/v1/w/${wsId}/issues/${vars.id}`, {
                method: 'PATCH',
                body: JSON.stringify({ status: vars.nextStatus })
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['issue-detail', wsId, issueId] });
            queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
        }
    });

    const addCommentMutation = useMutation({
        mutationFn: (bodyText: string) =>
            apiRequest(`/api/v1/w/${wsId}/issues/${issueId}/comments`, {
                method: 'POST',
                body: JSON.stringify({ bodyText })
            }),
        onSuccess: () => {
            setCommentText('');
            queryClient.invalidateQueries({ queryKey: ['issue-detail', wsId, issueId] });
        }
    });

    const scheduleDescriptionSave = (nextDoc: ProseMirrorDoc) => {
        if (!canEditIssue) return;
        if (saveTimerRef.current) {
            window.clearTimeout(saveTimerRef.current);
        }
        saveTimerRef.current = window.setTimeout(() => {
            patchMutation.mutate({ descriptionJson: nextDoc });
        }, 600);
    };

    if (workspace && !canViewIssue) {
        return (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <p className="text-[13px] text-[var(--text-secondary)]">
                    {t('settings.noPermissionIssues')}
                </p>
            </div>
        );
    }

    if (!workspace || detailQuery.isLoading || !issue) {
        return (
            <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                {t('common.loading')}
            </div>
        );
    }

    const selectClass =
        'h-8 w-full rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';

    const timeline = [
        ...issue.activities.map((a) => ({ kind: 'activity' as const, createdAt: a.createdAt, item: a })),
        ...issue.comments.map((c) => ({ kind: 'comment' as const, createdAt: c.createdAt, item: c }))
    ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const handleSubSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (!subTitle.trim()) return;
        addSubIssueMutation.mutate(subTitle.trim());
    };

    const handleCommentSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (!commentText.trim()) return;
        addCommentMutation.mutate(commentText.trim());
    };

    const toggleLabel = (labelId: string) => {
        const current = issue.labels.map((l) => l.id);
        const next = current.includes(labelId)
            ? current.filter((id) => id !== labelId)
            : [...current, labelId];
        patchMutation.mutate({ labelIds: next });
    };

    return (
        <div className="flex h-full min-h-0 w-full">
            <div className="min-w-0 flex-1 overflow-y-auto px-8 py-6">
                <div className="mx-auto max-w-[740px]">
                    <div className="flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
                        <Link
                            to="/issues"
                            className="flex items-center gap-1 hover:text-[var(--text-primary)]"
                        >
                            <ArrowLeft size={14} strokeWidth={1.5} />
                            {t('nav.issues')}
                        </Link>
                        <span>/</span>
                        <span className="font-mono-tabular text-[var(--text-secondary)]">
                            {issue.key}
                        </span>
                    </div>

                    <input
                        type="text"
                        value={title}
                        readOnly={!canEditIssue}
                        onChange={(e) => {
                            if (!canEditIssue) return;
                            setTitle(e.target.value);
                        }}
                        onBlur={() => {
                            if (canEditIssue && title.trim() && title.trim() !== issue.title) {
                                patchMutation.mutate({ title: title.trim() });
                            }
                        }}
                        className="mt-3 w-full bg-transparent text-[26px] font-medium text-[var(--text-primary)] focus:outline-none"
                    />

                    <div className="mt-4">
                        <BlockEditor
                            key={issue.id}
                            docId={issue.id}
                            workspaceId={wsId}
                            initialContent={issue.descriptionJson}
                            editable={canEditIssue}
                            enableIssueIntegration={false}
                            maxUploadMb={maxUploadMb}
                            onChange={scheduleDescriptionSave}
                        />
                    </div>

                    {issue.parentIssueId === null ? (
                        <div className="mt-8 border-t border-[var(--border-hairline)] pt-5">
                            <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-secondary)]">
                                <span>{t('issues.subIssues')}</span>
                                <span className="font-mono-tabular text-[var(--text-muted)]">
                                    {issue.subIssueDone}/{issue.subIssueTotal}
                                </span>
                            </div>

                            <div className="mt-2 flex flex-col gap-1">
                                {issue.subIssues.map((sub) => (
                                    <div
                                        key={sub.id}
                                        className="flex h-8 items-center justify-between gap-2 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px]"
                                    >
                                        <div className="flex min-w-0 items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    toggleSubDoneMutation.mutate({
                                                        id: sub.id,
                                                        nextStatus:
                                                            sub.status === 'done' ? 'todo' : 'done'
                                                    })
                                                }
                                                className="cursor-pointer"
                                            >
                                                <StatusIcon status={sub.status} size={14} />
                                            </button>
                                            <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                                {sub.key}
                                            </span>
                                            <Link
                                                to={`/issues/${sub.id}`}
                                                className="truncate text-[var(--text-primary)] hover:underline"
                                            >
                                                {sub.title}
                                            </Link>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            {canCreateIssue ? (
                                <form
                                    onSubmit={handleSubSubmit}
                                    className="mt-2 flex items-center gap-2"
                                >
                                    <input
                                        value={subTitle}
                                        onChange={(e) => setSubTitle(e.target.value)}
                                        placeholder={t('issues.subIssuePlaceholder')}
                                        className="h-8 flex-1 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                                    />
                                    <button
                                        type="submit"
                                        className="flex h-8 cursor-pointer items-center gap-1 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-primary)]"
                                    >
                                        <Plus size={13} strokeWidth={1.5} />
                                        {t('issues.addSubIssue')}
                                    </button>
                                </form>
                            ) : null}
                        </div>
                    ) : null}

                    <BacklinksPanel workspaceId={wsId} entityType="issue" entityId={issue.id} />

                    <div className="mt-8 border-t border-[var(--border-hairline)] pt-5">
                        <h2 className="text-[12px] font-medium text-[var(--text-secondary)]">
                            {t('issues.activityTitle')}
                        </h2>

                        <div className="mt-3 flex flex-col gap-2.5">
                            {timeline.map((entry) =>
                                entry.kind === 'activity' ? (
                                    <div
                                        key={`act-${entry.item.id}`}
                                        className="flex items-center justify-between text-[12px] text-[var(--text-muted)]"
                                    >
                                        <span>
                                            <strong className="font-medium text-[var(--text-secondary)]">
                                                {entry.item.actorName ?? 'System'}
                                            </strong>{' '}
                                            {t(`issues.activity.${entry.item.action}`)}
                                        </span>
                                        <span>{formatDate(entry.createdAt)}</span>
                                    </div>
                                ) : (
                                    <div
                                        key={`cm-${entry.item.id}`}
                                        className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
                                    >
                                        <div className="flex items-center justify-between text-[12px]">
                                            <span className="font-medium text-[var(--text-primary)]">
                                                {entry.item.authorName ?? 'User'}
                                            </span>
                                            <span className="text-[var(--text-muted)]">
                                                {formatDate(entry.createdAt)}
                                            </span>
                                        </div>
                                        <p className="mt-1.5 whitespace-pre-wrap text-[13px] text-[var(--text-secondary)]">
                                            {entry.item.bodyText}
                                        </p>
                                    </div>
                                )
                            )}
                        </div>

                        {canEditIssue ? (
                            <form
                                onSubmit={handleCommentSubmit}
                                className="mt-4 flex flex-col gap-2"
                            >
                                <textarea
                                    rows={2}
                                    value={commentText}
                                    onChange={(e) => setCommentText(e.target.value)}
                                    placeholder={t('issues.commentPlaceholder')}
                                    className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                                />
                                <div className="flex justify-end">
                                    <button
                                        type="submit"
                                        disabled={addCommentMutation.isPending}
                                        className="h-8 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-3.5 text-[12px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                                    >
                                        {t('issues.addComment')}
                                    </button>
                                </div>
                            </form>
                        ) : null}
                    </div>
                </div>
            </div>

            <PanelResizeHandle
                width={inspectorWidth}
                onResize={setInspectorWidth}
                direction="right"
                label="Resize issue properties panel"
            />

            <aside
                style={{ width: inspectorWidth }}
                className="flex shrink-0 flex-col justify-between border-l border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/50 p-4"
            >
                <div className="flex flex-col gap-4">
                    <div className="text-[12px] font-medium text-[var(--text-muted)]">
                        {t('issues.properties')}
                    </div>

                    <div className="flex flex-col gap-1">
                        <label className="text-[12px] text-[var(--text-secondary)]">
                            {t('issues.statusLabel')}
                        </label>
                        <select
                            disabled={!canEditIssue}
                            value={issue.status}
                            onChange={(e) =>
                                patchMutation.mutate({ status: e.target.value as IssueStatus })
                            }
                            className={selectClass}
                        >
                            {ISSUE_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                    {t(`issues.status.${s}`)}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label className="text-[12px] text-[var(--text-secondary)]">
                            {t('issues.priorityLabel')}
                        </label>
                        <select
                            disabled={!canEditIssue}
                            value={issue.priority}
                            onChange={(e) =>
                                patchMutation.mutate({
                                    priority: Number(e.target.value) as IssuePriority
                                })
                            }
                            className={selectClass}
                        >
                            {ISSUE_PRIORITIES.map((p) => (
                                <option key={p} value={p}>
                                    {t(`issues.priority.${p}`)}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label className="text-[12px] text-[var(--text-secondary)]">
                            {t('issues.assigneeLabel')}
                        </label>
                        <select
                            disabled={!canEditIssue}
                            value={issue.assigneeId ?? ''}
                            onChange={(e) =>
                                patchMutation.mutate({ assigneeId: e.target.value || null })
                            }
                            className={selectClass}
                        >
                            <option value="">{t('issues.unassigned')}</option>
                            {(membersQuery.data ?? []).map((m) => (
                                <option key={m.userId} value={m.userId}>
                                    {m.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="flex flex-col gap-1">
                        <label className="text-[12px] text-[var(--text-secondary)]">
                            {t('issues.cycleLabel')}
                        </label>
                        <select
                            disabled={!canEditIssue}
                            value={issue.cycleId ?? ''}
                            onChange={(e) =>
                                patchMutation.mutate({ cycleId: e.target.value || null })
                            }
                            className={selectClass}
                        >
                            <option value="">{t('issues.noCycle')}</option>
                            {(cyclesQuery.data ?? []).map((cy) => (
                                <option key={cy.id} value={cy.id}>
                                    {cy.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    {(labelsQuery.data ?? []).length > 0 ? (
                        <div className="flex flex-col gap-1.5">
                            <span className="text-[12px] text-[var(--text-secondary)]">
                                {t('issues.labelsLabel')}
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {(labelsQuery.data ?? []).map((label) => {
                                    const active = issue.labels.some((l) => l.id === label.id);
                                    return (
                                        <button
                                            key={label.id}
                                            type="button"
                                            disabled={!canEditIssue}
                                            onClick={() => toggleLabel(label.id)}
                                            className={`flex h-6 cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 text-[11px] disabled:cursor-default ${
                                                active
                                                    ? 'border-[var(--accent)] bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                                    : 'border-[var(--border-hairline)] text-[var(--text-secondary)]'
                                            }`}
                                        >
                                            <span
                                                className="h-2 w-2 rounded-full"
                                                style={{ backgroundColor: label.color }}
                                            />
                                            {label.name}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ) : null}
                </div>

                {canDeleteIssue ? (
                    <button
                        type="button"
                        onClick={() => deleteMutation.mutate()}
                        className="flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] text-[12px] text-[var(--negative)] hover:bg-[var(--bg-raised)]"
                    >
                        <Trash2 size={14} strokeWidth={1.5} />
                        {t('issues.deleteIssue')}
                    </button>
                ) : null}
            </aside>
        </div>
    );
};

export default IssueDetailPage;
