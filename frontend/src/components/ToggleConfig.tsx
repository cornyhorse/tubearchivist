import { useId } from 'react';

type ToggleConfigProps = {
  name: string;
  value: boolean;
  text?: string;
  /** names the switch when the visible label sits elsewhere */
  label?: string;
  updateCallback: (name: string, value: boolean) => void;
  resetCallback?: (arg0: boolean) => void;
};

/** an on/off switch that saves at once */
const ToggleConfig = ({
  name,
  value,
  text,
  label,
  updateCallback,
  resetCallback = undefined,
}: ToggleConfigProps) => {
  const id = useId();
  return (
    <div className="toggle">
      {text && <label htmlFor={id}>{text}</label>}
      <label className="ux-switch">
        <input
          id={id}
          name={name}
          type="checkbox"
          role="switch"
          aria-label={label ?? text ?? name.replaceAll('_', ' ')}
          checked={value}
          onChange={event => updateCallback(name, event.target.checked)}
        />
        <span aria-hidden="true">{value ? 'On' : 'Off'}</span>
      </label>
      {resetCallback !== undefined && (
        <button type="button" className="ux-link-button" onClick={() => resetCallback(false)}>
          Use the default
        </button>
      )}
    </div>
  );
};

export default ToggleConfig;
