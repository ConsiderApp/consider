import { create } from 'zustand';

export type ThemeMode = 'dark' | 'light';

const THEME_KEY = 'consider_theme';

function loadInitialTheme(): ThemeMode {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') {
        return stored;
    }
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

interface UIState {
    theme: ThemeMode;
    sidebarOpen: boolean;
    sidebarWidth: number;
    paletteOpen: boolean;
    activeWorkspaceId: string | null;
    setTheme: (theme: ThemeMode) => void;
    toggleTheme: () => void;
    toggleSidebar: () => void;
    setSidebarWidth: (width: number) => void;
    setPaletteOpen: (open: boolean) => void;
    setActiveWorkspaceId: (id: string | null) => void;
}

const initialTheme = loadInitialTheme();
document.documentElement.setAttribute('data-theme', initialTheme);

export const useUIStore = create<UIState>((set) => ({
    theme: initialTheme,
    sidebarOpen: true,
    sidebarWidth: 248,
    paletteOpen: false,
    activeWorkspaceId: null,
    setTheme: (theme) => {
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem(THEME_KEY, theme);
        set({ theme });
    },
    toggleTheme: () =>
        set((state) => {
            const next: ThemeMode = state.theme === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            localStorage.setItem(THEME_KEY, next);
            return { theme: next };
        }),
    toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
    setSidebarWidth: (width) => set({ sidebarWidth: Math.min(320, Math.max(200, width)) }),
    setPaletteOpen: (open) => set({ paletteOpen: open }),
    setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id })
}));
