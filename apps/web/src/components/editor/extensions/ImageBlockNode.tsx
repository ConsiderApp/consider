import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Image as ImageIcon } from 'lucide-react';
import { useState } from 'react';

function isSafeImageUrl(raw: string): boolean {
    const trimmed = raw.trim();
    return trimmed.startsWith('/api/v1/uploads/') || /^https?:\/\//i.test(trimmed);
}

const ImageBlockView = ({ node, selected }: NodeViewProps) => {
    const rawSrc = String(node.attrs.src ?? '');
    const src = isSafeImageUrl(rawSrc) ? rawSrc.trim() : '';
    const alt = String(node.attrs.alt ?? '');
    const [failed, setFailed] = useState(false);

    return (
        <NodeViewWrapper
            as="figure"
            data-image-block=""
            className={`my-3 block w-full select-none ${
                selected ? 'rounded-[10px] ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-canvas)]' : ''
            }`}
        >
            {src && !failed ? (
                <img
                    src={src}
                    alt={alt}
                    draggable={false}
                    onError={() => setFailed(true)}
                    className="block max-h-[540px] max-w-full rounded-[8px] border border-[var(--border-hairline)] object-contain"
                />
            ) : (
                <div className="flex items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-4 text-[12px] text-[var(--text-muted)]">
                    <ImageIcon size={15} strokeWidth={1.5} />
                    <span className="truncate">{alt || src || 'Image'}</span>
                </div>
            )}
        </NodeViewWrapper>
    );
};

// 이미지를 독립 최상위 블록으로 취급해 좌측 거터 핸들·드래그·블록 간격·선택 동작을 일반 블록과 동일하게 보장
export const ImageBlockNode = Image.extend({
    group: 'block',
    inline: false,
    atom: true,
    draggable: false,

    addNodeView() {
        return ReactNodeViewRenderer(ImageBlockView);
    }
});
