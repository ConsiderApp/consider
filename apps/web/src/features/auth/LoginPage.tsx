import type { SessionUserDto, WorkspaceSummaryDto } from '@consider/shared';
import { Globe, Moon, Sun } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import ConsiderMark from '../../components/ui/ConsiderMark.js';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';

interface LoginPageProps {
    instanceName: string;
    onAuthenticated: (data: { user: SessionUserDto; workspaces: WorkspaceSummaryDto[] }) => void;
}

const LoginPage = ({ instanceName, onAuthenticated }: LoginPageProps) => {
    const { t, locale, setLocale } = useI18n();
    const { theme, toggleTheme } = useUIStore();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorCode, setErrorCode] = useState<string | null>(null);

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setErrorCode(null);
        setSubmitting(true);
        try {
            const data = await apiRequest<{
                user: SessionUserDto;
                workspaces: WorkspaceSummaryDto[];
            }>('/api/v1/auth/login', {
                method: 'POST',
                body: JSON.stringify({ email, password })
            });
            onAuthenticated(data);
        } catch (err) {
            setErrorCode(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        } finally {
            setSubmitting(false);
        }
    };

    const inputClass =
        'h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div className="flex min-h-full flex-col items-center justify-center bg-[var(--bg-canvas)] px-4 py-12">
            <div className="mb-6 flex w-full max-w-[380px] items-center justify-between">
                <div className="flex items-center gap-2">
                    <ConsiderMark size={20} className="text-[var(--text-primary)]" />
                    <span className="text-[16px] font-medium text-[var(--text-primary)]">
                        {instanceName}
                    </span>
                </div>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => setLocale(locale === 'en' ? 'ko' : 'en')}
                        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]"
                    >
                        <Globe size={16} strokeWidth={1.5} />
                        <span className="font-mono-tabular uppercase">{locale}</span>
                    </button>
                    <button
                        type="button"
                        onClick={toggleTheme}
                        aria-label={theme === 'dark' ? t('common.lightMode') : t('common.darkMode')}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-raised)]"
                    >
                        {theme === 'dark' ? (
                            <Sun size={16} strokeWidth={1.5} />
                        ) : (
                            <Moon size={16} strokeWidth={1.5} />
                        )}
                    </button>
                </div>
            </div>

            <div className="w-full max-w-[380px] rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                    {t('auth.signInTitle')}
                </h1>
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    {t('auth.signInSubtitle')}
                </p>

                <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                        <label htmlFor="login-email" className="text-[13px] text-[var(--text-secondary)]">
                            {t('auth.email')}
                        </label>
                        <input
                            id="login-email"
                            type="email"
                            autoComplete="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className={inputClass}
                        />
                    </div>

                    <div className="flex flex-col gap-1.5">
                        <label htmlFor="login-password" className="text-[13px] text-[var(--text-secondary)]">
                            {t('auth.password')}
                        </label>
                        <input
                            id="login-password"
                            type="password"
                            autoComplete="current-password"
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
                        className="mt-1 h-9 w-full cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                    >
                        {t('auth.signIn')}
                    </button>
                </form>
            </div>
        </div>
    );
};

export default LoginPage;
