import { LOCALES, type Locale } from '@consider/shared';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import en from './locales/en.json';
import ko from './locales/ko.json';

type Dictionary = typeof en;

const dictionaries: Record<Locale, Dictionary> = { en, ko };
const STORAGE_KEY = 'consider_locale';

function resolveInitialLocale(): Locale {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && (LOCALES as readonly string[]).includes(stored)) {
        return stored as Locale;
    }
    const nav = navigator.language.toLowerCase();
    return nav.startsWith('ko') ? 'ko' : 'en';
}

function getNestedValue(obj: unknown, path: string): string | undefined {
    let cur = obj;
    for (const part of path.split('.')) {
        if (!cur || typeof cur !== 'object' || !(part in cur)) {
            return undefined;
        }
        cur = (cur as Record<string, unknown>)[part];
    }
    return typeof cur === 'string' ? cur : undefined;
}

interface I18nContextValue {
    locale: Locale;
    setLocale: (next: Locale) => void;
    t: (key: string) => string;
    formatDate: (iso: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

interface I18nProviderProps {
    children: ReactNode;
}

export const I18nProvider = ({ children }: I18nProviderProps) => {
    const [locale, setLocaleState] = useState<Locale>(resolveInitialLocale);

    useEffect(() => {
        document.documentElement.lang = locale;
    }, [locale]);

    const setLocale = useCallback((next: Locale) => {
        setLocaleState(next);
        localStorage.setItem(STORAGE_KEY, next);
    }, []);

    const t = useCallback(
        (key: string) => {
            return (
                getNestedValue(dictionaries[locale], key) ??
                getNestedValue(dictionaries.en, key) ??
                key
            );
        },
        [locale]
    );

    const formatDate = useCallback(
        (iso: string) => {
            return new Intl.DateTimeFormat(locale, {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
            }).format(new Date(iso));
        },
        [locale]
    );

    return (
        <I18nContext.Provider value={{ locale, setLocale, t, formatDate }}>
            {children}
        </I18nContext.Provider>
    );
};

export function useI18n(): I18nContextValue {
    const ctx = useContext(I18nContext);
    if (!ctx) {
        throw new Error('useI18n must be used within I18nProvider');
    }
    return ctx;
}
