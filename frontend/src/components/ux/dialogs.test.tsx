import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ConfirmDialog from './ConfirmDialog';
import Menu, { MenuItem } from './Menu';

afterEach(cleanup);

describe('ConfirmDialog', () => {
  const show = (run: () => Promise<unknown>) => {
    const onClose = vi.fn();
    render(
      <ConfirmDialog title="Delete?" onClose={onClose} choices={[{ label: 'Delete 3', run }]}>
        <p>Three videos.</p>
      </ConfirmDialog>,
    );
    return onClose;
  };

  it('runs only when confirmed, then closes', async () => {
    const run = vi.fn(async () => ({ status: 200 }));
    const onClose = show(run);
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete 3' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(run).toHaveBeenCalledOnce();
  });

  it('does nothing on Cancel', () => {
    const run = vi.fn(async () => undefined);
    const onClose = show(run);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ['thrown', async () => Promise.reject({ status: 500, message: 'disk full' })],
    ['answered', async () => ({ status: 400, error: { error: 'disk full' } })],
  ])('stays open and says why when the failure is %s', async (_, run) => {
    const onClose = show(run);
    fireEvent.click(screen.getByRole('button', { name: 'Delete 3' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('disk full'));
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Delete 3' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
});

describe('Menu', () => {
  const show = () => {
    const pick = vi.fn();
    render(
      <>
        <Menu label="More">
          {close => (
            <MenuItem
              onClick={() => {
                pick();
                close();
              }}
            >
              Pick
            </MenuItem>
          )}
        </Menu>
        <p>outside</p>
      </>,
    );
    const button = screen.getByRole('button', { name: 'More' });
    fireEvent.click(button);
    return { pick, button };
  };

  it('opens, runs an item, closes and gives the focus back', () => {
    const { pick, button } = show();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Pick' }));
    expect(pick).toHaveBeenCalledOnce();
    expect(screen.queryByText('Pick')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('closes on Escape and on a click outside', () => {
    const { button } = show();
    fireEvent.keyDown(screen.getByText('Pick'), { key: 'Escape' });
    expect(screen.queryByText('Pick')).toBeNull();
    fireEvent.click(button);
    fireEvent.mouseDown(screen.getByText('outside'));
    expect(screen.queryByText('Pick')).toBeNull();
  });
});
