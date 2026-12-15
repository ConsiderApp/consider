import type { IssueDetailDto } from '@consider/shared';
import { useQuery } from '@tanstack/react-query';
import { Node, mergeAttributes } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { ArrowUpRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../../../lib/apiClient.js';
import { PriorityIcon, StatusIcon } from '../../issues/issueMeta.js';

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        issueEmbed: {
            insertIssueEmbed: (issueId: string) => ReturnType;
        };
    }
}

const IssueEmbedView = ({ node, extension }: NodeViewProps) => {
    const navigate = useNavigate();
    const issueId = String(node.attrs.issueId ?? '');
    const workspaceId = String((extension.options as { workspaceId?: string }).workspaceId ?? '');

    const issueQuery = useQuery({
        queryKey: ['issue-detail', workspaceId, issueId],
        queryFn: () => apiRequest<IssueDetailDto>(`/api/v1/w/${workspaceId}/issues/${issueId}`),
        enabled: Boolean(workspaceId && issueId),
        staleTime: 10_000
    });

    const issue = issueQuery.data;

    return (
        <NodeViewWrapper className="my-2 select-none" contentEditable={false}>
            <button
                type="button"
                onClick={() => issue && navigate(`/issues/${issue.id}`)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left hover:border-[var(--border-strong)] hover:bg-[var(--bg-raised)]"
            >
                {issue ? (
                    <>
                        <div className="flex min-w-0 items-center gap-2.5">
                            <StatusIcon status={issue.status} size={16} />
                            <span className="font-mono-tabular shrink-0 text-[12px] text-[var(--text-muted)]">
                                {issue.key}
                            </span>
                            <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                {issue.title}
                            </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                            <PriorityIcon priority={issue.priority} size={14} />
                            {issue.assigneeName ? (
                                <span className="rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                    {issue.assigneeName}
                                </span>
                            ) : null}
                            <ArrowUpRight size={14} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                        </div>
                    </>
                ) : (
                    <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
                        {issueQuery.isLoading ? '...' : issueId}
                    </span>
                )}
            </button>
        </NodeViewWrapper>
    );
};

// 문서에는 issueId만 보관하고 상태/담당자는 캐시에서 실시간 렌더링하는 Live Issue Embed 노드
export const IssueEmbedNode = Node.create<{ workspaceId: string }>({
    name: 'issueEmbed',
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,

    addOptions() {
        return { workspaceId: '' };
    },

    addAttributes() {
        return {
            issueId: {
                default: ''
            }
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-issue-embed]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-issue-embed': '' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(IssueEmbedView);
    },

    addCommands() {
        return {
            insertIssueEmbed:
                (issueId: string) =>
                ({ commands }) =>
                    commands.insertContent({
                        type: this.name,
                        attrs: { issueId }
                    })
        };
    }
});
