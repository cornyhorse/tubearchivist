import { create } from 'zustand';

interface NoticeState {
  /** the last thing that went wrong, until it's dismissed or something works */
  notice: string;
  setNotice: (notice: string) => void;
}

export const useNoticeStore = create<NoticeState>(set => ({
  notice: '',
  setNotice: notice => set({ notice }),
}));
