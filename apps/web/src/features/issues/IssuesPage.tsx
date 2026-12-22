import {
    DEFAULT_MEMBER_PERMISSIONS,
    ISSUE_PRIORITIES,
    ISSUE_STATUSES,
    type CycleDto,
    type IssuePriority,
    type IssueStatus,
    type IssueSummaryDto,
    type LabelDto,
    type WorkspaceMemberDto,
    type WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    ArrowLeft,
    ArrowRight,
    Columns3,
    List,
    Lock,
    Plus,
    Repeat,
    Tag
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { PriorityIcon, StatusIcon } from '../../components/issues/issueMeta.js';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import CreateIssueModal from './CreateIssueModal.js';

const BOARD_STATUSES: IssueStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'done'];

interface IssuesPageProps {
    workspace: WorkspaceSummaryDto | null;
}

const IssuesPage = ({ workspace }: IssuesPageProps) => {
    const { t } = useI18n();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const wsId = workspace?.id ?? '';
    const wsPerms = workspace?.permissions ?? DEFAULT_MEMBER_PERMISSIONS;

    const [viewMode, setViewMode] = useState<'list' | 'board'>('list');
    const [filterText, setFilterText] = useState('');
    const [statusFilter, setStatusFilter] = useState<string>('');
    const [cycleFilter, setCycleFilter] = useState<string>('');
    const [createOpen, setCreateOpen] = useState(false);
    const [createStatus, setCreateStatus] = useState<IssueStatus>('todo');
    const [focusedIdx, setFocusedIdx] = useState(0);
    const [draggingId, setDraggingId] = useState<string | null>(null);
    const [metaPanel, setMetaPanel] = useState<'none' | 'cycles' | 'labels'>('none');

    // Cycles / Labels quick create
    const [newCycleName, setNewCycleName] = useState('');
    const [newLabelName, setNewLabelName] = useState('');
    const [newLabelColor, setNewLabelColor] = useState('#3B82F6');

    const issuesQuery = useQuery({
        queryKey: ['issues', wsId, statusFilter, cycleFilter, filterText],
        queryFn: () => {
            const params = new URLSearchParams({ parentIssueId: 'root' });
            if (statusFilter) params.set('status', statusFilter);
            if (cycleFilter) params.set('cycleId', cycleFilter);
            if (filterText.trim()) params.set('q', filterText.trim());
            return apiRequest<IssueSummaryDto[]>(
                `/api/v1/w/${wsId}/issues?${params.toString()}`
            );
        },
        enabled: Boolean(wsId) && wsPerms.issueView
    });

    const membersQuery = useQuery({
        queryKey: ['workspace-members', wsId],
        queryFn: () => apiRequest<WorkspaceMemberDto[]>(`/api/v1/workspaces/${wsId}/members`),
        enabled: Boolean(wsId) && wsPerms.issueView
    });

    const cyclesQuery = useQuery({
        queryKey: ['cycles', wsId],
        queryFn: () => apiRequest<CycleDto[]>(`/api/v1/w/${wsId}/cycles`),
        enabled: Boolean(wsId) && wsPerms.issueView
    });

    const labelsQuery = useQuery({
        queryKey: ['labels', wsId],
        queryFn: () => apiRequest<LabelDto[]>(`/api/v1/w/${wsId}/labels`),
        enabled: Boolean(wsId) && wsPerms.issueView
    });

    const patchIssueMutation = useMutation({
        mutationFn: (vars: { id: string; patch: Record<string, unknown> }) =>
            apiRequest<IssueSummaryDto>(`/api/v1/w/${wsId}/issues/${vars.id}`, {
                method: 'PATCH',
                body: JSON.stringify(vars.patch)
            }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
            queryClient.invalidateQueries({ queryKey: ['cycles', wsId] });
        }
    });

    const issues = useMemo(() => issuesQuery.data ?? [], [issuesQuery.data]);

    // 이슈 목록 키보드 단축키 (C 생성, J/K 탐색, Enter 상세, S 상태 순환, P 우선순위 순환)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || createOpen) {
                return;
            }
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }

            const key = e.key.toLowerCase();
            if (key === 'c') {
                e.preventDefault();
                setCreateStatus('todo');
                setCreateOpen(true);
                return;
            }
            if (viewMode !== 'list' || issues.length === 0) {
                return;
            }
            if (key === 'j') {
                e.preventDefault();
                setFocusedIdx((i) => Math.min(issues.length - 1, i + 1));
            } else if (key === 'k') {
                e.preventDefault();
                setFocusedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === 'Enter') {
                const cur = issues[focusedIdx];
                if (cur) {
                    e.preventDefault();
                    navigate(`/issues/${cur.id}`);
                }
            } else if (key === 's') {
                const cur = issues[focusedIdx];
                if (cur) {
                    e.preventDefault();
                    const idx = ISSUE_STATUSES.indexOf(cur.status);
                    const nextStatus = ISSUE_STATUSES[(idx + 1) % ISSUE_STATUSES.length]!;
                    patchIssueMutation.mutate({ id: cur.id, patch: { status: nextStatus } });
                }
            } else if (key === 'p') {
                const cur = issues[focusedIdx];
                if (cur) {
                    e.preventDefault();
                    const nextPriority = ((cur.priority + 1) %
                        ISSUE_PRIORITIES.length) as IssuePriority;
                    patchIssueMutation.mutate({ id: cur.id, patch: { priority: nextPriority } });
                }
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [createOpen, focusedIdx, issues, navigate, patchIssueMutation, viewMode]);

    const handleCreateCycle = async (e: FormEvent) => {
        e.preventDefault();
        if (!newCycleName.trim()) return;
        const now = new Date();
        const twoWeeks = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
        await apiRequest(`/api/v1/w/${wsId}/cycles`, {
            method: 'POST',
            body: JSON.stringify({
                name: newCycleName.trim(),
                startsAt: now.toISOString(),
                endsAt: twoWeeks.toISOString()
            })
        });
        setNewCycleName('');
        queryClient.invalidateQueries({ queryKey: ['cycles', wsId] });
    };

    const handleCreateLabel = async (e: FormEvent) => {
        e.preventDefault();
        if (!newLabelName.trim()) return;
        await apiRequest(`/api/v1/w/${wsId}/labels`, {
            method: 'POST',
            body: JSON.stringify({ name: newLabelName.trim(), color: newLabelColor })
        });
        setNewLabelName('');
        queryClient.invalidateQueries({ queryKey: ['labels', wsId] });
    };

    if (!workspace) {
        return null;
    }

    if (!wsPerms.issueView) {
        return (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                    <Lock size={18} strokeWidth={1.5} />
                </div>
                <p className="mt-3 text-[13px] text-[var(--text-secondary)]">
                    {t('settings.noPermissionIssues')}
                </p>
            </div>
        );
    }

    const inputClass =
        'h-8 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div className="flex h-full min-h-0 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-5 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] ${
                                viewMode === 'list'
                                    ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                    : 'text-[var(--text-secondary)]'
                            }`}
                        >
                            <List size={14} strokeWidth={1.5} />
                            {t('issues.listView')}
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('board')}
                            className={`flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] ${
                                viewMode === 'board'
                                    ? 'bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                    : 'text-[var(--text-secondary)]'
                            }`}
                        >
                            <Columns3 size={14} strokeWidth={1.5} />
                            {t('issues.boardView')}
                        </button>
                    </div>

                    <input
                        type="text"
                        value={filterText}
                        onChange={(e) => setFilterText(e.target.value)}
                        placeholder={t('issues.filterPlaceholder')}
                        className={`${inputClass} w-[180px]`}
                    />

                    <select
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className={inputClass}
                    >
                        <option value="">{t('issues.allStatuses')}</option>
                        {ISSUE_STATUSES.map((s) => (
                            <option key={s} value={s}>
                                {t(`issues.status.${s}`)}
                            </option>
                        ))}
                    </select>

                    <select
                        value={cycleFilter}
                        onChange={(e) => setCycleFilter(e.target.value)}
                        className={inputClass}
                    >
                        <option value="">{t('issues.allCycles')}</option>
                        {(cyclesQuery.data ?? []).map((cy) => (
                            <option key={cy.id} value={cy.id}>
                                {cy.name} ({cy.doneIssues}/{cy.totalIssues})
                            </option>
                        ))}
                    </select>
                </div>

                <div className="flex items-center gap-1.5">
                    {wsPerms.issueEdit ? (
                        <>
                            <button
                                type="button"
                                onClick={() =>
                                    setMetaPanel((p) => (p === 'cycles' ? 'none' : 'cycles'))
                                }
                                className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] ${
                                    metaPanel === 'cycles'
                                        ? 'border-[var(--border-strong)] bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]'
                                }`}
                            >
                                <Repeat size={14} strokeWidth={1.5} />
                                {t('issues.manageCycles')}
                            </button>
                            <button
                                type="button"
                                onClick={() =>
                                    setMetaPanel((p) => (p === 'labels' ? 'none' : 'labels'))
                                }
                                className={`flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 text-[12px] ${
                                    metaPanel === 'labels'
                                        ? 'border-[var(--border-strong)] bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                        : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]'
                                }`}
                            >
                                <Tag size={14} strokeWidth={1.5} />
                                {t('issues.manageLabels')}
                            </button>
                        </>
                    ) : null}
                    {wsPerms.issueCreate ? (
                        <button
                            type="button"
                            onClick={() => {
                                setCreateStatus('todo');
                                setCreateOpen(true);
                            }}
                            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90"
                        >
                            <Plus size={14} strokeWidth={1.5} />
                            <span>{t('issues.newIssue')}</span>
                        </button>
                    ) : null}
                </div>
            </div>

            {metaPanel === 'cycles' ? (
                <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
                    <form onSubmit={handleCreateCycle} className="flex items-center gap-2">
                        <input
                            value={newCycleName}
                            onChange={(e) => setNewCycleName(e.target.value)}
                            placeholder={t('issues.newCycleName')}
                            className={`${inputClass} w-[220px]`}
                        />
                        <button
                            type="submit"
                            className="h-8 cursor-pointer rounded-[7px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-fg)]"
                        >
                            {t('common.create')}
                        </button>
                    </form>
                    <div className="mt-3 flex flex-wrap gap-2">
                        {(cyclesQuery.data ?? []).map((cy) => {
                            const pct = cy.totalIssues
                                ? Math.round((cy.doneIssues / cy.totalIssues) * 100)
                                : 0;
                            return (
                                <div
                                    key={cy.id}
                                    className="w-[210px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5"
                                >
                                    <div className="flex items-center justify-between text-[12px]">
                                        <span className="font-medium text-[var(--text-primary)]">
                                            {cy.name}
                                        </span>
                                        <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                            {cy.doneIssues}/{cy.totalIssues}
                                        </span>
                                    </div>
                                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-raised)]">
                                        <div
                                            className="h-full bg-[var(--accent)]"
                                            style={{ width: `${pct}%` }}
                                        />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            {metaPanel === 'labels' ? (
                <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3">
                    <form onSubmit={handleCreateLabel} className="flex items-center gap-2">
                        <input
                            value={newLabelName}
                            onChange={(e) => setNewLabelName(e.target.value)}
                            placeholder={t('issues.newLabelName')}
                            className={`${inputClass} w-[200px]`}
                        />
                        <input
                            type="color"
                            value={newLabelColor}
                            onChange={(e) => setNewLabelColor(e.target.value)}
                            className="h-8 w-8 cursor-pointer rounded-[6px] border border-[var(--border-hairline)] bg-transparent p-0.5"
                        />
                        <button
                            type="submit"
                            className="h-8 cursor-pointer rounded-[7px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-fg)]"
                        >
                            {t('common.create')}
                        </button>
                    </form>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                        {(labelsQuery.data ?? []).map((label) => (
                            <span
                                key={label.id}
                                className="inline-flex h-6 items-center gap-1.5 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-[12px] text-[var(--text-secondary)]"
                            >
                                <span
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: label.color }}
                                />
                                {label.name}
                            </span>
                        ))}
                    </div>
                </div>
            ) : null}

            {viewMode === 'list' ? (
                <div className="min-h-0 flex-1 overflow-y-auto">
                    {issues.length === 0 ? (
                        <div className="px-6 py-16 text-center text-[13px] text-[var(--text-muted)]">
                            {t('issues.emptyList')}
                        </div>
                    ) : (
                        <div className="divide-y divide-[var(--border-hairline)]">
                            {issues.map((issue, idx) => {
                                const isFocused = idx === focusedIdx;
                                return (
                                    <div
                                        key={issue.id}
                                        onMouseEnter={() => setFocusedIdx(idx)}
                                        onClick={() => navigate(`/issues/${issue.id}`)}
                                        className={`flex h-10 cursor-pointer items-center justify-between gap-3 px-5 text-[13px] ${
                                            isFocused
                                                ? 'bg-[var(--bg-raised)]'
                                                : 'hover:bg-[var(--bg-surface)]'
                                        }`}
                                    >
                                        <div className="flex min-w-0 items-center gap-3">
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    const next =
                                                        ISSUE_STATUSES[
                                                            (ISSUE_STATUSES.indexOf(issue.status) + 1) %
                                                                ISSUE_STATUSES.length
                                                        ]!;
                                                    patchIssueMutation.mutate({
                                                        id: issue.id,
                                                        patch: { status: next }
                                                    });
                                                }}
                                                title={t(`issues.status.${issue.status}`)}
                                                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] hover:bg-[var(--bg-surface)]"
                                            >
                                                <StatusIcon status={issue.status} />
                                            </button>
                                            <span className="font-mono-tabular w-[64px] shrink-0 text-[12px] text-[var(--text-muted)]">
                                                {issue.key}
                                            </span>
                                            <span className="truncate font-medium text-[var(--text-primary)]">
                                                {issue.title}
                                            </span>
                                            {issue.subIssueTotal > 0 ? (
                                                <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                                                    {issue.subIssueDone}/{issue.subIssueTotal}
                                                </span>
                                            ) : null}
                                        </div>

                                        <div className="flex shrink-0 items-center gap-2.5">
                                            {issue.labels.map((label) => (
                                                <span
                                                    key={label.id}
                                                    className="inline-flex h-5 items-center gap-1 rounded-[4px] border border-[var(--border-hairline)] px-1.5 text-[11px] text-[var(--text-secondary)]"
                                                >
                                                    <span
                                                        className="h-1.5 w-1.5 rounded-full"
                                                        style={{ backgroundColor: label.color }}
                                                    />
                                                    {label.name}
                                                </span>
                                            ))}
                                            <PriorityIcon priority={issue.priority} />
                                            <span className="w-[88px] truncate text-right text-[12px] text-[var(--text-muted)]">
                                                {issue.assigneeName ?? '—'}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            ) : (
                <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto p-4">
                    {BOARD_STATUSES.map((colStatus, colIdx) => {
                        const colIssues = issues.filter((i) => i.status === colStatus);
                        return (
                            <div
                                key={colStatus}
                                onDragOver={(e) => {
                                    if (draggingId) e.preventDefault();
                                }}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    const id = e.dataTransfer.getData('text/plain') || draggingId;
                                    setDraggingId(null);
                                    if (id) {
                                        patchIssueMutation.mutate({
                                            id,
                                            patch: { status: colStatus }
                                        });
                                    }
                                }}
                                className="flex w-[272px] shrink-0 flex-col rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]/60"
                            >
                                <div className="flex items-center justify-between px-3 py-2.5">
                                    <div className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                                        <StatusIcon status={colStatus} size={14} />
                                        <span>{t(`issues.status.${colStatus}`)}</span>
                                        <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                                            {colIssues.length}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setCreateStatus(colStatus);
                                            setCreateOpen(true);
                                        }}
                                        aria-label={t('issues.newIssue')}
                                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                    >
                                        <Plus size={14} strokeWidth={1.5} />
                                    </button>
                                </div>

                                <div className="flex flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                                    {colIssues.map((issue) => (
                                        <div
                                            key={issue.id}
                                            draggable
                                            onDragStart={(e) => {
                                                setDraggingId(issue.id);
                                                e.dataTransfer.setData('text/plain', issue.id);
                                            }}
                                            onClick={() => navigate(`/issues/${issue.id}`)}
                                            className="group cursor-pointer rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 hover:border-[var(--border-strong)]"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                                                    {issue.key}
                                                </span>
                                                <div className="flex items-center gap-1">
                                                    {colIdx > 0 ? (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                patchIssueMutation.mutate({
                                                                    id: issue.id,
                                                                    patch: {
                                                                        status: BOARD_STATUSES[
                                                                            colIdx - 1
                                                                        ]!
                                                                    }
                                                                });
                                                            }}
                                                            aria-label="Move left"
                                                            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] opacity-0 hover:bg-[var(--bg-raised)] group-focus-within:opacity-100 group-hover:opacity-100"
                                                        >
                                                            <ArrowLeft size={12} strokeWidth={1.5} />
                                                        </button>
                                                    ) : null}
                                                    {colIdx < BOARD_STATUSES.length - 1 ? (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                patchIssueMutation.mutate({
                                                                    id: issue.id,
                                                                    patch: {
                                                                        status: BOARD_STATUSES[
                                                                            colIdx + 1
                                                                        ]!
                                                                    }
                                                                });
                                                            }}
                                                            aria-label="Move right"
                                                            className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-[4px] text-[var(--text-muted)] opacity-0 hover:bg-[var(--bg-raised)] group-focus-within:opacity-100 group-hover:opacity-100"
                                                        >
                                                            <ArrowRight size={12} strokeWidth={1.5} />
                                                        </button>
                                                    ) : null}
                                                    <PriorityIcon priority={issue.priority} size={13} />
                                                </div>
                                            </div>

                                            <div className="mt-1.5 text-[13px] font-medium text-[var(--text-primary)]">
                                                {issue.title}
                                            </div>

                                            <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                                                <span className="truncate">
                                                    {issue.assigneeName ?? ''}
                                                </span>
                                                {issue.subIssueTotal > 0 ? (
                                                    <span className="font-mono-tabular">
                                                        {issue.subIssueDone}/{issue.subIssueTotal}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            <CreateIssueModal
                open={createOpen}
                workspaceId={wsId}
                defaultStatus={createStatus}
                members={membersQuery.data ?? []}
                cycles={cyclesQuery.data ?? []}
                labels={labelsQuery.data ?? []}
                onClose={() => setCreateOpen(false)}
                onCreated={() => {
                    queryClient.invalidateQueries({ queryKey: ['issues', wsId] });
                    queryClient.invalidateQueries({ queryKey: ['cycles', wsId] });
                }}
            />
        </div>
    );
};

export default IssuesPage;
