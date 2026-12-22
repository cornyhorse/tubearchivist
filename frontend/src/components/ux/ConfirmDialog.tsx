import { ReactNode, useState } from 'react';
import apiFailure from '../../functions/apiFailure';
import Modal from './Modal';

export type ConfirmChoice = {
  /** names the action, e.g. "Delete 12 videos"; never just "OK" */
  label: string;
  danger?: boolean;
  run: () => Promise<unknown> | void;
};

type ConfirmDialogProps = {
  title: string;
  /** what will happen, and to how many items */
  children: ReactNode;
  choices: ConfirmChoice[];
  onClose: () => void;
};

/** the one way to confirm something that is hard to undo; stays open if it fails */
const ConfirmDialog = ({ title, children, choices, onClose }: ConfirmDialogProps) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const choose = async (choice: ConfirmChoice) => {
    setBusy(true);
    setError('');
    try {
      const problem = apiFailure(await choice.run());
      if (problem === null) {
        onClose();
        return;
      }
      setError(problem);
    } catch (thrown) {
      setError((thrown as { message?: string })?.message ?? 'Something went wrong.');
    }
    setBusy(false);
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="ux-confirm-text">{children}</div>
      {error && (
        <p className="ux-error-text" role="alert">
          Not done: {error}
        </p>
      )}
      <div className="ux-confirm-actions">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {choices.map(choice => (
          <button
            key={choice.label}
            type="button"
            className={choice.danger ? 'danger-button' : 'primary'}
            disabled={busy}
            onClick={() => choose(choice)}
          >
            {choice.label}
          </button>
        ))}
      </div>
    </Modal>
  );
};

export default ConfirmDialog;
