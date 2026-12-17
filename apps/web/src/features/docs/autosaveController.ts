import type { ProseMirrorDoc } from '@consider/shared';

export type AutosaveStatus = 'saved' | 'unsaved' | 'saving' | 'error' | 'conflict';

export interface DocumentDraft {
    title: string;
    contentJson: ProseMirrorDoc;
}

export interface AutosaveResult {
    revision: number;
    title: string;
    contentJson: ProseMirrorDoc;
    versionSnapshotCreated?: boolean;
    latestVersionNumber?: number;
}

export interface AutosaveRequestArgs {
    draft: DocumentDraft;
    revision: number;
    createVersionSnapshot: boolean;
    keepalive: boolean;
}

export interface AutosaveControllerOptions {
    initialRevision: number;
    initialDraft: DocumentDraft;
    debounceMs?: number;
    retryBaseMs?: number;
    retryMaxMs?: number;
    saveFn: (args: AutosaveRequestArgs) => Promise<AutosaveResult>;
    isConflictError?: (error: unknown) => boolean;
    onStatusChange?: (status: AutosaveStatus, retryAttempt: number) => void;
    onSaved?: (result: AutosaveResult) => void;
    onConflict?: (error: unknown) => void;
}

export function makeDraftKey(draft: DocumentDraft): string {
    return JSON.stringify({ title: draft.title, contentJson: draft.contentJson });
}

function defaultIsConflictError(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        (error as { status?: unknown }).status === 409
    );
}

// 단일 비행(single-flight) 순차 큐 기반 자동 저장 컨트롤러
// - 1초 디바운스로 키 입력 폭주 방지
// - 저장 중 추가 편집은 큐에 합쳐 이전 응답 완료 후 최신 revision으로 순차 전송 (Race Condition 원천 차단)
// - 네트워크 오류 시 드래프트 유지 + 지수 백오프 자동 재시도 + 온라인 복구 즉시 재전송
export class DocumentAutosaveController {
    private revision: number;
    private lastSavedKey: string;
    private lastSavedDraft: DocumentDraft;
    private hasUnversionedChanges = false;
    private latestDraft: DocumentDraft | null = null;
    private status: AutosaveStatus = 'saved';
    private debounceMs: number;
    private readonly retryBaseMs: number;
    private readonly retryMaxMs: number;
    private readonly saveFn: (args: AutosaveRequestArgs) => Promise<AutosaveResult>;
    private readonly isConflictError: (error: unknown) => boolean;
    private readonly onStatusChange?: (status: AutosaveStatus, retryAttempt: number) => void;
    private readonly onSaved?: (result: AutosaveResult) => void;
    private readonly onConflict?: (error: unknown) => void;

    private debounceTimer: ReturnType<typeof setTimeout> | null = null;
    private retryTimer: ReturnType<typeof setTimeout> | null = null;
    private inFlight = false;
    private inFlightPromise: Promise<void> | null = null;
    private followUpImmediate = false;
    private pendingForceSnapshot = false;
    private pendingKeepalive = false;
    private retryAttempt = 0;
    private requestSeq = 0;
    private disposed = false;

    constructor(options: AutosaveControllerOptions) {
        this.revision = options.initialRevision;
        this.lastSavedDraft = options.initialDraft;
        this.lastSavedKey = makeDraftKey(options.initialDraft);
        this.debounceMs = options.debounceMs ?? 1000;
        this.retryBaseMs = options.retryBaseMs ?? 2000;
        this.retryMaxMs = options.retryMaxMs ?? 30_000;
        this.saveFn = options.saveFn;
        this.isConflictError = options.isConflictError ?? defaultIsConflictError;
        this.onStatusChange = options.onStatusChange;
        this.onSaved = options.onSaved;
        this.onConflict = options.onConflict;
    }

    setDebounceMs(ms: number): void {
        this.debounceMs = Math.max(100, ms);
    }

    getStatus(): AutosaveStatus {
        return this.status;
    }

    getRevision(): number {
        return this.revision;
    }

    getRetryAttempt(): number {
        return this.retryAttempt;
    }

