import { useState } from 'react';
import updateWatchedState from '../api/actions/updateWatchedState';
import ConfirmDialog from './ux/ConfirmDialog';
import Menu, { MenuItem } from './ux/Menu';

type MarkAllWatchedProps = {
  /** channel or playlist */
  id: string;
  name: string;
  count: number;
  onDone: () => void;
};

/** mark a whole channel or playlist, after saying how many videos that is */
const MarkAllWatched = ({ id, name, count, onDone }: MarkAllWatchedProps) => {
  const [target, setTarget] = useState<boolean | null>(null);
  const videos = `${count.toLocaleString()} video${count === 1 ? '' : 's'}`;
  const state = target ? 'watched' : 'not watched';

  return (
    <>
      <Menu label={`Mark all videos of ${name}`} text="Mark all…" icon="check">
        {close => (
          <>
            <MenuItem
              onClick={() => {
                close();
                setTarget(true);
              }}
            >
              As watched
            </MenuItem>
            <MenuItem
              onClick={() => {
                close();
                setTarget(false);
              }}
            >
              As not watched
            </MenuItem>
          </>
        )}
      </Menu>
      {target !== null && (
        <ConfirmDialog
          title={`Mark ${videos} as ${state}?`}
          onClose={() => setTarget(null)}
          choices={[
            {
              label: `Mark ${videos} as ${state}`,
              run: async () => {
                const result = await updateWatchedState({ id, is_watched: target });
                onDone();
                return result;
              },
            },
          ]}
        >
          <p>
            This changes every downloaded video of <strong>{name}</strong>, whatever the filters
            show. There is no undo: which ones you had watched before isn’t kept.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
};

export default MarkAllWatched;
