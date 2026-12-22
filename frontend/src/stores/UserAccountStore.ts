import { create } from 'zustand';
import { UserAccountType } from '../api/loader/loadUserAccount';

interface AccountState {
  userAccount: UserAccountType | null;
  setUserAccount: (userAccount: UserAccountType) => void;
  /** the server couldn't say who is signed in */
  accountFailed: boolean;
  setAccountFailed: (accountFailed: boolean) => void;
}

export const useUserAccountStore = create<AccountState>(set => ({
  userAccount: null,
  setUserAccount: userAccount => set({ userAccount, accountFailed: false }),
  accountFailed: false,
  // whoever was signed in before may not be this user
  setAccountFailed: accountFailed =>
    set(accountFailed ? { accountFailed, userAccount: null } : { accountFailed }),
}));
