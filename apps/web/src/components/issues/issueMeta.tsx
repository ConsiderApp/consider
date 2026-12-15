import type { IssuePriority, IssueStatus } from '@consider/shared';
import {
    AlertCircle,
    CheckCircle2,
    Circle,
    CircleDashed,
    CircleDot,
    Eye,
    Minus,
    SignalHigh,
    SignalLow,
    SignalMedium,
    XCircle
} from 'lucide-react';

export const STATUS_META: Record<
    IssueStatus,
    { labelKey: string; colorClass: string; icon: typeof Circle }
> = {
    backlog: {
        labelKey: 'issues.status.backlog',
        colorClass: 'text-[var(--text-muted)]',
        icon: CircleDashed
    },
    todo: {
        labelKey: 'issues.status.todo',
        colorClass: 'text-[var(--text-secondary)]',
        icon: Circle
    },
    in_progress: {
        labelKey: 'issues.status.in_progress',
        colorClass: 'text-[#d97706]',
        icon: CircleDot
    },
    in_review: {
        labelKey: 'issues.status.in_review',
        colorClass: 'text-[var(--accent)]',
        icon: Eye
    },
    done: {
        labelKey: 'issues.status.done',
        colorClass: 'text-[var(--positive)]',
        icon: CheckCircle2
    },
    canceled: {
        labelKey: 'issues.status.canceled',
        colorClass: 'text-[var(--text-muted)]',
        icon: XCircle
    }
};

export const PRIORITY_META: Record<
    IssuePriority,
    { labelKey: string; colorClass: string; icon: typeof Minus }
> = {
    0: {
        labelKey: 'issues.priority.0',
        colorClass: 'text-[var(--text-muted)]',
        icon: Minus
    },
    1: {
        labelKey: 'issues.priority.1',
        colorClass: 'text-[var(--text-secondary)]',
        icon: SignalLow
    },
    2: {
        labelKey: 'issues.priority.2',
        colorClass: 'text-[var(--text-primary)]',
        icon: SignalMedium
    },
    3: {
        labelKey: 'issues.priority.3',
        colorClass: 'text-[#d97706]',
        icon: SignalHigh
    },
    4: {
        labelKey: 'issues.priority.4',
        colorClass: 'text-[var(--negative)]',
        icon: AlertCircle
    }
};

interface StatusIconProps {
    status: IssueStatus;
    size?: number;
}

export const StatusIcon = ({ status, size = 15 }: StatusIconProps) => {
    const meta = STATUS_META[status];
    const Icon = meta.icon;
    return <Icon size={size} strokeWidth={1.5} className={`shrink-0 ${meta.colorClass}`} />;
};

interface PriorityIconProps {
    priority: IssuePriority;
    size?: number;
}

export const PriorityIcon = ({ priority, size = 15 }: PriorityIconProps) => {
    const meta = PRIORITY_META[priority];
    const Icon = meta.icon;
    return <Icon size={size} strokeWidth={1.5} className={`shrink-0 ${meta.colorClass}`} />;
};
