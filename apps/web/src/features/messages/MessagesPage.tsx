import type {
    MessageDto,
    SessionUserDto,
    WorkspaceMemberDto,
    WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Hash, Send, User } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../../i18n/index.js';
import { apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';
import { subscribeWorkspaceEvents } from '../../lib/workspaceEvents.js';

interface MessagesPageProps {
    workspace: WorkspaceSummaryDto | null;
    currentUser: SessionUserDto;
}

const AVATAR_COLORS = [
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#8b5cf6',
    '#06b6d4',
    '#f97316',
    '#84cc16'
] as const;

function senderColor(userId: string): string {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
        hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
    }
    return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

const MessagesPage = ({ workspace, currentUser }: MessagesPageProps) => {
    const { t, formatDate } = useI18n();
    const { unreadByThread, setActiveMessageThread, clearUnreadThread } = useUIStore();
    const queryClient = useQueryClient();
    const wsId = workspace?.id ?? '';

    const [peerId, setPeerId] = useState<string | null>(null);
    const [draft, setDraft] = useState('');
    const bottomRef = useRef<HTMLDivElement>(null);

    const activeThreadKey = peerId ?? 'team';

    // 실제로 해당 스레드(전체 채팅 또는 특정 DM 상대)를 열었을 때만 그 스레드의 미확인 배지 해제
    useEffect(() => {
        setActiveMessageThread(activeThreadKey);
        clearUnreadThread(activeThreadKey);
        return () => {
            setActiveMessageThread(null);
        };
    }, [activeThreadKey, clearUnreadThread, setActiveMessageThread]);

    const membersQuery = useQuery({
        queryKey: ['workspace-members', wsId],
        queryFn: () => apiRequest<WorkspaceMemberDto[]>(`/api/v1/workspaces/${wsId}/members`),
        enabled: Boolean(wsId)
    });

    const queryKey = useMemo(() => ['messages', wsId, activeThreadKey], [activeThreadKey, wsId]);

    const messagesQuery = useQuery({
        queryKey,
        queryFn: () => {
            const qs = peerId ? `?peerId=${encodeURIComponent(peerId)}` : '';
            return apiRequest<MessageDto[]>(`/api/v1/w/${wsId}/messages${qs}`);
        },
        enabled: Boolean(wsId)
    });

    const sendMutation = useMutation({
        mutationFn: (body: string) =>
            apiRequest<MessageDto>(`/api/v1/w/${wsId}/messages`, {
                method: 'POST',
                body: JSON.stringify({ recipientId: peerId, body })
            }),
        onSuccess: (created) => {
            setDraft('');
            queryClient.setQueryData<MessageDto[]>(queryKey, (prev) => {
                const list = prev ?? [];
                return list.some((m) => m.id === created.id) ? list : [...list, created];
            });
        }
    });

    // SSE 실시간 메시지 수신 시 해당 스레드 캐시에 즉시 반영 (열려 있는 스레드만 읽음 유지)
    useEffect(() => {
        if (!wsId) return;
        return subscribeWorkspaceEvents((event) => {
            if (event.type !== 'message.created') return;
            const msg = event.message;
            if (msg.workspaceId !== wsId) return;

            const threadKey =
                msg.recipientId === null
                    ? 'team'
                    : msg.senderId === currentUser.id
                      ? msg.recipientId
                      : msg.senderId;
            const targetKey = ['messages', wsId, threadKey];

            const existing = queryClient.getQueryData<MessageDto[]>(targetKey);
            if (existing) {
                queryClient.setQueryData<MessageDto[]>(targetKey, (prev) => {
                    const list = prev ?? [];
                    return list.some((m) => m.id === msg.id) ? list : [...list, msg];
                });
            } else {
                void queryClient.invalidateQueries({ queryKey: targetKey });
            }
        });
    }, [currentUser.id, queryClient, wsId]);

    const messages = useMemo(() => messagesQuery.data ?? [], [messagesQuery.data]);
    const peers = useMemo(
        () => (membersQuery.data ?? []).filter((m) => m.userId !== currentUser.id),
        [currentUser.id, membersQuery.data]
    );
    const activePeer = peers.find((p) => p.userId === peerId) ?? null;

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages.length, peerId]);

    const handleSubmit = (e?: FormEvent) => {
        e?.preventDefault();
        const trimmed = draft.trim();
        if (!trimmed || sendMutation.isPending) return;
        sendMutation.mutate(trimmed);
    };

    if (!workspace) {
        return null;
    }

    const teamUnread = unreadByThread.team ?? 0;

    return (
        <div className="flex h-full min-h-0 w-full gap-2">
            {/* 좌측 채널 · 멤버 DM 목록 패널 */}
            <section className="flex h-full w-[228px] shrink-0 flex-col rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-sidebar)]">
                <div className="flex h-12 items-center border-b border-[var(--border-hairline)] px-4">
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">
                        {t('messages.title')}
                    </span>
                </div>

                <div className="flex-1 overflow-y-auto px-2.5 py-3">
                    <button
                        type="button"
                        onClick={() => setPeerId(null)}
                        className={`flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-2.5 text-left text-[13px] ${
                            peerId === null
                                ? 'border-[var(--border-hairline)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                        }`}
                    >
                        <span className="flex min-w-0 items-center gap-2">
                            <Hash
                                size={14}
                                strokeWidth={1.5}
                                className="shrink-0 text-[var(--text-muted)]"
                            />
                            <span className="truncate">{t('messages.teamChannel')}</span>
                        </span>
                        {teamUnread > 0 ? (
                            <span className="font-mono-tabular flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-medium text-white">
                                {teamUnread}
                            </span>
                        ) : null}
                    </button>

                    <div className="mt-5 border-b border-[var(--border-hairline)] px-2 pb-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                        {t('messages.directMessages')}
                    </div>

                    <div className="mt-1.5 flex flex-col gap-0.5">
                        {peers.length === 0 ? (
                            <div className="px-2 py-2 text-[12px] text-[var(--text-muted)]">
                                {t('messages.noPeers')}
                            </div>
                        ) : (
                            peers.map((member) => {
                                const active = peerId === member.userId;
                                const dmUnread = unreadByThread[member.userId] ?? 0;
                                return (
                                    <button
                                        key={member.userId}
                                        type="button"
                                        onClick={() => setPeerId(member.userId)}
                                        className={`flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border px-2.5 text-left text-[13px] ${
                                            active
                                                ? 'border-[var(--border-hairline)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                                : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]/60 hover:text-[var(--text-primary)]'
                                        }`}
                                    >
                                        <span className="flex min-w-0 items-center gap-2">
                                            <span
                                                style={{
                                                    backgroundColor: senderColor(member.userId)
                                                }}
                                                className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-medium text-white"
                                            >
                                                {member.name.slice(0, 1).toUpperCase()}
                                            </span>
                                            <span className="truncate">{member.name}</span>
                                        </span>
                                        {dmUnread > 0 ? (
                                            <span className="font-mono-tabular flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-medium text-white">
                                                {dmUnread}
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })
                        )}
                    </div>
                </div>
            </section>

            {/* 우측 실시간 대화 캔버스 */}
            <section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-5">
                    <div className="flex min-w-0 items-center gap-2">
                        {activePeer ? (
                            <>
                                <User
                                    size={15}
                                    strokeWidth={1.5}
                                    className="shrink-0 text-[var(--text-muted)]"
                                />
                                <span className="truncate text-[14px] font-medium text-[var(--text-primary)]">
                                    {activePeer.name}
                                </span>
                                <span className="truncate text-[12px] text-[var(--text-muted)]">
                                    {activePeer.email}
                                </span>
                            </>
                        ) : (
                            <>
                                <Hash
                                    size={15}
                                    strokeWidth={1.5}
                                    className="shrink-0 text-[var(--text-muted)]"
                                />
                                <span className="text-[14px] font-medium text-[var(--text-primary)]">
                                    {t('messages.teamChannel')}
                                </span>
                            </>
                        )}
                    </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                    {messages.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-[13px] text-[var(--text-muted)]">
                            {t('messages.empty')}
                        </div>
                    ) : (
                        <div className="mx-auto flex max-w-[780px] flex-col gap-3.5">
                            {messages.map((msg) => {
                                const isMine = msg.senderId === currentUser.id;
                                const avatarBg = senderColor(msg.senderId);
                                return (
                                    <div
                                        key={msg.id}
                                        className={`flex items-end gap-2 ${
                                            isMine ? 'justify-end' : 'justify-start'
                                        }`}
                                    >
                                        {!isMine ? (
                                            <span
                                                style={{ backgroundColor: avatarBg }}
                                                className="mb-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-white"
                                            >
                                                {msg.senderName.slice(0, 1).toUpperCase()}
                                            </span>
                                        ) : null}

                                        <div
                                            className={`flex max-w-[72%] flex-col ${
                                                isMine ? 'items-end' : 'items-start'
                                            }`}
                                        >
                                            <div className="mb-1 flex items-center gap-2 px-1 text-[11px] text-[var(--text-muted)]">
                                                {!isMine ? (
                                                    <span className="font-medium text-[var(--text-primary)]">
                                                        {msg.senderName}
                                                    </span>
                                                ) : null}
                                                <span>{formatDate(msg.createdAt)}</span>
                                            </div>
                                            <div
                                                className={`px-3.5 py-2 text-[13px] leading-[1.55] whitespace-pre-wrap break-words ${
                                                    isMine
                                                        ? 'rounded-[14px] rounded-br-[4px] bg-[var(--accent)] text-white'
                                                        : 'rounded-[14px] rounded-bl-[4px] border border-[var(--border-strong)] bg-[var(--bg-raised)] text-[var(--text-primary)]'
                                                }`}
                                            >
                                                {msg.body}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                            <div ref={bottomRef} />
                        </div>
                    )}
                </div>

                <form
                    onSubmit={handleSubmit}
                    className="shrink-0 border-t border-[var(--border-hairline)] p-3"
                >
                    <div className="mx-auto flex max-w-[780px] items-end gap-2 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 focus-within:border-[var(--border-strong)]">
                        <textarea
                            rows={1}
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (
                                    e.key === 'Enter' &&
                                    !e.shiftKey &&
                                    !e.nativeEvent.isComposing
                                ) {
                                    e.preventDefault();
                                    handleSubmit();
                                }
                            }}
                            placeholder={t('messages.placeholder')}
                            className="max-h-32 min-h-[34px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
                        />
                        <button
                            type="submit"
                            disabled={!draft.trim() || sendMutation.isPending}
                            aria-label={t('messages.send')}
                            className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[7px] bg-[var(--btn-primary-bg)] px-3 text-[12px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:cursor-default disabled:opacity-40"
                        >
                            <Send size={13} strokeWidth={1.5} />
                            <span>{t('messages.send')}</span>
                        </button>
                    </div>
                </form>
            </section>
        </div>
    );
};

export default MessagesPage;
