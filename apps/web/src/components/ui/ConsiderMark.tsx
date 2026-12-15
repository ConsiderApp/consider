interface ConsiderMarkProps {
    size?: number;
    className?: string;
}

const ConsiderMark = ({ size = 20, className = '' }: ConsiderMarkProps) => {
    return (
        <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 256 256"
            width={size}
            height={size}
            aria-hidden="true"
            className={`shrink-0 ${className}`}
        >
            <path
                fill="currentColor"
                d="M 194.7 57.3 A 100 100 0 1 0 194.7 198.7 L 160.8 164.8 A 52 52 0 1 1 160.8 91.2 Z"
            />
            <rect fill="var(--accent)" x="180" y="102" width="52" height="52" rx="12" />
        </svg>
    );
};

export default ConsiderMark;
