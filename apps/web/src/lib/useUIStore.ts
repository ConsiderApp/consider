import { create } from 'zustand';

export type ThemeMode = 'dark' | 'light';

const THEME_KEY = 'consider_theme';
const WIDTHS_KEY = 'consider_panel_widths';
const AUTOSAVE_KEY = 'consider_autosave_sec';
const DEFAULT_AUTOSAVE_SEC = 60;

interface StoredWidths {
    sidebarWidth: number;
    docsPanelWidth: number;
    inspectorWidth: number;
}

const WIDTH_BOUNDS: Record<keyof StoredWidths, [number, number]> = {
    sidebarWidth: [156, 260],
    docsPanelWidth: [172, 340],
    inspectorWidth: [210, 340]
};

const DEFAULT_WIDTHS: StoredWidths = {
    sidebarWidth: 188,
    docsPanelWidth: 240,
    inspectorWidth: 272
};

function clampWidth(key: keyof StoredWidths, val: number | undefined): number {
    const [min, max] = WIDTH_BOUNDS[key];
    return Math.min(max, Math.max(min, Math.round(val ?? DEFAULT_WIDTHS[key])));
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
            sidebarWidth: clampWidth('sidebarWidth', parsed.sidebarWidth),
            docsPanelWidth: clampWidth('docsPanelWidth', parsed.docsPanelWidth),
            inspectorWidth: clampWidth('inspectorWidth', parsed.inspectorWidth)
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

function loadAutosaveIntervalSec(): number {
    try {
        const raw = Number(localStorage.getItem(AUTOSAVE_KEY));
        if (Number.isFinite(raw) && raw >= 10 && raw <= 600) {
            return Math.round(raw);
        }
    } catch {
        // ignore
    }
    return DEFAULT_AUTOSAVE_SEC;
}

interface UIState extends StoredWidths {
    theme: ThemeMode;
    sidebarOpen: boolean;
    paletteOpen: boolean;
    activeWorkspaceId: string | null;
    autosaveIntervalSec: number;
    unreadByThread: Record<string, number>;
    activeMessageThread: string | null;
    setTheme: (theme: ThemeMode) => void;
    toggleTheme: () => void;
    toggleSidebar: () => void;
    setSidebarWidth: (width: number) => void;
    setDocsPanelWidth: (width: number) => void;
    setInspectorWidth: (width: number) => void;
    setPaletteOpen: (open: boolean) => void;
    setActiveWorkspaceId: (id: string | null) => void;
    setAutosaveIntervalSec: (sec: number) => void;
    setActiveMessageThread: (threadKey: string | null) => void;
    incrementUnreadThread: (threadKey: string) => void;
    clearUnreadThread: (threadKey: string) => void;
}

const initialTheme = loadInitialTheme();
const initialWidths = loadStoredWidths();
const initialAutosaveSec = loadAutosaveIntervalSec();
document.documentElement.setAttribute('data-theme', initialTheme);

export const useUIStore = create<UIState>((set) => {
    const updateWidth = (key: keyof StoredWidths, width: number) =>
        set((state) => {
            const next: StoredWidths = {
                sidebarWidth: state.sidebarWidth,
                docsPanelWidth: state.docsPanelWidth,
                inspectorWidth: state.inspectorWidth,
                [key]: clampWidth(key, width)
            };
            persistWidths(next);
            return { [key]: next[key] } as Pick<StoredWidths, typeof key>;
        });

    return {
        theme: initialTheme,
        sidebarOpen: true,
        ...initialWidths,
        paletteOpen: false,
        activeWorkspaceId: null,
        autosaveIntervalSec: initialAutosaveSec,
        unreadByThread: {},
        activeMessageThread: null,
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
        setSidebarWidth: (width) => updateWidth('sidebarWidth', width),
        setDocsPanelWidth: (width) => updateWidth('docsPanelWidth', width),
        setInspectorWidth: (width) => updateWidth('inspectorWidth', width),
        setPaletteOpen: (open) => set({ paletteOpen: open }),
        setActiveWorkspaceId: (id) => set({ activeWorkspaceId: id }),
        setAutosaveIntervalSec: (sec) => {
            const clamped = Math.min(600, Math.max(10, Math.round(sec)));
            try {
                localStorage.setItem(AUTOSAVE_KEY, String(clamped));
            } catch {
                // ignore
            }
            set({ autosaveIntervalSec: clamped });
        },
        setActiveMessageThread: (threadKey) => set({ activeMessageThread: threadKey }),
        incrementUnreadThread: (threadKey) =>
            set((state) => ({
                unreadByThread: {
                    ...state.unreadByThread,
                    [threadKey]: (state.unreadByThread[threadKey] ?? 0) + 1
                }
            })),
        clearUnreadThread: (threadKey) =>
            set((state) => {
                if (!state.unreadByThread[threadKey]) return state;
                const next = { ...state.unreadByThread };
                delete next[threadKey];
                return { unreadByThread: next };
            })
    };
});
