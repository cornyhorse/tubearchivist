import { useEffect, useId, useState } from 'react';
import {
  deleteRule,
  listRulePresets,
  previewRule,
  RuleBody,
  RulePreset,
  RulePreview,
  RuleScope,
  saveRule,
} from '../../api/ux/client';
import { describeRuleParts } from '../../functions/describeRule';
import { EMPTY_RULE, FALLBACK_PRESETS } from './ruleDefaults';
import { ApiError } from '../../functions/APIClient';
import errorText from '../../functions/errorText';
import { duration } from '../../functions/timeText';

const TYPES: { value: RuleBody['vid_types'][number]; label: string }[] = [
  { value: 'videos', label: 'Videos' },
  { value: 'streams', label: 'Livestreams' },
  { value: 'shorts', label: 'Shorts' },
];

const toMinutes = (seconds: number | null | undefined) =>
  seconds === null || seconds === undefined ? '' : String(seconds / 60);
const fromMinutes = (minutes: string) =>
  minutes.trim() === '' ? null : Math.round(Number(minutes) * 60);

/** is this preset's patch already part of the rule? */
const presetActive = (preset: RulePreset, rule: RuleBody) => {
  if (preset.needs_value && preset.value_field) {
    return Boolean(rule[preset.value_field as keyof RuleBody]);
  }
  return Object.entries(preset.patch).every(
    ([key, value]) => JSON.stringify(rule[key as keyof RuleBody]) === JSON.stringify(value),
  );
};

const sameRule = (one: RuleBody, other: RuleBody) =>
  (Object.keys(EMPTY_RULE) as (keyof RuleBody)[]).every(
    key => JSON.stringify(one[key]) === JSON.stringify(other[key]),
  );

type RuleEditorProps = {
  scope: RuleScope;
  targetId?: string;
  /** null: no rule yet */
  rule: RuleBody | null;
  /** "draft" only reports changes (Add dialog); "save" stores the rule */
  mode?: 'save' | 'draft';
  onChange?: (rule: RuleBody) => void;
  onSaved?: () => void;
  /** save somewhere else than on the scope, e.g. on several channels */
  saveTo?: (rule: RuleBody) => Promise<unknown>;
  saveLabel?: string;
  /** wait this long after a change before previewing */
  previewDelay?: number;
};