    hasUnsavedChanges(): boolean {
        return (
            this.inFlight ||
            this.latestDraft !== null ||
            this.status === 'unsaved' ||
            this.status === 'saving' ||
            this.status === 'error'
        );
    }

    reset(revision: number, draft: DocumentDraft): void {
        this.clearTimers();
        this.revision = revision;
        this.lastSavedDraft = draft;
        this.lastSavedKey = makeDraftKey(draft);
        this.hasUnversionedChanges = false;
        this.latestDraft = null;
        this.followUpImmediate = false;
        this.pendingForceSnapshot = false;
        this.pendingKeepalive = false;
        this.retryAttempt = 0;
        this.requestSeq += 1;
        this.inFlight = false;
        this.inFlightPromise = null;
        this.setStatus('saved');
    }

    applyRemoteSaved(revision: number, draft: DocumentDraft, clearLocalDraft: boolean): void {
        if (this.disposed) return;
        this.revision = Math.max(this.revision, revision);
        this.lastSavedDraft = draft;
        this.lastSavedKey = makeDraftKey(draft);
        if (clearLocalDraft) {
            this.clearTimers();
            this.latestDraft = null;
            this.hasUnversionedChanges = false;
            this.retryAttempt = 0;
            if (!this.inFlight) {
                this.setStatus('saved');
            }
        }
    }

    schedule(draft: DocumentDraft): void {
        if (this.disposed || this.status === 'conflict') {
            return;
        }
        const key = makeDraftKey(draft);
        if (key === this.lastSavedKey && !this.inFlight) {
            this.clearTimers();
            this.latestDraft = null;
            this.retryAttempt = 0;
            this.setStatus('saved');
            return;
        }

        this.latestDraft = draft;
        this.clearRetryTimer();

        if (this.inFlight) {
            // 저장 중 들어온 편집은 최신 드래프트만 유지하고 현재 요청 종료 후 순차 저장
            return;
        }

        this.setStatus('unsaved');
        this.clearDebounceTimer();
        this.debounceTimer = setTimeout(() => {
            this.debounceTimer = null;
            void this.runSave(false, false);
        }, this.debounceMs);
    }

    async flush(opts?: { forceSnapshot?: boolean; keepalive?: boolean }): Promise<void> {
        if (this.disposed || this.status === 'conflict') {
            return;
        }
        const forceSnapshot = opts?.forceSnapshot ?? false;
        const keepalive = opts?.keepalive ?? false;

        this.clearTimers();

        if (this.inFlight) {
            this.followUpImmediate = true;
            if (forceSnapshot) this.pendingForceSnapshot = true;
            if (keepalive) this.pendingKeepalive = true;
            await this.inFlightPromise;
            return;
        }

        await this.runSave(forceSnapshot, keepalive);
    }

    retryNow(): Promise<void> {
        if (this.disposed || this.status === 'conflict') {
            return Promise.resolve();
        }
        if (!this.latestDraft) {
            return Promise.resolve();
        }
        this.clearTimers();
        if (this.inFlight) {
            this.followUpImmediate = true;
            return this.inFlightPromise ?? Promise.resolve();
        }
        return this.runSave(this.pendingForceSnapshot, false);
    }

    dispose(): void {
        this.disposed = true;
        this.clearTimers();
    }

    private setStatus(next: AutosaveStatus): void {
        if (this.status === next && next !== 'error') {
            return;
        }
        this.status = next;
        this.onStatusChange?.(next, this.retryAttempt);
    }

    private clearDebounceTimer(): void {
        if (this.debounceTimer !== null) {
            clearTimeout(this.debounceTimer);
            this.debounceTimer = null;
        }
    }

    private clearRetryTimer(): void {
        if (this.retryTimer !== null) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
    }

    private clearTimers(): void {
        this.clearDebounceTimer();
        this.clearRetryTimer();
    }

