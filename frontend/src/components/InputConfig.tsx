import { useState } from 'react';

type Value = string | number | null;

type InputTextProps = {
  type: 'text' | 'number';
  name: string;
  /** names the field for screen readers when the visible label sits elsewhere */
  label?: string;
  value: Value;
  setValue:
    | React.Dispatch<React.SetStateAction<string | null>>
    | React.Dispatch<React.SetStateAction<number | null>>;
  oldValue: Value;
  updateCallback: (name: string, value: string | boolean | number | null) => Promise<void> | void;
};

/** a text or number setting with its own Save; says whether it was saved */
const InputConfig = ({
  type,
  name,
  label,
  value,
  setValue,
  oldValue,
  updateCallback,
}: InputTextProps) => {
  const [status, setStatus] = useState('');
  const change = setValue as (value: Value) => void;

  const save = async (next: Value) => {
    setStatus('Saving…');
    try {
      await updateCallback(name, next);
      setStatus('Saved');
      setTimeout(() => setStatus(''), 3000);
    } catch (error) {
      setStatus(`Not saved: ${(error as { message?: string })?.message ?? 'something went wrong'}`);
    }
  };

  return (
    <form
      className="ux-inline-form"
      onSubmit={event => {
        event.preventDefault();
        if (value !== null && value !== oldValue) save(value);
      }}
    >
      <input
        type={type}
        name={name}
        aria-label={label ?? name.replaceAll('_', ' ')}
        value={value ?? ''}
        onChange={event => {
          const text = event.target.value;
          if (type === 'number') change(text === '' ? null : Number(text));
          else change(text);
        }}
      />
      {value !== null && value !== oldValue && (
        <>
          <button type="submit">Save</button>
          <button type="button" className="ux-link-button" onClick={() => change(oldValue)}>
            Cancel
          </button>
        </>
      )}
      {oldValue !== null && (
        <button type="button" className="ux-link-button" onClick={() => save(null)}>
          Use the default
        </button>
      )}
      <span role="status" className="ux-muted">
        {status}
      </span>
    </form>
  );
};

export default InputConfig;
