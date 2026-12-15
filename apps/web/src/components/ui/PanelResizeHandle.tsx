import { useState } from 'react';

interface PanelResizeHandleProps {
    width: number;
    onResize: (nextWidth: number) => void;
    direction?: 'left' | 'right';
    label: string;
}

// 패널 사이 드래그 리사이즈 핸들 (방향: left=좌측 패널 너비, right=우측 인스펙터 너비)
const PanelResizeHandle = ({
    width,
    onResize,
    direction = 'left',
    label
}: PanelResizeHandleProps) => {
    const [active, setActive] = useState(false);

    const handleMouseDown = (e: React.MouseEvent) => {
        e.preventDefault();
        const startX = e.clientX;
        const startWidth = width;
        setActive(true);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const onMove = (ev: MouseEvent) => {
            const delta = ev.clientX - startX;
            onResize(direction === 'left' ? startWidth + delta : startWidth - delta);
        };

        const onUp = () => {
            setActive(false);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            tabIndex={0}
            onMouseDown={handleMouseDown}
            onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    onResize(direction === 'left' ? width - 16 : width + 16);
                } else if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    onResize(direction === 'left' ? width + 16 : width - 16);
                }
            }}
            className="group relative flex w-2 shrink-0 cursor-col-resize items-center justify-center focus-visible:outline-none"
        >
            <div
                className={`h-full w-0.5 rounded-full transition-colors ${
                    active
                        ? 'bg-[var(--accent)]'
                        : 'bg-transparent group-hover:bg-[var(--border-strong)] group-focus-visible:bg-[var(--accent)]'
                }`}
            />
        </div>
    );
};

export default PanelResizeHandle;
