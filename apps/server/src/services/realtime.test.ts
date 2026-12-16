import type { WorkspaceRealtimeEvent } from '@consider/shared';
import { describe, expect, it } from 'vitest';
import { getCollaboratorColor, WorkspaceRealtimeHub } from './realtime.js';

describe('WorkspaceRealtimeHub', () => {
    it('tracks document presence, assigns stable colors and clears on disconnect', () => {
        const hub = new WorkspaceRealtimeHub();
        const eventsA: WorkspaceRealtimeEvent[] = [];
        const eventsB: WorkspaceRealtimeEvent[] = [];

        const unsubA = hub.subscribe('ws1', 'user-a', (ev) => eventsA.push(ev));
        const unsubB = hub.subscribe('ws1', 'user-b', (ev) => eventsB.push(ev));

        const users = hub.updateDocPresence(
            'ws1',
            'doc1',
            { id: 'user-a', name: 'Alice' },
            { cursorX: 120, cursorY: 64, isTyping: true }
        );
        expect(users).toHaveLength(1);
        expect(users[0]?.color).toBe(getCollaboratorColor('user-a'));
        expect(users[0]?.cursorX).toBe(120);
        expect(users[0]?.cursorY).toBe(64);
        expect(eventsB.at(-1)).toMatchObject({ type: 'doc.presence', docId: 'doc1' });

        unsubA();
        expect(hub.getDocPresence('ws1', 'doc1')).toEqual([]);
        unsubB();
    });

    it('delivers 1:1 DM only to sender and recipient and emits member.removed to kicked user', () => {
        const hub = new WorkspaceRealtimeHub();
        const receivedA: WorkspaceRealtimeEvent[] = [];
        const receivedB: WorkspaceRealtimeEvent[] = [];
        const receivedC: WorkspaceRealtimeEvent[] = [];

        hub.subscribe('ws1', 'a', (ev) => receivedA.push(ev));
        hub.subscribe('ws1', 'b', (ev) => receivedB.push(ev));
        hub.subscribe('ws1', 'c', (ev) => receivedC.push(ev));

        hub.broadcast(
            'ws1',
            {
                type: 'message.created',
                message: {
                    id: 'm1',
                    workspaceId: 'ws1',
                    senderId: 'a',
                    senderName: 'A',
                    recipientId: 'b',
                    body: 'secret',
                    createdAt: new Date().toISOString()
                }
            },
            { onlyUserIds: new Set(['a', 'b']) }
        );

        expect(receivedA).toHaveLength(1);
        expect(receivedB).toHaveLength(1);
        expect(receivedC).toHaveLength(0);

        hub.notifyMemberRemoved('ws1', 'c');
        expect(receivedC.at(-1)).toEqual({
            type: 'member.removed',
            userId: 'c',
            workspaceId: 'ws1'
        });
        expect(receivedA).toHaveLength(1);
    });

    it('delivers events to another tab of the same user when excludeClientId is set', () => {
        const hub = new WorkspaceRealtimeHub();
        const tab1: WorkspaceRealtimeEvent[] = [];
        const tab2: WorkspaceRealtimeEvent[] = [];

        hub.subscribe('ws1', 'user-a', (ev) => tab1.push(ev), 'tab-1');
        hub.subscribe('ws1', 'user-a', (ev) => tab2.push(ev), 'tab-2');

        hub.broadcast(
            'ws1',
            { type: 'workspace.invalidate', scope: 'docs', entityId: 'doc-1' },
            { excludeClientId: 'tab-1' }
        );

        expect(tab1).toHaveLength(0);
        expect(tab2).toHaveLength(1);
    });
});
