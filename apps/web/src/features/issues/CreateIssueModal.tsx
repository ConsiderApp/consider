import {
    ISSUE_PRIORITIES,
    ISSUE_STATUSES,
    type CycleDto,
    type IssuePriority,
    type IssueStatus,
    type IssueSummaryDto,
    type LabelDto,
    type WorkspaceMemberDto
} from '@consider/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';

interface CreateIssueModalProps {
    open: boolean;
    workspaceId: string;
    defaultStatus?: IssueStatus;
    members: WorkspaceMemberDto[];
    cycles: CycleDto[];
    labels: LabelDto[];
    onClose: () => void;
    onCreated: (issue: IssueSummaryDto) => void;
}

const CreateIssueModal = ({
    open,
    workspaceId,
    defaultStatus = 'todo',
    members,
    cycles,
    labels,
    onClose,
    onCreated
}: CreateIssueModalProps) => {
    const { t } = useI18n();
    const [title, setTitle] = useState('');
    const [status, setStatus] = useState<IssueStatus>(defaultStatus);
    const [priority, setPriority] = useState<IssuePriority>(0);
    const [assigneeId, setAssigneeId] = useState('');
    const [cycleId, setCycleId] = useState('');
    const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
    const [submitting, setSubmitting] = useState(false);

    const inputRef = useRef<HTMLInputElement>(null);
    const openerRef = useRef<HTMLElement | null>(null);

    useEffect(() => {
        if (open) {
            openerRef.current = document.activeElement as HTMLElement | null;
            setTitle('');
            setStatus(defaultStatus);
            setPriority(0);
            setAssigneeId('');
            setCycleId('');
            setSelectedLabels([]);
            requestAnimationFrame(() => inputRef.current?.focus());
        } else if (openerRef.current) {
            openerRef.current.focus();
            openerRef.current = null;
        }
    }, [defaultStatus, open]);

    if (!open) {
        return null;
    }

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!title.trim()) {
            return;
        }
        setSubmitting(true);
        try {
            const created = await apiRequest<IssueSummaryDto>(`/api/v1/w/${workspaceId}/issues`, {
                method: 'POST',
                body: JSON.stringify({
                    title,
                    status,
                    priority,
                    assigneeId: assigneeId || null,
                    cycleId: cycleId || null,
                    labelIds: selectedLabels
                })
            });
            onCreated(created);
            onClose();
        } finally {
            setSubmitting(false);
        }
    };

    const toggleLabel = (id: string) => {
        setSelectedLabels((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
        );
    };

    const selectClass =
        'h-8 rounded-[7px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div
            className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 pt-24"
            role="dialog"
            aria-modal="true"
            aria-label={t('issues.newIssue')}
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    onClose();
                }
            }}
            onKeyDown={(e) => {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    onClose();
                }
            }}
        >
            <form
                onSubmit={handleSubmit}
                className="w-full max-w-[540px] rounded-[14px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5"
            >
                <h2 className="text-[14px] font-medium text-[var(--text-secondary)]">
                    {t('issues.newIssue')}
                </h2>

                <input
                    ref={inputRef}
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t('issues.titlePlaceholder')}
                    className="mt-3 w-full bg-transparent text-[18px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                />

                <div className="mt-4 flex flex-wrap gap-2">
                    <select
                        aria-label={t('issues.statusLabel')}
                        value={status}
                        onChange={(e) => setStatus(e.target.value as IssueStatus)}
                        className={selectClass}
                    >
                        {ISSUE_STATUSES.map((s) => (
                            <option key={s} value={s}>
                                {t(`issues.status.${s}`)}
                            </option>
                        ))}
                    </select>

                    <select
                        aria-label={t('issues.priorityLabel')}
                        value={priority}
                        onChange={(e) => setPriority(Number(e.target.value) as IssuePriority)}
                        className={selectClass}
                    >
                        {ISSUE_PRIORITIES.map((p) => (
                            <option key={p} value={p}>
                                {t(`issues.priority.${p}`)}
                            </option>
                        ))}
                    </select>

                    <select
                        aria-label={t('issues.assigneeLabel')}
                        value={assigneeId}
                        onChange={(e) => setAssigneeId(e.target.value)}
                        className={selectClass}
                    >
                        <option value="">{t('issues.unassigned')}</option>
                        {members.map((m) => (
                            <option key={m.userId} value={m.userId}>
                                {m.name}
                            </option>
                        ))}
                    </select>

                    {cycles.length > 0 ? (
                        <select
                            aria-label={t('issues.cycleLabel')}
                            value={cycleId}
                            onChange={(e) => setCycleId(e.target.value)}
                            className={selectClass}
                        >
                            <option value="">{t('issues.noCycle')}</option>
                            {cycles.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {c.name}
                                </option>
                            ))}
                        </select>
                    ) : null}
                </div>

                {labels.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                        {labels.map((label) => {
                            const active = selectedLabels.includes(label.id);
                            return (
                                <button
                                    key={label.id}
                                    type="button"
                                    onClick={() => toggleLabel(label.id)}
                                    className={`flex h-6 cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 text-[11px] ${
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
                ) : null}

                <div className="mt-5 flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
                    <button
                        type="button"
                        onClick={onClose}
                        className="h-8 cursor-pointer rounded-[8px] px-3 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]"
                    >
                        {t('common.cancel')}
                    </button>
                    <button
                        type="submit"
                        disabled={submitting}
                        className="h-8 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                    >
                        {t('common.create')}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default CreateIssueModal;
