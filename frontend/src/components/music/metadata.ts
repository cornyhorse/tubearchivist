import { MusicAlbumDetail, MusicEdits, MusicPreview } from '../../api/ux/client';

type Kind = MusicPreview['kind'];
/** the fields hold text, as it is typed */
export type AlbumFields = { album: string; album_artist: string; year: string; genre: string };
export type TrackFields = { title: string; artists: string; album: string; track: string };

/**
 * Only what a person typed, now or the last time. A field that isn't in it shows
 * what YouTube says; one that was emptied is left to YouTube. It doesn't matter
 * whether a value is the same as YouTube's: the listing of an album and its
 * songs don't always say the same.
 */
export type MetadataForm = {
  album: Partial<AlbumFields>;
  tracks: Record<string, Partial<TrackFields>>;
};

/** what YouTube says; what isn't known before the download is empty */
export type Original = {
  album: AlbumFields;
  tracks: Record<string, TrackFields>;
  kind: Kind;
  songs: { youtube_id: string; position: number }[];
};

export const SEPARATOR = '; ';
const text = (value: string | number | null | undefined) => (value ? String(value) : '');

export const originalOfPreview = (preview: MusicPreview): Original => {
  const isAlbum = preview.kind === 'album';
  return {
    kind: preview.kind,
    songs: preview.tracks,
    album: {
      album: isAlbum ? preview.title : '',
      album_artist: preview.artist,
      year: '',
      genre: '',
    },
    tracks: Object.fromEntries(
      preview.tracks.map(track => [
        track.youtube_id,
        {
          title: track.title,
          artists: track.artist,
          album: '',
          track: isAlbum ? text(track.position) : '',
        },
      ]),
    ),
  };
};

export const originalOfAlbum = (album: MusicAlbumDetail): Original => {
  const isAlbum = album.kind === 'album';
  const isSong = album.kind === 'song';
  const song = album.tracks[0]?.tags;
  return {
    kind: album.kind,
    // utunes has the others, its own editor is the place for them
    songs: album.tracks.filter(track => track.status !== 'landed'),
    album: {
      album: isAlbum ? album.title : text(isSong ? song?.album : ''),
      album_artist: album.artist,
      year: text(album.year),
      genre: '',
    },
    tracks: Object.fromEntries(
      album.tracks.map(track => [
        track.youtube_id,
        {
          title: track.tags.title || track.title,
          artists: track.tags.artists?.join(SEPARATOR) || track.artist,
          album: text(track.tags.album),
          track: text(isAlbum ? track.position : track.tags.track),
        },
      ]),
    ),
  };
};

/** the changes that were made the last time */
export const formOf = (edits: MusicEdits, year?: number | null): MetadataForm => {
  const { year: changedYear, ...album } = edits.album ?? {};
  // the songs don't always say the year that the artist's list has
  const known = text(changedYear ?? year);
  return {
    album: { ...album, ...(known && { year: known }) },
    tracks: Object.fromEntries(
      (edits.tracks ?? []).map(({ youtube_id, title, artists, album: name, track }) => [
        youtube_id,
        {
          ...(title && { title }),
          ...(artists?.length && { artists: artists.join(SEPARATOR) }),
          ...(name && { album: name }),
          ...(track && { track: String(track) }),
        },
      ]),
    ),
  };
};

const filled = <T extends object>(fields: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(fields)
      .map(([key, value]) => [key, String(value).trim()])
      .filter(([, value]) => value),
  ) as Partial<T>;

export const editsOf = (
  form: MetadataForm,
  /** what was changed another way, e.g. by an agent, and has no field here */
  before: MusicEdits,
): MusicEdits => {
  const { year, ...album } = filled(form.album);
  const others = new Map(before.tracks?.map(edit => [edit.youtube_id, edit]));
  const ids = new Set([...others.keys(), ...Object.keys(form.tracks)]);
  const tracks = [...ids].map(youtube_id => {
    const { artists, track, ...rest } = filled(form.tracks[youtube_id] ?? {});
    const { genre, year: ofSong, album_artist } = others.get(youtube_id) ?? {};
    const names = (artists ?? '')
      .split(';')
      .map(name => name.trim())
      .filter(Boolean);
    return {
      ...(genre && { genre }),
      ...(ofSong && { year: ofSong }),
      ...(album_artist && { album_artist }),
      ...rest,
      ...(names.length > 0 && { artists: names }),
      ...(track && { track: Number(track) }),
      youtube_id,
    };
  });
  return {
    album: { ...album, ...(year && { year: Number(year) }) },
    // the id alone is no change
    tracks: tracks.filter(track => Object.keys(track).length > 1),
  };
};
