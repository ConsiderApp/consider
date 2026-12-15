import type { SessionUserDto, WorkspaceSummaryDto } from '@consider/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';

interface InviteAcceptPageProps {
    onAuthenticated: (data: { user: SessionUserDto; workspaces: WorkspaceSummaryDto[] }) => void;
}

const InviteAcceptPage = ({ onAuthenticated }: InviteAcceptPageProps) => {
    const { token = '' } = useParams();
    const { t } = useI18n();
    const navigate = useNavigate();

    const [workspaceName, setWorkspaceName] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorCode, setErrorCode] = useState<string | null>(null);

    useEffect(() => {
        apiRequest<{ kind: string; workspaceName: string | null }>(`/api/v1/auth/tokens/${token}`)
            .then((info) => {
                if (info.kind !== 'invite') {
                    setErrorCode('ERR_TOKEN_INVALID_OR_EXPIRED');
                } else {
                    setWorkspaceName(info.workspaceName);
                }
            })
            .catch((err) => {
                setErrorCode(err instanceof ApiClientError ? err.code : 'ERR_TOKEN_INVALID_OR_EXPIRED');
            })
            .finally(() => setLoading(false));
    }, [token]);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setErrorCode(null);
        setSubmitting(true);
        try {
            const data = await apiRequest<{
                user: SessionUserDto;
                workspaces: WorkspaceSummaryDto[];
            }>('/api/v1/auth/accept-invite', {
                method: 'POST',
                body: JSON.stringify({ token, name, email, password })
            });
            onAuthenticated(data);
            navigate('/documents', { replace: true });
        } catch (err) {
            setErrorCode(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        } finally {
            setSubmitting(false);
        }
    };

    const inputClass =
        'h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div className="flex min-h-full items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
            <div className="w-full max-w-[380px] rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                    {workspaceName ? `${t('auth.inviteTitle')} · ${workspaceName}` : t('auth.inviteTitle')}
                </h1>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    {t('auth.inviteSubtitle')}
                </p>

                {loading ? (
                    <p className="mt-5 text-[13px] text-[var(--text-muted)]">{t('common.loading')}</p>
                ) : (
                    <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="inv-name" className="text-[13px] text-[var(--text-secondary)]">
                                {t('auth.name')}
                            </label>
                            <input
                                id="inv-name"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                className={inputClass}
                            />
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="inv-email" className="text-[13px] text-[var(--text-secondary)]">
                                {t('auth.email')}
                            </label>
                            <input
                                id="inv-email"
                                type="email"
                                required
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className={inputClass}
                            />
                        </div>
                        <div className="flex flex-col gap-1.5">
                            <label htmlFor="inv-pw" className="text-[13px] text-[var(--text-secondary)]">
                                {t('auth.password')}
                            </label>
                            <input
                                id="inv-pw"
                                type="password"
                                minLength={8}
                                required
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                className={inputClass}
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
                            {t('auth.acceptInvite')}
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
};

export default InviteAcceptPage;
