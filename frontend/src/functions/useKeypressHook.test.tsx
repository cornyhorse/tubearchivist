import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyPress } from './useKeypressHook';

const pressed = vi.fn();

const Player = () => {
  useKeyPress('m', () => pressed('m'));
  useKeyPress('ArrowRight', () => pressed('ArrowRight'));
  return (
    <>
      <input aria-label="search" type="search" />
      <input aria-label="watched" type="checkbox" />
      <button role="tab">tab</button>
      <div role="tablist">
        <button>in tabs</button>
      </div>
      <div role="dialog">
        <button>in dialog</button>
      </div>
    </>
  );
};

const press = (target: Element, key: string) => {
  pressed.mockClear();
  fireEvent.keyDown(target, { key });
  fireEvent.keyUp(target, { key });
  return pressed.mock.calls.length;
};

describe('useKeyPress', () => {
  afterEach(cleanup);

  it('leaves keys alone that are typed or used elsewhere', () => {
    render(<Player />);
    expect(press(screen.getByLabelText('search'), 'm')).toBe(0);
    expect(press(screen.getByText('in dialog'), 'm')).toBe(0);
    expect(press(screen.getByText('in tabs'), 'ArrowRight')).toBe(0);
  });

  it('works on the page and after ticking a box', () => {
    render(<Player />);
    expect(press(document.body, 'm')).toBe(1);
    expect(press(screen.getByLabelText('watched'), 'm')).toBe(1);
    expect(press(screen.getByText('in tabs'), 'm')).toBe(1);
  });
});
