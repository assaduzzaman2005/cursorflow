import { create } from 'zustand';

interface UiState {
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
  toggleShortcuts(): void;
}

export const useUiStore = create<UiState>((set, get) => ({
  shortcutsOpen: false,
  setShortcutsOpen: (open) => set({ shortcutsOpen: open }),
  toggleShortcuts: () => set({ shortcutsOpen: !get().shortcutsOpen }),
}));
