import { ERROR_CODES, type ApiError, type ApiSuccess, type ErrorCode } from '@consider/shared';
import { TAB_CLIENT_ID } from './workspaceEvents.js';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
    unauthorizedHandler = handler;
}

export class ApiClientError extends Error {
    readonly code: ErrorCode;
    readonly status: number;
    readonly details?: Record<string, unknown>;

    constructor(code: ErrorCode, status: number, details?: Record<string, unknown>) {
        super(code);
        this.code = code;
        this.status = status;
        this.details = details;
    }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(path, {
        ...init,
        credentials: 'include',
        headers: {
            'Content-Type': 'application/json',
            'X-Client-Id': TAB_CLIENT_ID,
            ...(init?.headers ?? {})
        }
    });

    const payload = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiError | null;

    if (!res.ok) {
        const code =
            payload && 'error' in payload ? payload.error.code : ERROR_CODES.INTERNAL;
        const details = payload && 'error' in payload ? payload.error.details : undefined;
        // 세션 폐기(멤버 삭제·비밀번호 변경 등) 시 즉시 로그인 화면으로 전환 (비밀번호 확인 실패는 제외)
        if (
            res.status === 401 &&
            code === ERROR_CODES.UNAUTHORIZED &&
            unauthorizedHandler &&
            !path.startsWith('/api/v1/auth/login') &&
            !path.startsWith('/api/v1/auth/me')
        ) {
            unauthorizedHandler();
        }
        throw new ApiClientError(code, res.status, details);
    }

    if (!payload || !('data' in payload)) {
        throw new ApiClientError(ERROR_CODES.INTERNAL, res.status);
    }

    return payload.data;
}
