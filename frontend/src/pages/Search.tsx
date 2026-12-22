import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import loadSearch, { SearchResultsType } from '../api/loader/loadSearch';
import VideoList from '../components/VideoList';
import ChannelList from '../components/ChannelList';
import PlaylistList from '../components/PlaylistList';
import SubtitleList from '../components/SubtitleList';
import EmbeddableVideoPlayer from '../components/EmbeddableVideoPlayer';
import SearchExampleQueries from '../components/SearchExampleQueries';
import LoadingIndicator from '../components/LoadingIndicator';
import { ChipOption, FilterChips } from '../components/ux/Controls';
import { useUserConfigStore } from '../stores/UserConfigStore';
import { hasKeyword, SearchKind, toSearchQuery } from '../functions/searchQuery';

const KINDS: ChipOption<SearchKind>[] = [
  { value: 'all', label: 'Everything' },
  { value: 'video', label: 'Videos' },
  { value: 'channel', label: 'Channels' },
  { value: 'playlist', label: 'Playlists' },
  { value: 'full', label: 'Subtitles', help: 'What was said in the videos' },
];

const isKind = (value: string | null): value is SearchKind =>
  KINDS.some(kind => kind.value === value);

type Outcome = { query: string; results?: SearchResultsType['results']; error?: string };

/** the search lives in the address (?q=…&in=…), so it can be linked and survives Back */
const Search = () => {
  const { userConfig } = useUserConfigStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const videoId = searchParams.get('videoId');
  const term = searchParams.get('q') ?? '';
  const kindParam = searchParams.get('in');
  const kind = isKind(kindParam) ? kindParam : 'all';
  const query = toSearchQuery(term, kind);

  // what's typed, until it reaches the address; a new address (Back, the header) wins
  const [draft, setDraft] = useState({ from: term, text: term });
  const text = draft.from === term ? draft.text : term;
  const [outcome, setOutcome] = useState<Outcome>({ query: '' });
  const [refresh, setRefresh] = useState(0);

  const update = (changes: Record<string, string>, replace: boolean) =>
    setSearchParams(
      params => {
        const next = new URLSearchParams(params);
        Object.entries(changes).forEach(([key, value]) =>
          value ? next.set(key, value) : next.delete(key),
        );
        next.delete('videoId');
        next.delete('t');
        return next;
      },
      { replace },
    );

  const commit = (value: string, replace: boolean) => {
    if (value.trim() === term) return;
    setDraft({ from: value.trim(), text: value });
    update({ q: value.trim() }, replace);
  };

  // search as you type
  useEffect(() => {
    if (text.trim() === term) return;
    const timer = setTimeout(() => commit(text, true), 400);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, term]);

  useEffect(() => {
    if (!query) return;
    let current = true;
    (async () => {
      try {
        const { data, error } = await loadSearch(query);
        // an answer to an older search must not replace a newer one
        if (current) setOutcome({ query, results: data?.results, error: error?.error });
      } catch (thrown) {
        const message = (thrown as { message?: string })?.message ?? 'The search failed.';
        if (current) setOutcome({ query, error: message });
      }
    })();
    return () => {
      current = false;
    };
    // the player opening or closing changes what's watched
  }, [query, refresh, videoId]);

  const reload = () => setRefresh(count => count + 1);
  const searching = query !== '' && outcome.query !== query;
  const results = query !== '' && !searching ? outcome.results : undefined;
  const found = {
    videos: results?.video_results ?? [],
    channels: results?.channel_results ?? [],
    playlists: results?.playlist_results ?? [],
    subtitles: results?.fulltext_results ?? [],
  };
  const total = Object.values(found).reduce((sum, list) => sum + list.length, 0);

  return (
    <>
      <title>{term ? `TA | Search: ${term}` : 'TA | Search'}</title>

      <EmbeddableVideoPlayer videoId={videoId} />

      <div className="boxed-content">
        <div className="title-bar">
          <h1>Search</h1>
        </div>
        <form
          role="search"
          className="search-form"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            commit(text, false);
          }}
        >
          <label htmlFor="search-archive">Search your archive</label>
          <div className="search-field">
            <input
              id="search-archive"
              type="search"
              autoFocus
              autoComplete="off"
              value={text}
              onChange={event => setDraft({ from: term, text: event.target.value })}
            />
            <button type="submit" className="primary">
              Search
            </button>
          </div>
        </form>
        {hasKeyword(term) ? (
          <p className="ux-muted">The search word before the colon decides where to look.</p>
        ) : (
          <FilterChips
            label="Search in"
            options={KINDS}
            value={kind}
            onChange={value => {
              // with what's typed but not searched yet, in one change of the address
              setDraft({ from: text.trim(), text });
              update({ q: text.trim(), in: value === 'all' ? '' : value }, false);
            }}
          />
        )}

        <div aria-live="polite">
          {searching && <LoadingIndicator />}
          {query && !searching && outcome.error && (
            <p className="ux-error-text">The search didn’t work: {outcome.error}</p>
          )}
          {results && total === 0 && (
            <p className="ux-empty-state">
              Nothing found for “{term}”.
              {kind !== 'full' && ' To look in what was said, choose Subtitles.'}
            </p>
          )}
        </div>

        {found.videos.length > 0 && (
          <section className="search-section" aria-labelledby="found-videos">
            <h2 id="found-videos">Videos</h2>
            <VideoList
              videoList={found.videos}
              viewStyle={userConfig.view_style_home}
              refreshVideoList={reload}
            />
          </section>
        )}
        {found.channels.length > 0 && (
          <section className="search-section" aria-labelledby="found-channels">
            <h2 id="found-channels">Channels</h2>
            <ChannelList channelList={found.channels} refreshChannelList={reload} />
          </section>
        )}
        {found.playlists.length > 0 && (
          <section className="search-section" aria-labelledby="found-playlists">
            <h2 id="found-playlists">Playlists</h2>
            <PlaylistList playlistList={found.playlists} setRefresh={reload} />
          </section>
        )}
        {found.subtitles.length > 0 && (
          <section className="search-section" aria-labelledby="found-subtitles">
            <h2 id="found-subtitles">In subtitles</h2>
            <SubtitleList subtitleList={found.subtitles} />
          </section>
        )}

        <details className="ux-panel search-tips">
          <summary>Search tips</summary>
          <SearchExampleQueries />
        </details>
      </div>
    </>
  );
};

export default Search;
