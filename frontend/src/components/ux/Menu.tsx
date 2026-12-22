import { CSSProperties, ReactNode, useEffect, useId, useRef, useState } from 'react';
import Icon, { IconName } from './Icon';

type MenuProps = {
  /** accessible name of the button, e.g. "More actions for My video" */
  label: string;
  /** text shown on the button; without it the button is just the icon */
  text?: string;
  icon?: IconName;
  className?: string;
  /** given close(), so an item can shut the menu when it's done */
  children: (close: () => void) => ReactNode;
};

const ROOM = 320;

/** fixed to the window, so a scrolling row can't cut the panel off; above the button near the bottom */
const placePanel = (button: HTMLElement): CSSProperties => {
  const box = button.getBoundingClientRect();
  const below = window.innerHeight - box.bottom;
  const up = below < ROOM && box.top > below;
  const room = Math.max(120, (up ? box.top : below) - 16);
  const side =
    box.right > window.innerWidth / 2
      ? { right: Math.max(8, document.documentElement.clientWidth - box.right) }
      : { left: Math.max(8, box.left) };
  return {
    ...side,
    maxHeight: room,
    ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }),
  };
};

/** a button that opens a small panel; Escape, a click outside or leaving it with Tab closes it */
const Menu = ({ label, text, icon = 'more', className = '', children }: MenuProps) => {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const moved = () => setOpen(false);
    document.addEventListener('mousedown', outside);
    document.addEventListener('focusin', outside);
    // scroll doesn't bubble: capture it, but let the panel itself scroll
    document.addEventListener('scroll', outside, true);
    window.addEventListener('resize', moved);
    return () => {
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('resize', moved);
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div
      ref={root}
      className={`ux-menu ${open ? 'open' : ''} ${className}`}
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={button}
        type="button"
        className={text ? 'ux-menu-button' : 'ux-menu-button icon-only'}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={text ? undefined : label}
        onClick={event => {
          setPlace(placePanel(event.currentTarget));
          setOpen(!open);
        }}
      >
        <Icon name={icon} />
        {text && <span>{text}</span>}
      </button>
      {open && (
        <div id={panelId} className="ux-menu-panel" role="group" aria-label={label} style={place}>
          {/* close() reads the ref only when an item is clicked */}
          {/* eslint-disable-next-line react-hooks/refs */}
          {children(close)}
        </div>
      )}
    </div>
  );
};

type MenuItemProps = {
  children: ReactNode;
  onClick: () => void;
  icon?: IconName;
  danger?: boolean;
  title?: string;
  disabled?: boolean;
};

export const MenuItem = ({ children, onClick, icon, danger, title, disabled }: MenuItemProps) => (
  <button
    type="button"
    className={`ux-menu-item ${danger ? 'danger' : ''}`}
    title={title}
    disabled={disabled}
    onClick={onClick}
  >
    {icon && <Icon name={icon} size={18} />}
    <span>{children}</span>
  </button>
);

export default Menu;
