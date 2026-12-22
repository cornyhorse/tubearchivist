import { create } from 'zustand';

interface SelectionState {
  selectedVideoIds: string[];
  setSelectedVideoIds: (ids: string[]) => void;
  toggleVideoId: (id: string) => void;
  clearSelected: () => void;
  showSelection: boolean;
  setShowSelection: (showSelection: boolean) => void;
}

/** videos ticked in a video list, shared between the list and its toolbar */
export const useVideoSelectionStore = create<SelectionState>(set => ({
  selectedVideoIds: [],
  setSelectedVideoIds: ids => set({ selectedVideoIds: ids }),
  toggleVideoId: id =>
    set(state => ({
      selectedVideoIds: state.selectedVideoIds.includes(id)
        ? state.selectedVideoIds.filter(item => item !== id)
        : [...state.selectedVideoIds, id],
    })),
  clearSelected: () => set({ selectedVideoIds: [] }),
  showSelection: false,
  setShowSelection: showSelection => set({ showSelection }),
}));
