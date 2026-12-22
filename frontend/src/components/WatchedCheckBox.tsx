import { useState } from 'react';
import attempt from '../functions/attempt';
import Icon from './ux/Icon';

type WatchedCheckBoxProps = {
  watched: boolean;
  /** names the video for screen readers */
  title?: string;
  onClick?: (status: boolean) => Promise<unknown> | void;
  onDone?: (status: boolean) => void;
};

/** watched / not watched as one labelled button; onDone runs once the server answered */
const WatchedCheckBox = ({ watched, title, onClick, onDone }: WatchedCheckBoxProps) => {
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    const saved = await attempt(async () => onClick?.(!watched));
    setBusy(false);
    if (saved) onDone?.(!watched);
  };

  return (
    <button
      type="button"
      className={`watched-button ${watched ? 'on' : ''}`}
      aria-pressed={watched}
      aria-label={title ? `Watched: ${title}` : 'Watched'}
      title={watched ? 'Watched. Click to mark as not watched.' : 'Mark as watched'}
      disabled={busy}
      onClick={toggle}
    >
      <Icon name="check" size={18} />
      <span>{watched ? 'Watched' : 'Mark as watched'}</span>
    </button>
  );
};

export default WatchedCheckBox;
