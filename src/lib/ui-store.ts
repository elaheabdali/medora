import { create } from "zustand";

/**
 * Zustand holds ephemeral client UI state — here the patient's favourite
 * doctors (heart toggle on cards). Server/seed data stays in the seed lib
 * and search state lives in the URL; each tool for its own layer.
 */
interface UiState {
  favorites: string[];
  toggleFavorite: (doctorId: string) => void;
}

export const useUiStore = create<UiState>((set) => ({
  favorites: [],
  toggleFavorite: (doctorId) =>
    set((state) => ({
      favorites: state.favorites.includes(doctorId)
        ? state.favorites.filter((id) => id !== doctorId)
        : [...state.favorites, doctorId],
    })),
}));
