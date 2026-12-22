import { useEffect, useEffectEvent, useRef, useState } from 'react';

// source: https://thibault.sh/react-hooks/use-key-press
// where a key types, picks or moves something, so it isn't a shortcut; ticking a
// box or pressing a button leaves the focus there and shortcuts still work
const USES_KEYS =
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), textarea, select, ' +
  '[contenteditable="true"], [role="dialog"], [role="menu"]';
const USES_ARROWS = '[role="tablist"], [type="radio"]';

const isTaken = (event: KeyboardEvent) => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest) return false;
  return Boolean(
    target.closest(USES_KEYS) || (event.key.startsWith('Arrow') && target.closest(USES_ARROWS)),
  );
};

export function useKeyPress(targetKey: string, onKeyDown?: () => void, onKeyUp?: () => void) {
  const [isKeyPressed, setIsKeyPressed] = useState(false);
  const isKeyPressedRef = useRef(false);
  const handleKeyDownEvent = useEffectEvent(() => {
    onKeyDown?.();
  });
  const handleKeyUpEvent = useEffectEvent(() => {
    onKeyUp?.();
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === targetKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !isTaken(event)
      ) {
        if (isKeyPressedRef.current) {
          return;
        }

        isKeyPressedRef.current = true;
        setIsKeyPressed(true);
        handleKeyDownEvent();
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === targetKey) {
        isKeyPressedRef.current = false;
        setIsKeyPressed(false);
        handleKeyUpEvent();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [targetKey]);

  return isKeyPressed;
}