/** presets, the rule's fields, and a live preview of what it would do */
const RuleEditor = ({
  scope,
  targetId,
  rule,
  mode = 'save',
  onChange,
  onSaved,
  saveTo,
  saveLabel = 'Save rule',
  previewDelay = 400,
}: RuleEditorProps) => {
  const id = useId();
  const [draft, setDraft] = useState<RuleBody>({ ...EMPTY_RULE, ...(rule ?? {}) });
  // the stored rule can change elsewhere on the page: an old one must not be saved back
  const stored = JSON.stringify(rule);
  const [shown, setShown] = useState(stored);
  /** what this editor stored last: when it comes back, newer edits stay */
  const [saved, setSaved] = useState<RuleBody | null>(null);
  if (stored !== shown) {
    setShown(stored);
    const next = { ...EMPTY_RULE, ...(rule ?? {}) };
    if (!saved || !sameRule(saved, next)) setDraft(next);
    setSaved(null);
  }
  const [presets, setPresets] = useState<RulePreset[]>(FALLBACK_PRESETS);
  const [askValue, setAskValue] = useState<RulePreset | null>(null);
  const [value, setValue] = useState('');
  const [preview, setPreview] = useState<RulePreview>();
  const [previewError, setPreviewError] = useState('');
  const [status, setStatus] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const response = await listRulePresets();
        if (Array.isArray(response.data)) setPresets(response.data);
      } catch {
        // keep the built-in presets
      }
    })();
  }, []);

  /** several channels at once have no preview */
  const canPreview = scope === 'default' || Boolean(targetId);

  useEffect(() => {
    if (!canPreview) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const { data } = await previewRule({ scope, target_id: targetId, rule: draft, limit: 50 });
        if (!current) return;
        setPreview(data);
        setPreviewError('');
      } catch (error) {
        if (!current) return;
        setPreview(undefined);
        setPreviewError(
          (error as ApiError).status === 404
            ? 'There’s nothing to preview: TA doesn’t have any videos from here yet.'
            : `No preview: ${errorText(error)}`,
        );
      }
    }, previewDelay);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [draft, scope, targetId, canPreview, previewDelay]);

  const update = (changes: Partial<RuleBody>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    onChange?.(next);
  };

  const applyPreset = (preset: RulePreset) => {
    if (preset.needs_value) {
      setAskValue(preset);
      setValue('');
      return;
    }
    update(preset.patch as Partial<RuleBody>);
  };

  const save = async () => {
    setStatus('Saving…');
    try {
      await (saveTo ? saveTo(draft) : saveRule(scope, targetId, draft));
      setSaved(draft);
      setStatus('Saved');
      onSaved?.();
    } catch (error) {
      setStatus(`Not saved: ${errorText(error)}`);
    }
  };

  const remove = async () => {
    setStatus('Removing…');
    try {
      await deleteRule(scope, targetId);
      setDraft(EMPTY_RULE);
      setStatus('Removed');
      onSaved?.();
    } catch (error) {
      setStatus(`Not removed: ${errorText(error)}`);
    }
  };

  /** no types means all of them, so the last one can't be unticked */
  const types = draft.vid_types.length ? draft.vid_types : TYPES.map(type => type.value);

  const parts = describeRuleParts(draft);

  return (
    <div className="ux-rule-editor">
      <div className="ux-chips" role="group" aria-label="Quick rules">
        {presets.map(preset => (
          <button
            key={preset.key}
            type="button"
            className="ux-chip"
            aria-pressed={presetActive(preset, draft)}
            title={preset.description}
            onClick={() => applyPreset(preset)}
          >
            {preset.label}
          </button>
        ))}
      </div>
      {askValue && (
        <form
          className="ux-inline-form ux-preset-value"
          onSubmit={event => {
            event.preventDefault();
            if (!value.trim() || !askValue.value_field) return;
            update({ ...(askValue.patch as Partial<RuleBody>), [askValue.value_field]: value });
            setAskValue(null);
          }}
        >
          <label htmlFor={`${id}-value`}>{askValue.label.replace('…', '')}</label>
          <input
            id={`${id}-value`}
            type={askValue.needs_value === 'date' ? 'date' : 'text'}
            value={value}
            onChange={event => setValue(event.target.value)}
          />
          <button type="submit">Apply</button>
          <button type="button" className="ux-link-button" onClick={() => setAskValue(null)}>
            Cancel
          </button>
        </form>
      )}

      <p className="ux-setting-effect">
        {draft.enabled
          ? parts.length
            ? `Downloads only: ${parts.join(' · ')}.`
            : 'Matches every video.'
          : 'Switched off: every video is downloaded.'}
      </p>

      <div className="ux-rule-fields">
        <label className="ux-switch">
          <input
            type="checkbox"
            role="switch"
            checked={draft.enabled}
            onChange={event => update({ enabled: event.target.checked })}
          />
          <span>Rule on</span>
        </label>
        <fieldset>
          <legend>Types</legend>
          {TYPES.map(type => (
            <label key={type.value}>
              <input
                type="checkbox"
                checked={types.includes(type.value)}
                disabled={types.length === 1 && types[0] === type.value}
                onChange={event => {
                  const next = event.target.checked
                    ? [...types, type.value]
                    : types.filter(item => item !== type.value);
                  update({ vid_types: next.length === TYPES.length ? [] : next });
                }}
              />{' '}
              {type.label}
            </label>
          ))}
        </fieldset>
        <label htmlFor={`${id}-min`}>Longer than (minutes)</label>
        <input
          id={`${id}-min`}
          type="number"
          min={0}
          step="0.5"
          value={toMinutes(draft.min_duration)}
          onChange={event => update({ min_duration: fromMinutes(event.target.value) })}
        />
        <label htmlFor={`${id}-max`}>Shorter than (minutes)</label>
        <input
          id={`${id}-max`}
          type="number"
          min={0}
          step="0.5"
          value={toMinutes(draft.max_duration)}
          onChange={event => update({ max_duration: fromMinutes(event.target.value) })}
        />
        <label htmlFor={`${id}-include`}>Title contains (regex)</label>
        <input
          id={`${id}-include`}
          type="text"
          placeholder="e.g. coaster|train"
          value={draft.title_include}
          onChange={event => update({ title_include: event.target.value })}
        />
        <label htmlFor={`${id}-exclude`}>Title doesn’t contain (regex)</label>
        <input
          id={`${id}-exclude`}
          type="text"
          placeholder="e.g. #shorts|trailer"
          value={draft.title_exclude}
          onChange={event => update({ title_exclude: event.target.value })}
        />
        <label htmlFor={`${id}-after`}>Uploaded on or after</label>
        <input
          id={`${id}-after`}
          type="date"
          value={draft.published_after ?? ''}
          onChange={event => update({ published_after: event.target.value || null })}
        />
        <label htmlFor={`${id}-action`}>Videos that don’t match</label>
        <select
          id={`${id}-action`}
          value={draft.action}
          onChange={event => update({ action: event.target.value as RuleBody['action'] })}
        >
          <option value="ignore">Keep them as ignored, with the reason</option>
          <option value="skip">Leave them out entirely</option>
        </select>
      </div>

      {canPreview && (
        <section className="ux-rule-preview" aria-live="polite" aria-label="Preview">
          {!preview && (
            <p className="ux-muted">{previewError || 'Working out what this rule does…'}</p>
          )}
          {preview && (
            <>
              <p>
                <strong>
                  Of the last {preview.total} videos: {preview.download} download, {preview.skipped}{' '}
                  skipped
                </strong>
                {preview.reasons.length > 0 &&
                  ` (${preview.reasons.map(reason => `${reason.label} ${reason.count}`).join(', ')})`}
              </p>
              <ul className="ux-preview-list">
                {preview.videos.slice(0, 8).map(video => (
                  <li key={video.youtube_id}>
                    <span className={`ux-verdict ${video.verdict.allowed ? 'allowed' : 'skipped'}`}>
                      {video.verdict.allowed ? 'download' : `skip: ${video.verdict.reason}`}
                    </span>{' '}
                    {video.title}{' '}
                    <span className="ux-muted">{duration(video.duration_seconds)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {mode === 'save' && (
        <div className="button-box">
          <button type="button" onClick={save}>
            {saveLabel}
          </button>
          {rule && (
            <button type="button" className="ux-link-button" onClick={remove}>
              {scope === 'default' ? 'Remove the default rule' : 'Remove, use the default rule'}
            </button>
          )}
          <span role="status" className="ux-setting-status">
            {status}
          </span>
        </div>
      )}
    </div>
  );
};

export default RuleEditor;
