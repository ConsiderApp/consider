import type { WorkspaceRealtimeEvent } from '@consider/shared';

type EventListener = (event: WorkspaceRealtimeEvent) => void;

const listeners = new Set<EventListener>();
let activeSource: EventSource | null = null;
let activeWorkspaceId: string | null = null;

// 워크스페이스당 단일 SSE 연결을 유지하고 구독자들에게 실시간 이벤트 브로드캐스트
export function connectWorkspaceEvents(workspaceId: string | null): () => void {
    if (!workspaceId) {
        disconnectWorkspaceEvents();
        return () => undefined;
    }

    if (activeSource && activeWorkspaceId === workspaceId) {
        return () => undefined;
    }

    disconnectWorkspaceEvents();
    activeWorkspaceId = workspaceId;

    const source = new EventSource(`/api/v1/w/${workspaceId}/events`, {
        withCredentials: true
    });
    activeSource = source;

    source.addEventListener('update', (msg) => {
        try {
            const event = JSON.parse((msg as MessageEvent).data) as WorkspaceRealtimeEvent;
            for (const listener of listeners) {
                listener(event);
            }
        } catch {
            // 손상된 프레임 무시
        }
    });

    return () => {
        if (activeSource === source) {
            disconnectWorkspaceEvents();
        }
    };
}

export function disconnectWorkspaceEvents(): void {
    if (activeSource) {
        activeSource.close();
        activeSource = null;
    }
    activeWorkspaceId = null;
}

export function subscribeWorkspaceEvents(listener: EventListener): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}
