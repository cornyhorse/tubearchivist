import { useState } from 'react';
import updateEmbyNumbering, {
  EMBY_NUMBERING_LABELS,
  EmbyNumberingType,
} from '../api/actions/updateEmbyNumbering';
import attempt from '../functions/attempt';

type EmbyNumberingSelectProps = {
  kind: 'channel' | 'playlist';
  id: string;
  value: EmbyNumberingType;
  options: EmbyNumberingType[];
  onSaved?: () => void;
};

const EmbyNumberingSelect = ({ kind, id, value, options, onSaved }: EmbyNumberingSelectProps) => {
  const [saving, setSaving] = useState(false);

  return (
    <select
      name="emby_numbering"
      aria-label="Emby episode numbering"
      value={value}
      disabled={saving}
      onChange={async event => {
        setSaving(true);
        const numbering = event.target.value as EmbyNumberingType;
        const saved = await attempt(() => updateEmbyNumbering(kind, id, numbering));
        setSaving(false);
        if (saved) onSaved?.();
      }}
    >
      {options.map(option => (
        <option key={option} value={option}>
          {EMBY_NUMBERING_LABELS[option]}
        </option>
      ))}
    </select>
  );
};

export default EmbyNumberingSelect;
