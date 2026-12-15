import type { Locale, SessionUserDto, WorkspaceSummaryDto } from '@consider/shared';
import { Globe, Moon, Sun } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import ConsiderMark from '../../components/ui/ConsiderMark.js';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';

interface SetupPageProps {
    onCompleted: (data: { user: SessionUserDto; workspace: WorkspaceSummaryDto }) => void;
}

const SetupPage = ({ onCompleted }: SetupPageProps) => {
    const { t, locale, setLocale } = useI18n();
    const { theme, toggleTheme } = useUIStore();

    const [step, setStep] = useState<1 | 2>(1);
    const [instanceName, setInstanceName] = useState('Consider');
    const [defaultLocale, setDefaultLocale] = useState<Locale>(locale);
    const [workspaceName, setWorkspaceName] = useState('Engineering');
    const [issuePrefix, setIssuePrefix] = useState('CON');
    const [adminName, setAdminName] = useState('');
    const [adminEmail, setAdminEmail] = useState('');
    const [adminPassword, setAdminPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [errorCode, setErrorCode] = useState<string | null>(null);

    const handleLocaleChange = (next: Locale) => {
        setDefaultLocale(next);
        setLocale(next);
    };

    const handleSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (step === 1) {
            setStep(2);
            return;
        }

        setErrorCode(null);
        setSubmitting(true);
        try {
            const res = await apiRequest<{
                user: SessionUserDto;
                workspace: WorkspaceSummaryDto;
            }>('/api/v1/setup/init', {
                method: 'POST',
                body: JSON.stringify({
                    instanceName,
                    defaultLocale,
                    workspaceName,
                    issuePrefix: issuePrefix.toUpperCase(),
                    adminName,
                    adminEmail,
                    adminPassword
                })
            });
            onCompleted(res);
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
            <div className="mb-6 flex w-full max-w-[440px] items-center justify-between">
                <div className="flex items-center gap-2">
                    <ConsiderMark size={20} className="text-[var(--text-primary)]" />
                    <span className="text-[16px] font-medium text-[var(--text-primary)]">
                        {t('common.appName')}
                    </span>
                </div>
                <div className="flex items-center gap-1">
                    <button
                        type="button"
                        onClick={() => handleLocaleChange(locale === 'en' ? 'ko' : 'en')}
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

            <div className="w-full max-w-[440px] rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
                <div className="mb-5">
                    <h1 className="text-[20px] font-medium text-[var(--text-primary)]">
                        {t('setup.title')}
                    </h1>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                        {t('setup.subtitle')}
                    </p>
                </div>

                <div className="mb-6 grid grid-cols-2 gap-2">
                    <button
                        type="button"
                        onClick={() => setStep(1)}
                        className={`flex h-8 cursor-pointer items-center justify-center gap-2 rounded-[8px] border text-[13px] ${
                            step === 1
                                ? 'border-[var(--border-strong)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                        }`}
                    >
                        <span className="font-mono-tabular text-[12px]">1</span>
                        {t('setup.stepWorkspace')}
                    </button>
                    <button
                        type="button"
                        onClick={() => setStep(2)}
                        className={`flex h-8 cursor-pointer items-center justify-center gap-2 rounded-[8px] border text-[13px] ${
                            step === 2
                                ? 'border-[var(--border-strong)] bg-[var(--bg-raised)] font-medium text-[var(--text-primary)]'
                                : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
                        }`}
                    >
                        <span className="font-mono-tabular text-[12px]">2</span>
                        {t('setup.stepOwner')}
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    {step === 1 ? (
                        <>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-instance"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.instanceName')}
                                </label>
                                <input
                                    id="setup-instance"
                                    required
                                    value={instanceName}
                                    onChange={(e) => setInstanceName(e.target.value)}
                                    className={inputClass}
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-locale"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.defaultLocale')}
                                </label>
                                <select
                                    id="setup-locale"
                                    value={defaultLocale}
                                    onChange={(e) => handleLocaleChange(e.target.value as Locale)}
                                    className={inputClass}
                                >
                                    <option value="en">English</option>
                                    <option value="ko">한국어</option>
                                </select>
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-workspace"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.workspaceName')}
                                </label>
                                <input
                                    id="setup-workspace"
                                    required
                                    value={workspaceName}
                                    onChange={(e) => setWorkspaceName(e.target.value)}
                                    className={inputClass}
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-prefix"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.issuePrefix')}
                                </label>
                                <input
                                    id="setup-prefix"
                                    required
                                    maxLength={8}
                                    value={issuePrefix}
                                    onChange={(e) => setIssuePrefix(e.target.value.toUpperCase())}
                                    className={`${inputClass} font-mono-tabular uppercase`}
                                />
                                <span className="text-[12px] text-[var(--text-muted)]">
                                    {t('setup.issuePrefixHint')}
                                </span>
                            </div>
                        </>
                    ) : (
                        <>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-owner-name"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.ownerName')}
                                </label>
                                <input
                                    id="setup-owner-name"
                                    required
                                    value={adminName}
                                    onChange={(e) => setAdminName(e.target.value)}
                                    className={inputClass}
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-owner-email"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.ownerEmail')}
                                </label>
                                <input
                                    id="setup-owner-email"
                                    type="email"
                                    required
                                    value={adminEmail}
                                    onChange={(e) => setAdminEmail(e.target.value)}
                                    className={inputClass}
                                />
                            </div>

                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="setup-owner-password"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('setup.ownerPassword')}
                                </label>
                                <input
                                    id="setup-owner-password"
                                    type="password"
                                    required
                                    minLength={8}
                                    value={adminPassword}
                                    onChange={(e) => setAdminPassword(e.target.value)}
                                    className={inputClass}
                                />
                                <span className="text-[12px] text-[var(--text-muted)]">
                                    {t('setup.passwordHint')}
                                </span>
                            </div>
                        </>
                    )}

                    {errorCode ? (
                        <div className="rounded-[8px] border border-[var(--negative)]/40 bg-[var(--negative)]/10 px-3 py-2 text-[13px] text-[var(--negative)]">
                            {t(`errors.${errorCode}`)}
                        </div>
                    ) : null}

                    <div className="mt-2 flex items-center justify-end gap-2">
                        {step === 2 ? (
                            <button
                                type="button"
                                onClick={() => setStep(1)}
                                className="h-9 cursor-pointer rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 text-[13px] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                            >
                                {t('common.back')}
                            </button>
                        ) : null}
                        <button
                            type="submit"
                            disabled={submitting}
                            className="h-9 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                        >
                            {step === 1 ? t('common.continue') : t('setup.submit')}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default SetupPage;
