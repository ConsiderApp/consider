import { useEffect, useRef } from 'react';

interface ShortcutHandlers {
    onTogglePalette: () => void;
    onToggleSidebar: () => void;
    onNavigate: (path: string) => void;
    disabled?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
        return false;
    }
    const tag = target.tagName;
    return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target.isContentEditable
    );
}

// AGENTS.md 단축키 충돌 방지 맵 구현: 입력 포커스 중 단일 키 및 시퀀스 단축키 차단
export function useShortcuts({
    onTogglePalette,
    onToggleSidebar,
    onNavigate,
    disabled = false
}: ShortcutHandlers): void {
    const chordRef = useRef<{ key: string; at: number } | null>(null);

    useEffect(() => {
        if (disabled) {
            return;
        }

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.isComposing) {
                return;
            }

            const mod = e.metaKey || e.ctrlKey;
            if (mod && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                onTogglePalette();
                return;
            }

            if (mod && e.key === '\\') {
                e.preventDefault();
                onToggleSidebar();
                return;
            }

            if (isEditableTarget(e.target) || mod || e.altKey) {
                return;
            }

            const key = e.key.toLowerCase();
            const now = Date.now();
            const prev = chordRef.current;

            if (prev && prev.key === 'g' && now - prev.at < 700) {
                chordRef.current = null;
                if (key === 'd') {
                    e.preventDefault();
                    onNavigate('/documents');
                } else if (key === 'i') {
                    e.preventDefault();
                    onNavigate('/issues');
                } else if (key === 'n') {
                    e.preventDefault();
                    onNavigate('/inbox');
                } else if (key === 's') {
                    e.preventDefault();
                    onNavigate('/settings');
                }
                return;
            }

            if (key === 'g') {
                chordRef.current = { key: 'g', at: now };
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [disabled, onNavigate, onTogglePalette, onToggleSidebar]);
}
