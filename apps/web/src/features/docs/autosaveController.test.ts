import type { ProseMirrorDoc } from '@consider/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    DocumentAutosaveController,
    type AutosaveRequestArgs,
    type AutosaveResult,
    type AutosaveStatus
} from './autosaveController.js';

function makeDoc(text: string): ProseMirrorDoc {
    return {
        type: 'doc',
        content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }]
    };
}

function createDeferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('DocumentAutosaveController', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('1) performs normal debounced auto-save after 1 second', async () => {
        const statuses: AutosaveStatus[] = [];
        const saveFn = vi.fn(async (args: AutosaveRequestArgs): Promise<AutosaveResult> => ({
            revision: args.revision + 1,
            title: args.draft.title,
            contentJson: args.draft.contentJson,
            versionSnapshotCreated: false
        }));

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Init', contentJson: makeDoc('') },
            debounceMs: 1000,
            saveFn,
            onStatusChange: (status) => statuses.push(status)
        });

        ctrl.schedule({ title: 'Init', contentJson: makeDoc('Hello') });
        expect(ctrl.getStatus()).toBe('unsaved');
        expect(saveFn).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(999);
        expect(saveFn).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1);
        expect(saveFn).toHaveBeenCalledTimes(1);
        expect(saveFn.mock.calls[0]?.[0].revision).toBe(1);
        expect(ctrl.getRevision()).toBe(2);
        expect(ctrl.getStatus()).toBe('saved');
        expect(statuses).toEqual(['unsaved', 'saving', 'saved']);
    });

    it('2) coalesces rapid consecutive typing into a single save request', async () => {
        const saveFn = vi.fn(async (args: AutosaveRequestArgs): Promise<AutosaveResult> => ({
            revision: args.revision + 1,
            title: args.draft.title,
            contentJson: args.draft.contentJson
        }));

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Doc', contentJson: makeDoc('') },
            debounceMs: 1000,
            saveFn
        });

        for (const text of ['H', 'He', 'Hel', 'Hell', 'Hello']) {
            ctrl.schedule({ title: 'Doc', contentJson: makeDoc(text) });
            await vi.advanceTimersByTimeAsync(200);
        }

        expect(saveFn).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(800);
        expect(saveFn).toHaveBeenCalledTimes(1);
        expect(saveFn.mock.calls[0]?.[0].draft.contentJson).toEqual(makeDoc('Hello'));
    });

    it('3 & 10) serializes edits arriving during an in-flight save to prevent out-of-order race conditions', async () => {
        const firstReq = createDeferred<AutosaveResult>();
        const secondReq = createDeferred<AutosaveResult>();
        const calls: AutosaveRequestArgs[] = [];

        const saveFn = vi.fn((args: AutosaveRequestArgs) => {
            calls.push(args);
            return calls.length === 1 ? firstReq.promise : secondReq.promise;
        });

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Doc', contentJson: makeDoc('') },
            debounceMs: 1000,
            saveFn
        });

        ctrl.schedule({ title: 'Doc', contentJson: makeDoc('Step 1') });
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toHaveLength(1);
        expect(ctrl.getStatus()).toBe('saving');

        // 저장 요청이 진행 중인 동안 연속 편집 발생 -> 동시 요청을 보내지 않고 큐에 병합
        ctrl.schedule({ title: 'Doc', contentJson: makeDoc('Step 2') });
        ctrl.schedule({ title: 'Doc', contentJson: makeDoc('Step 3') });
        await vi.advanceTimersByTimeAsync(3000);
        expect(calls).toHaveLength(1);

        // 첫 번째 요청이 늦게 완료되면 최신 revision(2)으로 Step 3를 순차 전송
        firstReq.resolve({
            revision: 2,
            title: 'Doc',
            contentJson: makeDoc('Step 1')
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(ctrl.getRevision()).toBe(2);
        expect(ctrl.getStatus()).toBe('unsaved');
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toHaveLength(2);
        expect(calls[1]?.revision).toBe(2);
        expect(calls[1]?.draft.contentJson).toEqual(makeDoc('Step 3'));

        secondReq.resolve({
            revision: 3,
            title: 'Doc',
            contentJson: makeDoc('Step 3')
        });
        await Promise.resolve();
        await Promise.resolve();

        expect(ctrl.getRevision()).toBe(3);
        expect(ctrl.getStatus()).toBe('saved');
    });

    it('4) retains unsaved draft on network failure and recovers via retry/online event', async () => {
        let shouldFail = true;
        const saveFn = vi.fn(async (args: AutosaveRequestArgs): Promise<AutosaveResult> => {
            if (shouldFail) {
                throw new TypeError('Failed to fetch');
            }
            return {
                revision: args.revision + 1,
                title: args.draft.title,
                contentJson: args.draft.contentJson
            };
        });

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Offline', contentJson: makeDoc('') },
            debounceMs: 1000,
            retryBaseMs: 2000,
            saveFn
        });

        ctrl.schedule({ title: 'Offline', contentJson: makeDoc('Important draft') });
        await vi.advanceTimersByTimeAsync(1000);

        expect(ctrl.getStatus()).toBe('error');
        expect(ctrl.getRetryAttempt()).toBe(1);
        expect(ctrl.hasUnsavedChanges()).toBe(true);

        // 자동 지수 백오프 재시도 (2초 후) 역시 실패 -> 2차 실패 카운트 유지
        await vi.advanceTimersByTimeAsync(2000);
        expect(saveFn).toHaveBeenCalledTimes(2);
        expect(ctrl.getRetryAttempt()).toBe(2);
        expect(ctrl.hasUnsavedChanges()).toBe(true);

        // 네트워크 복구(online 이벤트) -> retryNow() 즉시 성공
        shouldFail = false;
        await ctrl.retryNow();

        expect(saveFn).toHaveBeenCalledTimes(3);
        expect(saveFn.mock.calls[2]?.[0].draft.contentJson).toEqual(makeDoc('Important draft'));
        expect(ctrl.getStatus()).toBe('saved');
        expect(ctrl.getRetryAttempt()).toBe(0);
        expect(ctrl.hasUnsavedChanges()).toBe(false);
    });

    it('5) skips duplicate saves when content reverts to last saved snapshot', async () => {
        const saveFn = vi.fn(async (args: AutosaveRequestArgs): Promise<AutosaveResult> => ({
            revision: args.revision + 1,
            title: args.draft.title,
            contentJson: args.draft.contentJson
        }));

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Same', contentJson: makeDoc('Original') },
            debounceMs: 1000,
            saveFn
        });

        ctrl.schedule({ title: 'Same', contentJson: makeDoc('Original edited') });
        ctrl.schedule({ title: 'Same', contentJson: makeDoc('Original') });
        await vi.advanceTimersByTimeAsync(2000);

        expect(saveFn).not.toHaveBeenCalled();
        expect(ctrl.getStatus()).toBe('saved');
    });

    it('9) halts auto-retry on 409 optimistic locking conflict and notifies caller', async () => {
        const onConflict = vi.fn();
        const saveFn = vi.fn(async () => {
            const err = Object.assign(new Error('ERR_DOC_VERSION_CONFLICT'), { status: 409 });
            throw err;
        });

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Shared', contentJson: makeDoc('Base') },
            debounceMs: 500,
            saveFn,
            onConflict
        });

        ctrl.schedule({ title: 'Shared', contentJson: makeDoc('Conflicting edit') });
        await vi.advanceTimersByTimeAsync(500);

        expect(ctrl.getStatus()).toBe('conflict');
        expect(onConflict).toHaveBeenCalledTimes(1);

        // 충돌 상태에서는 추가 자동 재시도나 저장이 발생하지 않음
        await vi.advanceTimersByTimeAsync(10_000);
        expect(saveFn).toHaveBeenCalledTimes(1);
    });

    it('flushes unversioned autosaved edits as an explicit snapshot on unload/switch', async () => {
        const calls: AutosaveRequestArgs[] = [];
        const saveFn = vi.fn(async (args: AutosaveRequestArgs): Promise<AutosaveResult> => {
            calls.push(args);
            return {
                revision: args.revision + (args.createVersionSnapshot ? 0 : 1),
                title: args.draft.title,
                contentJson: args.draft.contentJson,
                versionSnapshotCreated: args.createVersionSnapshot
            };
        });

        const ctrl = new DocumentAutosaveController({
            initialRevision: 1,
            initialDraft: { title: 'Doc', contentJson: makeDoc('') },
            debounceMs: 1000,
            saveFn
        });

        ctrl.schedule({ title: 'Doc', contentJson: makeDoc('Draft 1') });
        await vi.advanceTimersByTimeAsync(1000);
        expect(calls).toHaveLength(1);
        expect(calls[0]?.createVersionSnapshot).toBe(false);

        // 페이지 이탈/전환 시 미기록 버전 스냅샷 생성 + keepalive 플래그 전달
        await ctrl.flush({ forceSnapshot: true, keepalive: true });
        expect(calls).toHaveLength(2);
        expect(calls[1]?.createVersionSnapshot).toBe(true);
        expect(calls[1]?.keepalive).toBe(true);
    });
});
