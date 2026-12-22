import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AdminPages from './AdminPages';
import { useUserAccountStore } from '../stores/UserAccountStore';
import { UserAccountType } from '../api/loader/loadUserAccount';

const show = (is_staff: boolean) => {
  useUserAccountStore.setState({
    userAccount: { is_staff, is_superuser: false } as UserAccountType,
  });
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<AdminPages />}>
          <Route index element={<p>secret form</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
};

describe('AdminPages', () => {
  afterEach(cleanup);

  it('shows the page to an admin', () => {
    show(true);
    expect(screen.getByText('secret form')).toBeTruthy();
  });

  it('explains to anyone else', () => {
    show(false);
    expect(screen.queryByText('secret form')).toBeNull();
    expect(screen.getByRole('heading', { name: /Only admins/ })).toBeTruthy();
  });
});
