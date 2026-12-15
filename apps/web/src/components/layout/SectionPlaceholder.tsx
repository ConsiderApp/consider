import type { LucideIcon } from 'lucide-react';

interface SectionPlaceholderProps {
    icon: LucideIcon;
    title: string;
    description: string;
}

const SectionPlaceholder = ({ icon: Icon, title, description }: SectionPlaceholderProps) => {
    return (
        <div className="flex h-full flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                <Icon size={18} strokeWidth={1.5} />
            </div>
            <h1 className="mt-4 text-[16px] font-medium text-[var(--text-primary)]">{title}</h1>
            <p className="mt-1 max-w-[360px] text-[13px] text-[var(--text-muted)]">{description}</p>
        </div>
    );
};

export default SectionPlaceholder;
