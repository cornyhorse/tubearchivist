import { useCallback, useId, useState } from 'react';
import { previewScheme, setScheme } from '../../api/ux/client';
import { EMBY_NUMBERING_LABELS, EmbyNumberingType } from '../../api/actions/updateEmbyNumbering';
import errorText from '../../functions/errorText';
import useLoad from '../../functions/useLoad';
import LoadError from '../LoadError';

type NumberingEditorProps = {
  kind: 'channel' | 'playlist';
  id: string;
  value: EmbyNumberingType;
  options: EmbyNumberingType[];
  onSaved: () => void;
};

/** pick a scheme, see the resulting Emby names and how many episodes move, then save */
const NumberingEditor = ({ kind, id, value, options, onSaved }: NumberingEditorProps) => {
  const fieldId = useId();
  const [scheme, setSchemeDraft] = useState<EmbyNumberingType>(value);
  const [status, setStatus] = useState('');

  const {
    data: preview,
    error,
    reload,
  } = useLoad(
    useCallback(async () => (await previewScheme(kind, id, scheme)).data, [kind, id, scheme]),
    { key: scheme },
  );

  const save = async () => {
    setStatus('Saving…');
    try {
      await setScheme(kind, id, scheme);
      setStatus('Saved');
      onSaved();
    } catch (failure) {
      setStatus(`Not saved: ${errorText(failure)}`);
    }
  };

  const changed = scheme !== value;

  return (
    <div className="ux-numbering-editor">
      <label htmlFor={fieldId}>Number episodes</label>
      <select
        id={fieldId}
        aria-label="Emby episode numbering"
        value={scheme}
        onChange={event => setSchemeDraft(event.target.value as EmbyNumberingType)}
      >
        {options.map(option => (
          <option key={option} value={option}>
            {EMBY_NUMBERING_LABELS[option]}
          </option>
        ))}
      </select>

      <LoadError error={error} retry={reload} />
      {preview && (
        <div aria-live="polite">
          {changed && (
            <p className={preview.renumbers ? 'ux-warning' : 'ux-setting-effect'}>
              {preview.renumbers
                ? `This renumbers ${preview.renumbers} of ${preview.episodes} episodes in Emby. Numbers you set by hand stay.`
                : 'No episodes change number.'}
            </p>
          )}
          <ul className="ux-preview-list">
            {preview.sample.slice(0, 6).map(item => (
              <li key={item.youtube_id}>
                {changed && item.old_name !== item.name && (
                  <>
                    <s className="ux-muted">{item.old_name}</s> →{' '}
                  </>
                )}
                <code>{item.name}</code>
                {item.manual && <span className="ux-badge numbering">set by hand</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="button-box">
        <button type="button" disabled={!changed} onClick={save}>
          {preview?.renumbers && changed ? `Renumber ${preview.renumbers} episodes` : 'Save'}
        </button>
        <span className="ux-setting-status" role="status">
          {status}
        </span>
      </div>
    </div>
  );
};

export default NumberingEditor;
