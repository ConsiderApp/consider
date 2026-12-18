import type { DocPresenceUserDto, WorkspaceRealtimeEvent } from '@consider/shared';

// 다크/라이트 테마 모두에서 가독성 높은 협업자 식별 팔레트
const COLLABORATOR_COLORS = [
    '#3b82f6',
    '#10b981',
    '#f59e0b',
    '#ec4899',
    '#8b5cf6',
    '#06b6d4',
    '#f97316',
    '#84cc16'
] as const;

const PRESENCE_TTL_MS = 35_000;
const MAX_SSE_CONNECTIONS_PER_USER = 10;

export function getCollaboratorColor(userId: string): string {
    let hash = 0;
    for (let i = 0; i < userId.length; i++) {
        hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
    }
    return COLLABORATOR_COLORS[hash % COLLABORATOR_COLORS.length]!;
}

interface Subscriber {
    userId: string;
    clientId: string;
    send: (event: WorkspaceRealtimeEvent) => void;
}

// shortcut: single-instance in-memory SSE hub; upgrade to Redis pub/sub or Yjs CRDT if multi-instance horizontal scaling is added
export class WorkspaceRealtimeHub {
    private readonly clients = new Map<string, Set<Subscriber>>();
    private readonly docPresence = new Map<string, Map<string, DocPresenceUserDto>>();

    private presenceKey(workspaceId: string, docId: string): string {
        return `${workspaceId}:${docId}`;
    }

    countUserConnections(workspaceId: string, userId: string): number {
        const group = this.clients.get(workspaceId);
        if (!group) return 0;
        let count = 0;
        for (const sub of group) {
            if (sub.userId === userId) count += 1;
        }
        return count;
    }

    canSubscribe(workspaceId: string, userId: string): boolean {
        return this.countUserConnections(workspaceId, userId) < MAX_SSE_CONNECTIONS_PER_USER;
    }

    subscribe(
        workspaceId: string,
        userId: string,
        send: (event: WorkspaceRealtimeEvent) => void,
        clientId = ''
    ): () => void {
        const sub: Subscriber = { userId, clientId, send };
        let group = this.clients.get(workspaceId);
        if (!group) {
            group = new Set();
            this.clients.set(workspaceId, group);
        }
        group.add(sub);

        return () => {
            group?.delete(sub);
            if (group && group.size === 0) {
                this.clients.delete(workspaceId);
            }
            // 해당 사용자의 다른 탭 연결이 남아 있지 않으면 문서 프레즌스 정리
            const stillConnected =
                group && Array.from(group).some((entry) => entry.userId === userId);
            if (!stillConnected) {
                this.clearUserPresence(workspaceId, userId);
            }
        };
    }

    broadcast(
        workspaceId: string,
        event: WorkspaceRealtimeEvent,
        options?: {
            excludeUserId?: string;
            excludeClientId?: string;
            onlyUserIds?: ReadonlySet<string>;
        }
    ): void {
        const group = this.clients.get(workspaceId);
        if (!group || group.size === 0) return;

        for (const sub of group) {
            if (options?.excludeUserId && sub.userId === options.excludeUserId) {
                continue;
            }
            if (
                options?.excludeClientId &&
                sub.clientId &&
                sub.clientId === options.excludeClientId
            ) {
                continue;
            }
            if (options?.onlyUserIds && !options.onlyUserIds.has(sub.userId)) {
                continue;
            }
            try {
                sub.send(event);
            } catch {
                // 닫힌 스트림은 onAbort에서 정리됨
            }
        }
    }

    getDocPresence(workspaceId: string, docId: string, now = Date.now()): DocPresenceUserDto[] {
        const key = this.presenceKey(workspaceId, docId);
        const map = this.docPresence.get(key);
        if (!map) return [];

        for (const [uid, entry] of map) {
            if (now - entry.updatedAt > PRESENCE_TTL_MS) {
                map.delete(uid);
            }
        }
        if (map.size === 0) {
            this.docPresence.delete(key);
            return [];
        }
        return Array.from(map.values());
    }

    updateDocPresence(
        workspaceId: string,
        docId: string,
        user: { id: string; name: string },
        patch: {
            cursorX?: number | null;
            cursorY?: number | null;
            isTyping?: boolean;
            leaving?: boolean;
        },
        now = Date.now()
    ): DocPresenceUserDto[] {
        const key = this.presenceKey(workspaceId, docId);
        let map = this.docPresence.get(key);

        if (patch.leaving) {
            map?.delete(user.id);
        } else {
            if (!map) {
                map = new Map();
                this.docPresence.set(key, map);
            }
            const prev = map.get(user.id);
            map.set(user.id, {
                userId: user.id,
                name: user.name,
                color: getCollaboratorColor(user.id),
                cursorX: patch.cursorX !== undefined ? patch.cursorX : (prev?.cursorX ?? null),
                cursorY: patch.cursorY !== undefined ? patch.cursorY : (prev?.cursorY ?? null),
                isTyping: patch.isTyping ?? false,
                updatedAt: now
            });
        }

        const users = this.getDocPresence(workspaceId, docId, now);
        this.broadcast(workspaceId, { type: 'doc.presence', docId, users });
        return users;
    }

    clearUserPresence(workspaceId: string, userId: string): void {
        const prefix = `${workspaceId}:`;
        for (const [key, map] of this.docPresence) {
            if (!key.startsWith(prefix) || !map.has(userId)) continue;
            map.delete(userId);
            const docId = key.slice(prefix.length);
            const users = this.getDocPresence(workspaceId, docId);
            this.broadcast(workspaceId, { type: 'doc.presence', docId, users });
        }
    }

    notifyMemberRemoved(workspaceId: string, userId: string): void {
        this.clearUserPresence(workspaceId, userId);
        this.broadcast(
            workspaceId,
            { type: 'member.removed', userId, workspaceId },
            { onlyUserIds: new Set([userId]) }
        );
    }

    clearWorkspacePresence(workspaceId: string): void {
        const prefix = `${workspaceId}:`;
        for (const key of Array.from(this.docPresence.keys())) {
            if (key.startsWith(prefix)) {
                this.docPresence.delete(key);
            }
        }
    }

    notifyInstanceReset(): void {
        this.docPresence.clear();
        for (const workspaceId of this.clients.keys()) {
            this.broadcast(workspaceId, { type: 'instance.reset' });
        }
    }
}

export const realtimeHub = new WorkspaceRealtimeHub();
