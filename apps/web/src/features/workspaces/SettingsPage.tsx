import type {
    Locale,
    SessionUserDto,
    WorkspaceMemberDto,
    WorkspaceSummaryDto
} from '@consider/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Copy, KeyRound, Link2, RotateCcw, Trash2, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useI18n } from '../../i18n/index.js';
import { ApiClientError, apiRequest } from '../../lib/apiClient.js';
import { useUIStore } from '../../lib/useUIStore.js';

interface SettingsPageProps {
    user: SessionUserDto;
    workspace: WorkspaceSummaryDto | null;
    maxUploadMb: number;
    onMaxUploadMbChanged: (nextMb: number) => void;
    onProfileUpdated: (nextUser: SessionUserDto) => void;
    onWorkspaceReset: () => void;
    onFactoryReset: () => void;
}

const SettingsPage = ({
    user,
    workspace,
    maxUploadMb,
    onMaxUploadMbChanged,
    onProfileUpdated,
    onWorkspaceReset,
    onFactoryReset
}: SettingsPageProps) => {
    const { t, setLocale, formatDate } = useI18n();
    const {
        autosaveDebounceMs,
        setAutosaveDebounceMs,
        autosaveIntervalSec,
        setAutosaveIntervalSec
    } = useUIStore();
    const queryClient = useQueryClient();

    const isAdmin = workspace?.role === 'owner' || workspace?.role === 'admin';
    const [tab, setTab] = useState<'profile' | 'members' | 'reset'>('profile');

    // Profile form
    const [profileName, setProfileName] = useState(user.name);
    const [profileLocale, setProfileLocale] = useState<Locale>(user.locale);
    const [profileNotice, setProfileNotice] = useState<string | null>(null);

    // Password change form
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [pwNotice, setPwNotice] = useState<string | null>(null);
    const [pwError, setPwError] = useState<string | null>(null);

    // Admin create member form
    const [memberName, setMemberName] = useState('');
    const [memberEmail, setMemberEmail] = useState('');
    const [memberPassword, setMemberPassword] = useState('');
    const [memberRole, setMemberRole] = useState<'admin' | 'member'>('member');
    const [mustChange, setMustChange] = useState(true);
    const [memberError, setMemberError] = useState<string | null>(null);

    // Generated links
    const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
    const [inviteUrl, setInviteUrl] = useState<string | null>(null);
    const [copiedUrl, setCopiedUrl] = useState(false);
    const [resetNotice, setResetNotice] = useState<string | null>(null);

    // Admin reset forms
    const [wsConfirmName, setWsConfirmName] = useState('');
    const [wsResetPassword, setWsResetPassword] = useState('');
    const [wsResetError, setWsResetError] = useState<string | null>(null);
    const [wsResetSuccess, setWsResetSuccess] = useState<string | null>(null);
    const [wsResetting, setWsResetting] = useState(false);

    const [factoryConfirmPhrase, setFactoryConfirmPhrase] = useState('');
    const [factoryPassword, setFactoryPassword] = useState('');
    const [factoryError, setFactoryError] = useState<string | null>(null);
    const [factoryResetting, setFactoryResetting] = useState(false);
    const [uploadLimitNotice, setUploadLimitNotice] = useState<string | null>(null);

    const membersQuery = useQuery({
        queryKey: ['workspace-members', workspace?.id],
        queryFn: () =>
            apiRequest<WorkspaceMemberDto[]>(`/api/v1/workspaces/${workspace!.id}/members`),
        enabled: Boolean(workspace?.id) && tab === 'members'
    });

    const createMemberMutation = useMutation({
        mutationFn: () =>
            apiRequest<WorkspaceMemberDto>(
                `/api/v1/workspaces/${workspace!.id}/members/create-user`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        name: memberName,
                        email: memberEmail,
                        password: memberPassword,
                        role: memberRole,
                        mustChangePassword: mustChange
                    })
                }
            ),
        onSuccess: () => {
            setMemberName('');
            setMemberEmail('');
            setMemberPassword('');
            setMemberError(null);
            queryClient.invalidateQueries({ queryKey: ['workspace-members', workspace?.id] });
        },
        onError: (err) => {
            setMemberError(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        }
    });

    const removeMemberMutation = useMutation({
        mutationFn: (userId: string) =>
            apiRequest<{ ok: boolean }>(
                `/api/v1/workspaces/${workspace!.id}/members/${userId}`,
                { method: 'DELETE' }
            ),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['workspace-members', workspace?.id] });
        }
    });

    const handleSaveProfile = async (e: FormEvent) => {
        e.preventDefault();
        setProfileNotice(null);
        const res = await apiRequest<{ user: SessionUserDto }>('/api/v1/auth/me', {
            method: 'PATCH',
            body: JSON.stringify({ name: profileName, locale: profileLocale })
        });
        setLocale(profileLocale);
        onProfileUpdated(res.user);
        setProfileNotice(t('settings.profileSaved'));
    };

    const handleChangePassword = async (e: FormEvent) => {
        e.preventDefault();
        setPwNotice(null);
        setPwError(null);
        try {
            await apiRequest<{ ok: boolean }>('/api/v1/auth/change-password', {
                method: 'POST',
                body: JSON.stringify({ currentPassword, newPassword })
            });
            setCurrentPassword('');
            setNewPassword('');
            setPwNotice(t('auth.passwordUpdated'));
            onProfileUpdated({ ...user, mustChangePassword: false });
        } catch (err) {
            setPwError(err instanceof ApiClientError ? err.code : 'ERR_INTERNAL');
        }
    };

    const handleGenerateInvite = async () => {
        if (!workspace) {
            return;
        }
        const res = await apiRequest<{ url: string }>('/api/v1/auth/tokens', {
            method: 'POST',
            body: JSON.stringify({
                kind: 'invite',
                workspaceId: workspace.id,
                role: inviteRole,
                expiresInHours: 24 * 7
            })
        });
        setInviteUrl(res.url);
        setCopiedUrl(false);
    };

    const handleResetMemberPassword = async (targetUserId: string) => {
        if (!workspace) {
            return;
        }
        const res = await apiRequest<{ url: string }>('/api/v1/auth/tokens', {
            method: 'POST',
            body: JSON.stringify({
                kind: 'password_reset',
                workspaceId: workspace.id,
                targetUserId,
                expiresInHours: 24
            })
        });
        await navigator.clipboard?.writeText(res.url).catch(() => undefined);
        setResetNotice(`${t('settings.resetLinkGenerated')}: ${res.url}`);
    };

    const handleUpdateMaxUploadMb = async (nextMb: number) => {
        if (!isAdmin) return;
        setUploadLimitNotice(null);
        const res = await apiRequest<{ maxUploadMb: number }>('/api/v1/setup/settings', {
            method: 'PATCH',
            body: JSON.stringify({ maxUploadMb: nextMb })
        });
        onMaxUploadMbChanged(res.maxUploadMb);
        setUploadLimitNotice(t('settings.maxUploadSaved'));
    };

    const handleResetWorkspace = async (e: FormEvent) => {
        e.preventDefault();
        if (!workspace || !isAdmin) return;
        setWsResetError(null);
        setWsResetSuccess(null);
        setWsResetting(true);
        try {
            await apiRequest(`/api/v1/workspaces/${workspace.id}/reset`, {
                method: 'POST',
                body: JSON.stringify({
                    confirmName: wsConfirmName.trim(),
                    password: wsResetPassword
                })
            });
            setWsConfirmName('');
            setWsResetPassword('');
            setWsResetSuccess(t('settings.workspaceResetDone'));
            onWorkspaceReset();
        } catch (err) {
            if (err instanceof ApiClientError) {
                setWsResetError(err.code);
            } else {
                setWsResetError('ERR_INTERNAL');
            }
        } finally {
            setWsResetting(false);
        }
    };

    const handleFactoryReset = async (e: FormEvent) => {
        e.preventDefault();
        if (!isAdmin) return;
        setFactoryError(null);
        setFactoryResetting(true);
        try {
            await apiRequest('/api/v1/setup/factory-reset', {
                method: 'POST',
                body: JSON.stringify({
                    confirmPhrase: factoryConfirmPhrase.trim(),
                    password: factoryPassword
                })
            });
            onFactoryReset();
        } catch (err) {
            if (err instanceof ApiClientError) {
                setFactoryError(err.code);
            } else {
                setFactoryError('ERR_INTERNAL');
            }
        } finally {
            setFactoryResetting(false);
        }
    };

    const inputClass =
        'h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none';

    return (
        <div className="mx-auto max-w-[840px] px-6 py-8">
            <h1 className="text-[24px] font-medium text-[var(--text-primary)]">
                {t('settings.title')}
            </h1>

            <div className="mt-5 flex gap-1 border-b border-[var(--border-hairline)]">
                <button
                    type="button"
                    onClick={() => setTab('profile')}
                    className={`cursor-pointer border-b-2 px-3 py-2 text-[13px] ${
                        tab === 'profile'
                            ? 'border-[var(--accent)] font-medium text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {t('settings.profileTab')}
                </button>
                <button
                    type="button"
                    onClick={() => setTab('members')}
                    className={`cursor-pointer border-b-2 px-3 py-2 text-[13px] ${
                        tab === 'members'
                            ? 'border-[var(--accent)] font-medium text-[var(--text-primary)]'
                            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                >
                    {t('settings.membersTab')}
                </button>
                {isAdmin ? (
                    <button
                        type="button"
                        onClick={() => setTab('reset')}
                        className={`cursor-pointer border-b-2 px-3 py-2 text-[13px] ${
                            tab === 'reset'
                                ? 'border-[var(--negative)] font-medium text-[var(--negative)]'
                                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                    >
                        {t('settings.resetTab')}
                    </button>
                ) : null}
            </div>

            {tab === 'profile' ? (
                <div className="mt-6 flex flex-col gap-6">
                    <form
                        onSubmit={handleSaveProfile}
                        className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                    >
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="prof-name"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('auth.name')}
                                </label>
                                <input
                                    id="prof-name"
                                    required
                                    value={profileName}
                                    onChange={(e) => setProfileName(e.target.value)}
                                    className={inputClass}
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="prof-locale"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('common.language')}
                                </label>
                                <select
                                    id="prof-locale"
                                    value={profileLocale}
                                    onChange={(e) => setProfileLocale(e.target.value as Locale)}
                                    className={inputClass}
                                >
                                    <option value="en">English</option>
                                    <option value="ko">한국어</option>
                                </select>
                            </div>
                        </div>

                        <div className="mt-4 flex items-center justify-between">
                            <span className="text-[13px] text-[var(--positive)]">
                                {profileNotice ?? ''}
                            </span>
                            <button
                                type="submit"
                                className="h-9 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90"
                            >
                                {t('common.save')}
                            </button>
                        </div>
                    </form>

                    <div className="flex flex-col gap-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                        <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                                    {t('settings.autosaveDebounceLabel')}
                                </h2>
                                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                                    {t('settings.autosaveDebounceDesc')}
                                </p>
                            </div>
                            <select
                                aria-label={t('settings.autosaveDebounceLabel')}
                                value={autosaveDebounceMs}
                                onChange={(e) => setAutosaveDebounceMs(Number(e.target.value))}
                                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                            >
                                <option value={500}>{t('settings.debounce500ms')}</option>
                                <option value={1000}>{t('settings.debounce1000ms')}</option>
                                <option value={2000}>{t('settings.debounce2000ms')}</option>
                                <option value={3000}>{t('settings.debounce3000ms')}</option>
                            </select>
                        </div>

                        <div className="border-t border-[var(--border-hairline)] pt-4">
                            <div className="flex flex-wrap items-center justify-between gap-4">
                                <div>
                                    <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                                        {t('settings.autosaveLabel')}
                                    </h2>
                                    <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                                        {t('settings.autosaveDesc')}
                                    </p>
                                </div>
                                <select
                                    aria-label={t('settings.autosaveLabel')}
                                    value={autosaveIntervalSec}
                                    onChange={(e) => setAutosaveIntervalSec(Number(e.target.value))}
                                    className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                                >
                                    <option value={15}>{t('settings.autosave15s')}</option>
                                    <option value={30}>{t('settings.autosave30s')}</option>
                                    <option value={60}>{t('settings.autosave60s')}</option>
                                    <option value={120}>{t('settings.autosave120s')}</option>
                                    <option value={300}>{t('settings.autosave300s')}</option>
                                </select>
                            </div>
                        </div>

                        {isAdmin ? (
                            <div className="border-t border-[var(--border-hairline)] pt-4">
                                <div className="flex flex-wrap items-center justify-between gap-4">
                                    <div>
                                        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                                            {t('settings.maxUploadLabel')}
                                        </h2>
                                        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                                            {t('settings.maxUploadDesc')}
                                        </p>
                                        {uploadLimitNotice ? (
                                            <p className="mt-1 text-[12px] text-[var(--positive)]">
                                                {uploadLimitNotice}
                                            </p>
                                        ) : null}
                                    </div>
                                    <select
                                        aria-label={t('settings.maxUploadLabel')}
                                        value={maxUploadMb}
                                        onChange={(e) =>
                                            void handleUpdateMaxUploadMb(Number(e.target.value))
                                        }
                                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                                    >
                                        <option value={2}>2 MB</option>
                                        <option value={5}>5 MB</option>
                                        <option value={10}>10 MB</option>
                                        <option value={20}>20 MB</option>
                                        <option value={50}>50 MB</option>
                                        <option value={100}>100 MB</option>
                                    </select>
                                </div>
                            </div>
                        ) : null}
                    </div>

                    <form
                        onSubmit={handleChangePassword}
                        className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                    >
                        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                            {t('auth.changePassword')}
                        </h2>
                        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="cur-pw"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('auth.currentPassword')}
                                </label>
                                <input
                                    id="cur-pw"
                                    type="password"
                                    required
                                    value={currentPassword}
                                    onChange={(e) => setCurrentPassword(e.target.value)}
                                    className={inputClass}
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="new-pw"
                                    className="text-[13px] text-[var(--text-secondary)]"
                                >
                                    {t('auth.newPassword')}
                                </label>
                                <input
                                    id="new-pw"
                                    type="password"
                                    minLength={8}
                                    required
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    className={inputClass}
                                />
                            </div>
                        </div>

                        {pwError ? (
                            <p className="mt-3 text-[13px] text-[var(--negative)]">
                                {t(`errors.${pwError}`)}
                            </p>
                        ) : null}

                        <div className="mt-4 flex items-center justify-between">
                            <span className="text-[13px] text-[var(--positive)]">
                                {pwNotice ?? ''}
                            </span>
                            <button
                                type="submit"
                                className="h-9 cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] px-4 text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90"
                            >
                                {t('auth.changePassword')}
                            </button>
                        </div>
                    </form>
                </div>
            ) : tab === 'members' ? (
                <div className="mt-6 flex flex-col gap-6">
                    {isAdmin ? (
                        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    createMemberMutation.mutate();
                                }}
                                className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                            >
                                <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                                    <UserPlus size={16} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                                    {t('settings.createUserTitle')}
                                </div>
                                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                                    {t('settings.createUserDesc')}
                                </p>

                                <div className="mt-4 flex flex-col gap-3">
                                    <input
                                        required
                                        placeholder={t('auth.name')}
                                        value={memberName}
                                        onChange={(e) => setMemberName(e.target.value)}
                                        className={inputClass}
                                    />
                                    <input
                                        type="email"
                                        required
                                        placeholder={t('auth.email')}
                                        value={memberEmail}
                                        onChange={(e) => setMemberEmail(e.target.value)}
                                        className={inputClass}
                                    />
                                    <input
                                        type="password"
                                        minLength={8}
                                        required
                                        placeholder={t('settings.initialPassword')}
                                        value={memberPassword}
                                        onChange={(e) => setMemberPassword(e.target.value)}
                                        className={inputClass}
                                    />
                                    <select
                                        value={memberRole}
                                        onChange={(e) =>
                                            setMemberRole(e.target.value as 'admin' | 'member')
                                        }
                                        className={inputClass}
                                    >
                                        <option value="member">{t('settings.roleMember')}</option>
                                        <option value="admin">{t('settings.roleAdmin')}</option>
                                    </select>
                                    <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                                        <input
                                            type="checkbox"
                                            checked={mustChange}
                                            onChange={(e) => setMustChange(e.target.checked)}
                                        />
                                        {t('settings.requirePasswordChange')}
                                    </label>
                                </div>

                                {memberError ? (
                                    <p className="mt-3 text-[12px] text-[var(--negative)]">
                                        {t(`errors.${memberError}`)}
                                    </p>
                                ) : null}

                                <button
                                    type="submit"
                                    disabled={createMemberMutation.isPending}
                                    className="mt-4 h-9 w-full cursor-pointer rounded-[8px] bg-[var(--btn-primary-bg)] text-[13px] font-medium text-[var(--btn-primary-fg)] hover:opacity-90 disabled:opacity-50"
                                >
                                    {t('common.create')}
                                </button>
                            </form>

                            <div className="flex flex-col justify-between rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                                <div>
                                    <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                                        <Link2 size={16} strokeWidth={1.5} className="text-[var(--text-muted)]" />
                                        {t('settings.inviteLinkTitle')}
                                    </div>
                                    <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                                        {t('settings.inviteLinkDesc')}
                                    </p>

                                    <div className="mt-4 flex flex-col gap-3">
                                        <select
                                            value={inviteRole}
                                            onChange={(e) =>
                                                setInviteRole(e.target.value as 'admin' | 'member')
                                            }
                                            className={inputClass}
                                        >
                                            <option value="member">{t('settings.roleMember')}</option>
                                            <option value="admin">{t('settings.roleAdmin')}</option>
                                        </select>

                                        {inviteUrl ? (
                                            <div className="flex items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-2">
                                                <span className="font-mono-tabular flex-1 truncate text-[12px] text-[var(--text-secondary)]">
                                                    {inviteUrl}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        navigator.clipboard?.writeText(inviteUrl);
                                                        setCopiedUrl(true);
                                                    }}
                                                    className="flex cursor-pointer items-center gap-1 text-[12px] text-[var(--accent)]"
                                                >
                                                    <Copy size={14} strokeWidth={1.5} />
                                                    {copiedUrl ? t('common.copied') : t('common.copy')}
                                                </button>
                                            </div>
                                        ) : null}
                                    </div>
                                </div>

                                <button
                                    type="button"
                                    onClick={handleGenerateInvite}
                                    className="mt-4 h-9 w-full cursor-pointer rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[13px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                                >
                                    {t('settings.generateInvite')}
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {resetNotice ? (
                        <div className="rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2.5 text-[12px] text-[var(--text-secondary)] break-all">
                            {resetNotice}
                        </div>
                    ) : null}

                    <div className="overflow-hidden rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                        <div className="border-b border-[var(--border-hairline)] px-4 py-3 text-[13px] font-medium text-[var(--text-primary)]">
                            {t('settings.membersTitle')}
                        </div>
                        <div className="divide-y divide-[var(--border-hairline)]">
                            {(membersQuery.data ?? []).map((member) => (
                                <div
                                    key={member.userId}
                                    className="flex items-center justify-between gap-4 px-4 py-3"
                                >
                                    <div className="min-w-0">
                                        <div className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                                            {member.name}
                                        </div>
                                        <div className="truncate text-[12px] text-[var(--text-muted)]">
                                            {member.email} · {formatDate(member.joinedAt)}
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <span className="font-mono-tabular rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                                            {member.role}
                                        </span>
                                        {isAdmin && member.role !== 'owner' ? (
                                            <>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        handleResetMemberPassword(member.userId)
                                                    }
                                                    title={t('settings.resetLink')}
                                                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                                                >
                                                    <KeyRound size={15} strokeWidth={1.5} />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        removeMemberMutation.mutate(member.userId)
                                                    }
                                                    title={t('common.remove')}
                                                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-raised)] hover:text-[var(--negative)]"
                                                >
                                                    <Trash2 size={15} strokeWidth={1.5} />
                                                </button>
                                            </>
                                        ) : null}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            ) : isAdmin ? (
                <div className="mt-6 flex flex-col gap-6">
                    {/* 워크스페이스 데이터 초기화 */}
                    <form
                        onSubmit={handleResetWorkspace}
                        className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                    >
                        <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                            <RotateCcw
                                size={16}
                                strokeWidth={1.5}
                                className="text-[var(--negative)]"
                            />
                            {t('settings.workspaceResetTitle')}
                        </div>
                        <p className="mt-1.5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
                            {t('settings.workspaceResetDesc')}
                        </p>

                        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="ws-reset-name"
                                    className="text-[12px] text-[var(--text-secondary)]"
                                >
                                    {t('settings.workspaceResetConfirmLabel').replace(
                                        '{name}',
                                        workspace?.name ?? ''
                                    )}
                                </label>
                                <input
                                    id="ws-reset-name"
                                    required
                                    value={wsConfirmName}
                                    onChange={(e) => setWsConfirmName(e.target.value)}
                                    placeholder={workspace?.name ?? ''}
                                    className={inputClass}
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="ws-reset-pw"
                                    className="text-[12px] text-[var(--text-secondary)]"
                                >
                                    {t('settings.adminPasswordConfirm')}
                                </label>
                                <input
                                    id="ws-reset-pw"
                                    type="password"
                                    required
                                    value={wsResetPassword}
                                    onChange={(e) => setWsResetPassword(e.target.value)}
                                    className={inputClass}
                                />
                            </div>
                        </div>

                        {wsResetError ? (
                            <p className="mt-3 text-[12px] text-[var(--negative)]">
                                {t(`errors.${wsResetError}`)}
                            </p>
                        ) : null}

                        <div className="mt-4 flex items-center justify-between gap-3">
                            <span className="text-[12px] text-[var(--positive)]">
                                {wsResetSuccess ?? ''}
                            </span>
                            <button
                                type="submit"
                                disabled={
                                    wsResetting ||
                                    !workspace ||
                                    wsConfirmName.trim() !== workspace.name.trim() ||
                                    !wsResetPassword
                                }
                                className="h-9 cursor-pointer rounded-[8px] border border-[var(--negative)]/40 bg-[var(--negative)]/12 px-4 text-[13px] font-medium text-[var(--negative)] hover:bg-[var(--negative)]/20 disabled:cursor-default disabled:opacity-45"
                            >
                                {wsResetting
                                    ? t('settings.resetting')
                                    : t('settings.workspaceResetBtn')}
                            </button>
                        </div>
                    </form>

                    {/* 인스턴스 완전 초기화 */}
                    <form
                        onSubmit={handleFactoryReset}
                        className="rounded-[12px] border border-[var(--negative)]/35 bg-[var(--negative)]/5 p-5"
                    >
                        <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--negative)]">
                            <AlertTriangle size={16} strokeWidth={1.6} />
                            {t('settings.factoryResetTitle')}
                        </div>
                        <p className="mt-1.5 text-[13px] leading-[1.55] text-[var(--text-secondary)]">
                            {t('settings.factoryResetDesc')}
                        </p>

                        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="factory-reset-phrase"
                                    className="text-[12px] text-[var(--text-secondary)]"
                                >
                                    {t('settings.factoryResetConfirmLabel')}
                                </label>
                                <input
                                    id="factory-reset-phrase"
                                    required
                                    value={factoryConfirmPhrase}
                                    onChange={(e) => setFactoryConfirmPhrase(e.target.value)}
                                    placeholder="RESET"
                                    className={inputClass}
                                />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <label
                                    htmlFor="factory-reset-pw"
                                    className="text-[12px] text-[var(--text-secondary)]"
                                >
                                    {t('settings.adminPasswordConfirm')}
                                </label>
                                <input
                                    id="factory-reset-pw"
                                    type="password"
                                    required
                                    value={factoryPassword}
                                    onChange={(e) => setFactoryPassword(e.target.value)}
                                    className={inputClass}
                                />
                            </div>
                        </div>

                        {factoryError ? (
                            <p className="mt-3 text-[12px] text-[var(--negative)]">
                                {t(`errors.${factoryError}`)}
                            </p>
                        ) : null}

                        <div className="mt-4 flex justify-end">
                            <button
                                type="submit"
                                disabled={
                                    factoryResetting ||
                                    factoryConfirmPhrase.trim() !== 'RESET' ||
                                    !factoryPassword
                                }
                                className="h-9 cursor-pointer rounded-[8px] bg-[var(--negative)] px-4 text-[13px] font-medium text-white hover:opacity-90 disabled:cursor-default disabled:opacity-45"
                            >
                                {factoryResetting
                                    ? t('settings.resetting')
                                    : t('settings.factoryResetBtn')}
                            </button>
                        </div>
                    </form>
                </div>
            ) : null}
        </div>
    );
};

export default SettingsPage;
