import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';

const ResetPasswordPage = () => {
    const { token = '' } = useParams();
    const { t } = useI18n();

    const [newPassword, setNewPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [done, setDone] = useState(false);
    const [errorCode, setErrorCode] = useState<string | null>(null);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setErrorCode(null);
        setSubmitting(true);
        try {
            await apiRequest<{ ok: boolean }>('/api/v1/auth/reset-password', {
                method: 'POST',
                body: JSON.stringify({ token, newPassword })
            });
            setDone(true);
        } catch (err) {
            setErrorCode(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="flex min-h-full items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
            <div className="w-full max-w-[380px] rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                    {t('auth.resetTitle')}
                </h1>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    {t('auth.resetSubtitle')}
                </p>

                {done ? (
                    <div className="mt-5 flex flex-col gap-4">
                        <div className="rounded-[8px] border border-[var(--positive)]/40 bg-[var(--positive)]/10 px-3 py-2 text-[13px] text-[var(--positive)]">
                            {t('auth.resetSuccess')}
                        </div>
                        <Link
                            to="/login"
                            className="flex h-9 items-center justify-center rounded-[8px] bg-[var(--btn-primary-bg)] text-[13px] font-medium text-[var(--btn-primary-fg)]"
                        >
                            {t('auth.signIn')}
                        </Link>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="reset-pw" className="text-[13px] text-[var(--text-secondary)]">
                                {t('auth.newPassword')}
                            </label>
                            <input
                                id="reset-pw"
                                type="password"
                                minLength={8}
                                required
                                value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            />
                        </div>

                        {errorCode ? (
                            <div className="rounded-[8px] border border-[var(--negative)]/40 bg-[var(--negative)]/10 px-3 py-2 text-[13px] text-[var(--negative)]">
                                {t(`errors.${errorCode}`)}
                            </div>
                        ) : null}

                        <button
                            type="submit"
                            disabled={submitting}
                            className="h-9 w-full cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                        >
                            {t('auth.resetSubmit')}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
};

export default ResetPasswordPage;
