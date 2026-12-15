import { ERROR_CODES, type ApiError, type ApiSuccess, type ErrorCode } from '@consider/shared';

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
            ...(init?.headers ?? {})
        }
    });

    const payload = (await res.json().catch(() => null)) as ApiSuccess<T> | ApiError | null;

    if (!res.ok) {
        const code =
            payload && 'error' in payload ? payload.error.code : ERROR_CODES.INTERNAL;
        const details = payload && 'error' in payload ? payload.error.details : undefined;
        throw new ApiClientError(code, res.status, details);
    }

    if (!payload || !('data' in payload)) {
        throw new ApiClientError(ERROR_CODES.INTERNAL, res.status);
    }

    return payload.data;
}
