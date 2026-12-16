import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { Film } from 'lucide-react';

export type ParsedVideoSource =
    | { kind: 'embed'; url: string }
    | { kind: 'direct'; url: string }
    | null;

// YouTube/Vimeo 임베드 또는 안전한 HTTP(S)/로컬 업로드 동영상 URL만 허용
export function parseVideoSource(rawUrl: string): ParsedVideoSource {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;

    if (trimmed.startsWith('/api/v1/uploads/')) {
        return { kind: 'direct', url: trimmed };
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return null;
    }

    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

    if (host === 'youtube.com' || host === 'm.youtube.com') {
        const videoId =
            parsed.searchParams.get('v') ??
            (/^\/(?:shorts|embed)\/([a-zA-Z0-9_-]{6,})/.exec(parsed.pathname)?.[1] ?? null);
        if (videoId && /^[a-zA-Z0-9_-]{6,}$/.test(videoId)) {
            return { kind: 'embed', url: `https://www.youtube-nocookie.com/embed/${videoId}` };
        }
    }

    if (host === 'youtu.be') {
        const videoId = parsed.pathname.slice(1).split('/')[0];
        if (videoId && /^[a-zA-Z0-9_-]{6,}$/.test(videoId)) {
            return { kind: 'embed', url: `https://www.youtube-nocookie.com/embed/${videoId}` };
        }
    }

    if (host === 'vimeo.com') {
        const videoId = /^\/(\d+)/.exec(parsed.pathname)?.[1];
        if (videoId) {
            return { kind: 'embed', url: `https://player.vimeo.com/video/${videoId}` };
        }
    }

    return { kind: 'direct', url: parsed.toString() };
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        videoBlock: {
            insertVideoBlock: (src: string) => ReturnType;
        };
    }
}

const VideoBlockView = ({ node }: NodeViewProps) => {
    const src = String(node.attrs.src ?? '');
    const parsed = parseVideoSource(src);

    return (
        <NodeViewWrapper className="my-3 overflow-hidden rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {parsed?.kind === 'embed' ? (
                <div className="relative aspect-video w-full bg-black">
                    <iframe
                        src={parsed.url}
                        title="Embedded video"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        className="h-full w-full border-0"
                    />
                </div>
            ) : parsed?.kind === 'direct' ? (
                <video
                    src={parsed.url}
                    controls
                    playsInline
                    className="max-h-[460px] w-full bg-black"
                />
            ) : (
                <div className="flex items-center gap-2 px-3 py-4 text-[12px] text-[var(--text-muted)]">
                    <Film size={15} strokeWidth={1.5} />
                    <span className="truncate">{src || 'Invalid video URL'}</span>
                </div>
            )}
        </NodeViewWrapper>
    );
};

export const VideoNode = Node.create({
    name: 'videoBlock',
    group: 'block',
    atom: true,

    addAttributes() {
        return {
            src: { default: '' }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-video-block]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-video-block': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(VideoBlockView);
    },

    addCommands() {
        return {
            insertVideoBlock:
                (src: string) =>
                ({ commands }) =>
                    commands.insertContent([
                        { type: this.name, attrs: { src } },
                        { type: 'paragraph' }
                    ])
        };
    }
});
