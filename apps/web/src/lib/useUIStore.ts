import { create } from 'zustand';

export type ThemeMode = 'dark' | 'light';

const THEME_KEY = 'consider_theme';
const WIDTHS_KEY = 'consider_panel_widths';

interface StoredWidths {
    sidebarWidth: number;
    docsPanelWidth: number;
    inspectorWidth: number;
}

const DEFAULT_WIDTHS: StoredWidths = {
    sidebarWidth: 196,
    docsPanelWidth: 244,
    inspectorWidth: 280
};

function clamp(val: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, Math.round(val)));
}

function loadInitialTheme(): ThemeMode {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') {
        return stored;
    }
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function loadStoredWidths(): StoredWidths {
    try {
        const raw = localStorage.getItem(WIDTHS_KEY);
        if (!raw) return DEFAULT_WIDTHS;
        const parsed = JSON.parse(raw) as Partial<StoredWidths>;
        return {
            sidebarWidth: clamp(parsed.sidebarWidth ?? DEFAULT_WIDTHS.sidebarWidth, 160, 280),
            docsPanelWidth: clamp(parsed.docsPanelWidth ?? DEFAULT_WIDTHS.docsPanelWidth, 180, 380),
            inspectorWidth: clamp(parsed.inspectorWidth ?? DEFAULT_WIDTHS.inspectorWidth, 220, 380)
        };
    } catch {
        return DEFAULT_WIDTHS;
    }
}

function persistWidths(next: StoredWidths): void {
    try {
        localStorage.setItem(WIDTHS_KEY, JSON.stringify(next));
    } catch {
        // ignore storage quota errors
    }
}

interface UIState extends StoredWidths {
    theme: ThemeMode;
    sidebarOpen: boolean;
    paletteOpen: boolean;
    activeWorkspaceId: string | null;
    setTheme: (theme: ThemeMode) => void;
    toggleTheme: () => void;
    toggleSidebar: () => void;
    setSidebarWidth: (width: number) => void;
    setDocsPanelWidth: (width: number) => void;
    setInspectorWidth: (width: number) => void;
    setPaletteOpen: (open: boolean) => void;
    setActiveWorkspaceId: (id: string | null) => void;
}

const initialTheme = loadInitialTheme();
const initialWidths = loadStoredWidths();
document.documentElement.setAttribute('data-theme', initialTheme);

export const useUIStore = create<UIState>((set) => ({
    theme: initialTheme,
    sidebarOpen: true,
    ...initialWidths,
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
    setSidebarWidth: (width) =>
        set((state) => {
            const sidebarWidth = clamp(width, 160, 280);
            persistWidths({
                sidebarWidth,
                docsPanelWidth: state.docsPanelWidth,
                inspectorWidth: state.inspectorWidth
            });
            return { sidebarWidth };
        }),
    setDocsPanelWidth: (width) =>
        set((state) => {
            const docsPanelWidth = clamp(width, 180, 380);
            persistWidths({
                sidebarWidth: state.sidebarWidth,
                docsPanelWidth,
                inspectorWidth: state.inspectorWidth
            });
            return { docsPanelWidth };
        }),
    setInspectorWidth: (width) =>
        set((state) => {
            const inspectorWidth = clamp(width, 220, 380);
            persistWidths({
                sidebarWidth: state.sidebarWidth,
                docsPanelWidth: state.docsPanelWidth,
                inspectorWidth
            });
            return { inspectorWidth };
        }),
    setPaletteOpen: (open) => set({ paletteOpen: open }),
    setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id })
}));