    private runSave(forceSnapshot: boolean, keepalive: boolean): Promise<void> {
        const draft =
            this.latestDraft ??
            (forceSnapshot && this.hasUnversionedChanges ? this.lastSavedDraft : null);
        if (!draft) {
            if (!forceSnapshot) {
                this.setStatus('saved');
            }
            return Promise.resolve();
        }

        const draftKey = makeDraftKey(draft);
        if (draftKey === this.lastSavedKey && !(forceSnapshot && this.hasUnversionedChanges)) {
            this.latestDraft = null;
            this.retryAttempt = 0;
            this.setStatus('saved');
            return Promise.resolve();
        }

        const prevSavedKey = this.lastSavedKey;
        const seq = ++this.requestSeq;
        this.inFlight = true;
        this.setStatus('saving');

        const promise = (async () => {
            try {
                const result = await this.saveFn({
                    draft,
                    revision: this.revision,
                    createVersionSnapshot: forceSnapshot,
                    keepalive
                });

                if (this.disposed || seq !== this.requestSeq) {
                    return;
                }

                this.revision = result.revision;
                this.lastSavedDraft = {
                    title: result.title,
                    contentJson: result.contentJson
                };
                this.lastSavedKey = makeDraftKey(this.lastSavedDraft);
                if (result.versionSnapshotCreated) {
                    this.hasUnversionedChanges = false;
                } else if (draftKey !== prevSavedKey) {
                    this.hasUnversionedChanges = true;
                }
                this.retryAttempt = 0;
                this.onSaved?.(result);

                // 전송 중 추가 수정이 없었다면 저장 완료 상태로 전환
                const currentLatestKey = this.latestDraft ? makeDraftKey(this.latestDraft) : null;
                if (currentLatestKey === draftKey || currentLatestKey === this.lastSavedKey) {
                    this.latestDraft = null;
                    this.inFlight = false;
                    this.inFlightPromise = null;
                    const followForce = this.pendingForceSnapshot && !forceSnapshot;
                    const followKeepalive = this.pendingKeepalive;
                    this.followUpImmediate = false;
                    this.pendingForceSnapshot = false;
                    this.pendingKeepalive = false;
                    if (followForce && !result.versionSnapshotCreated) {
                        this.latestDraft = {
                            title: result.title,
                            contentJson: result.contentJson
                        };
                        await this.runSave(true, followKeepalive);
                        return;
                    }
                    this.setStatus('saved');
                    return;
                }

                // 저장 도중 새 편집이 도착한 경우: 최신 revision으로 다음 저장 예약/즉시 실행
                const immediate = this.followUpImmediate;
                const nextForce = this.pendingForceSnapshot;
                const nextKeepalive = this.pendingKeepalive;
                this.inFlight = false;
                this.inFlightPromise = null;
                this.followUpImmediate = false;
                this.pendingForceSnapshot = false;
                this.pendingKeepalive = false;

                if (immediate) {
                    await this.runSave(nextForce, nextKeepalive);
                } else {
                    this.setStatus('unsaved');
                    this.clearDebounceTimer();
                    this.debounceTimer = setTimeout(() => {
                        this.debounceTimer = null;
                        void this.runSave(nextForce, false);
                    }, this.debounceMs);
                }
            } catch (error) {
                if (this.disposed || seq !== this.requestSeq) {
                    return;
                }
                this.inFlight = false;
                this.inFlightPromise = null;

                if (this.isConflictError(error)) {
                    this.clearTimers();
                    this.followUpImmediate = false;
                    this.pendingForceSnapshot = false;
                    this.pendingKeepalive = false;
                    this.setStatus('conflict');
                    this.onConflict?.(error);
                    return;
                }

                // 네트워크·일시적 서버 오류: 드래프트 보존 + 지수 백오프 자동 재시도
                this.retryAttempt += 1;
                this.setStatus('error');
                const delay = Math.min(
                    this.retryBaseMs * 2 ** (this.retryAttempt - 1),
                    this.retryMaxMs
                );
                this.clearRetryTimer();
                this.retryTimer = setTimeout(() => {
                    this.retryTimer = null;
                    void this.runSave(forceSnapshot || this.pendingForceSnapshot, false);
                }, delay);
            }
        })();

        this.inFlightPromise = promise;
        return promise;
    }
}
