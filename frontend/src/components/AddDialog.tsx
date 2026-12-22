import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  addUrls,
  AddRequest,
  AddResult,
  getRule,
  toRuleBody,
  NumberingScheme,
  PreviewResult,
  previewAdd,
  RuleBody,
} from '../api/ux/client';
import { EMBY_NUMBERING_LABELS } from '../api/actions/updateEmbyNumbering';
import Routes from '../configuration/routes/RouteList';
import { ApiError } from '../functions/APIClient';
import errorText from '../functions/errorText';
import Modal from './ux/Modal';
import { verdictSentence } from '../functions/verdictSentence';
import RuleEditor from './rules/RuleEditor';
import ChannelIcon from './ChannelIcon';

type Mode = 'subscribe' | 'once' | 'newest_n';

const KIND_LABEL = { video: 'Video', channel: 'Channel', playlist: 'Playlist' };

type AddDialogProps = {
  onClose: () => void;
  onAdded?: () => void;
  /** links pasted elsewhere: previewed at once */
  initialUrls?: string;
};

/** paste links, see what the rules would do, then subscribe or download once */
const AddDialog = ({ onClose, onAdded, initialUrls = '' }: AddDialogProps) => {
  const id = useId();
  const [urls, setUrls] = useState(initialUrls);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rule, setRule] = useState<RuleBody | null>(null);
  const [editRule, setEditRule] = useState(false);
  /** the rule the editor starts from: the one that applies now */
  const [baseRule, setBaseRule] = useState<RuleBody | null>();
  const [numbering, setNumbering] = useState<NumberingScheme | ''>('');
  const [mode, setMode] = useState<Mode>('subscribe');
  const [newestN, setNewestN] = useState(10);
  const [autoDownload, setAutoDownload] = useState(false);
  const [result, setResult] = useState<AddResult | null>(null);
  const [previewedFor, setPreviewedFor] = useState('');
  /** counts the previews: only the answer to the last one counts */
  const previews = useRef(0);

  const runPreview = async (ruleOverride: RuleBody | null = rule) => {
    if (!urls.trim()) return;
    const thisPreview = ++previews.current;
    setLoading(true);
    setError('');
    try {
      const { data } = await previewAdd({
        urls,
        // without changes here, the rules that are in force decide
        rule: ruleOverride ?? undefined,
        newest_n: mode === 'newest_n' ? newestN : undefined,
      });
      if (thisPreview !== previews.current) return;
      if (data) {
        setPreview(data);
        setPreviewedFor(urls);
        const [first] = data.items;
        if (first && !numbering) setNumbering(first.numbering.scheme);
        // single videos can only be downloaded once; other links start with subscribing
        const onlyVideos = data.items.every(item => item.kind === 'video');
        if (first && onlyVideos) setMode('once');
        else if (first && previewedFor !== urls) setMode('subscribe');
      }
    } catch (failure) {
      if (thisPreview !== previews.current) return;
      setError(errorText(failure));
    }
    setLoading(false);
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (initialUrls) runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // a changed draft rule re-runs the preview (the server caches the listing)
  useEffect(() => {
    if (!rule || !previewedFor) return;
    const timer = setTimeout(() => runPreview(rule), 500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rule]);

  const add = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await addUrls({
        urls,
        mode,
        newest_n: mode === 'newest_n' ? newestN : undefined,
        rule: rule ?? undefined,
        save_rule: mode === 'subscribe' && rule !== null,
        numbering: (numbering || undefined) as AddRequest['numbering'],
        download_now: true,
        priority: 'high',
        // off unless ticked: later checks leave new videos waiting
        auto_download: mode === 'subscribe' ? autoDownload : undefined,
      });
      if (response.data) {
        setResult(response.data);
        onAdded?.();
      }
    } catch (failure) {
      const apiError = failure as ApiError;
      setError(
        apiError.status === 400
          ? `None of those links could be read. ${errorText(failure)}`
          : `Could not add those links. ${apiError.message ?? ''}`,
      );
    }
    setLoading(false);
  };

  const items = preview?.items ?? [];
  const stale = preview !== null && previewedFor !== urls;
  const anyChannel = items.some(item => item.kind !== 'video');

  const toggleRule = async () => {
    if (!editRule && baseRule === undefined) {
      const ref = items[0]?.rule;
      setError('');
      try {
        const current =
          ref && ref.scope !== 'video'
            ? await getRule(
                ref.scope as 'default' | 'channel' | 'playlist',
                ref.target_id ?? undefined,
              )
            : undefined;
        setBaseRule(toRuleBody(current?.data));
      } catch (failure) {
        setError(`Could not read the rule. ${errorText(failure)}`);
        return;
      }
    }
    setEditRule(!editRule);
  };

  if (result) {
    return (
      <Modal title="Added" onClose={onClose}>
        <p role="status">
          Queued {result.jobs.length} check{result.jobs.length === 1 ? '' : 's'} at high priority.
          Videos the rules allow start downloading as they’re found.
        </p>
        {result.errors.length > 0 && (
          <ul>
            {result.errors.map(item => (
              <li key={item.url} className="danger-zone">
                {item.url}: {item.error}
              </li>
            ))}
          </ul>
        )}
        <div className="button-box">
          <Link to={Routes.Queue} onClick={onClose}>
            Watch it on the Queue page
          </Link>
          <button type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Add videos, channels or playlists" onClose={onClose} wide>
      <label htmlFor={`${id}-urls`}>
        Paste one or more links or IDs, one per line. TA works out whether each is a video, a
        channel or a playlist.
      </label>
      <textarea
        id={`${id}-urls`}
        rows={3}
        value={urls}
        placeholder="https://www.youtube.com/@channel"
        onChange={event => setUrls(event.target.value)}
      />

      <div className="button-box">
        <button type="button" disabled={!urls.trim() || loading} onClick={() => runPreview()}>
          {preview && !stale ? 'Preview again' : 'Preview'}
        </button>
        {loading && <span className="ux-muted">Reading YouTube… a few seconds per channel.</span>}
      </div>
      {error && <p className="danger-zone">{error}</p>}

      {preview && (
        <div className={`ux-add-preview ${stale ? 'stale' : ''}`} aria-live="polite">
          {stale && <p className="ux-help">The links changed. Preview again to update.</p>}
          {preview.errors.map(item => (
            <p key={item.url} className="danger-zone">
              {item.url}: {item.error}
            </p>
          ))}
          {items.map(item => (
            <article key={item.url} className="ux-add-item">
              <span className="ux-shelf-avatar" aria-hidden="true">
                <ChannelIcon channelThumbUrl={item.thumb_url ?? undefined} />
              </span>
              <div>
                <h3>
                  {item.title} <span className="ux-badge numbering">{KIND_LABEL[item.kind]}</span>
                  {item.subscribed && <span className="ux-badge rule own">Subscribed</span>}
                </h3>
                {item.kind !== 'channel' && item.channel_name && (
                  <p className="ux-muted">by {item.channel_name}</p>
                )}
                <p>
                  <strong>{verdictSentence(item)}</strong>
                </p>
                <p className="ux-muted">
                  Rule:{' '}
                  {rule
                    ? 'your changes below'
                    : (item.rule?.summary ?? 'none, everything downloads')}
                </p>
              </div>
            </article>
          ))}

          <div className="button-box">
            <button
              type="button"
              className="ux-link-button"
              aria-expanded={editRule}
              onClick={toggleRule}
            >
              {editRule ? 'Hide the rule' : 'Change the rule for this add…'}
            </button>
          </div>
          {editRule && baseRule !== undefined && (
            <RuleEditor
              scope={items[0]?.kind === 'playlist' ? 'playlist' : 'channel'}
              targetId={
                items[0]?.kind === 'playlist' ? items[0].id : (items[0]?.channel_id ?? undefined)
              }
              rule={rule ?? baseRule}
              mode="draft"
              onChange={setRule}
            />
          )}

          {anyChannel && (
            <label className="ux-inline-form">
              Emby numbering{' '}
              <select
                value={numbering}
                onChange={event => setNumbering(event.target.value as NumberingScheme)}
              >
                {(Object.keys(EMBY_NUMBERING_LABELS) as NumberingScheme[])
                  .filter(
                    scheme => !scheme.startsWith('playlist_') || items[0]?.kind === 'playlist',
                  )
                  .map(scheme => (
                    <option key={scheme} value={scheme}>
                      {EMBY_NUMBERING_LABELS[scheme]}
                    </option>
                  ))}
              </select>
            </label>
          )}

          <fieldset className="ux-options">
            <legend>What should TA do?</legend>
            {anyChannel && (
              <label>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={mode === 'subscribe'}
                  onChange={() => setMode('subscribe')}
                />{' '}
                Subscribe and keep checking for new videos
                {rule && <span className="ux-muted"> (and keep this rule)</span>}
              </label>
            )}
            {anyChannel && mode === 'subscribe' && (
              <label className="ux-option-indent">
                <input
                  type="checkbox"
                  checked={autoDownload}
                  onChange={event => setAutoDownload(event.target.checked)}
                />{' '}
                Auto-download new videos the rule allows when later checks find them
                <span className="ux-muted"> (off: they wait in Found videos)</span>
              </label>
            )}
            <label>
              <input
                type="radio"
                name={`${id}-mode`}
                checked={mode === 'once'}
                onChange={() => setMode('once')}
              />{' '}
              Download {anyChannel ? 'these' : 'it'} once, don’t subscribe
            </label>
            {anyChannel && (
              <label>
                <input
                  type="radio"
                  name={`${id}-mode`}
                  checked={mode === 'newest_n'}
                  onChange={() => setMode('newest_n')}
                />{' '}
                Only the newest{' '}
                <input
                  type="number"
                  min={1}
                  aria-label="How many of the newest videos"
                  value={newestN}
                  onChange={event => setNewestN(Number(event.target.value) || 1)}
                  onFocus={() => setMode('newest_n')}
                />{' '}
                videos
              </label>
            )}
          </fieldset>

          <div className="button-box">
            <button type="button" disabled={loading || stale || items.length === 0} onClick={add}>
              Add
            </button>
            <span className="ux-muted">
              Checks only {items.length === 1 ? 'this link' : 'these links'}, at high priority.
            </span>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default AddDialog;
