import { MusicAlbumDetail, MusicEdits, MusicPreview } from '../../api/ux/client';

type Kind = MusicPreview['kind'];
/** the form holds text, as it is typed */
export type AlbumForm = { album: string; album_artist: string; year: string; genre: string };
export type TrackForm = { title: string; artists: string; album: string; track: string };
export type MetadataForm = { album: AlbumForm; tracks: Record<string, TrackForm> };

/** what YouTube says; what isn't known before the download is empty */
export type Original = MetadataForm & {
  kind: Kind;
  songs: { youtube_id: string; position: number }[];
};

export const SEPARATOR = '; ';
const text = (value: string | number | null | undefined) => (value ? String(value) : '');

/** year: known when the album was picked from an artist's list */
export const originalOfPreview = (preview: MusicPreview, year?: number | null): Original => {
  const isAlbum = preview.kind === 'album';
  return {
    kind: preview.kind,
    songs: preview.tracks,
    album: {
      album: isAlbum ? preview.title : '',
      album_artist: preview.artist,
      year: text(year),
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
    songs: album.tracks,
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

/** YouTube's metadata with the changes that were made before */
export const formOf = (original: Original, edits: MusicEdits): MetadataForm => {
  const form: MetadataForm = {
    album: {
      album: edits.album?.album || original.album.album,
      album_artist: edits.album?.album_artist || original.album.album_artist,
      year: text(edits.album?.year) || original.album.year,
      genre: edits.album?.genre || original.album.genre,
    },
    tracks: { ...original.tracks },
  };
  for (const edit of edits.tracks ?? []) {
    const track = original.tracks[edit.youtube_id];
    if (!track) continue;
    form.tracks[edit.youtube_id] = {
      title: edit.title || track.title,
      artists: edit.artists?.join(SEPARATOR) || track.artists,
      album: edit.album || track.album,
      track: text(edit.track) || track.track,
    };
  }
  return form;
};

/** only what is different from YouTube; an emptied field is YouTube's again */
const changed = <T extends Record<string, string>>(form: T, original: T): Partial<T> =>
  Object.fromEntries(
    Object.entries(form)
      .map(([key, value]) => [key, value.trim()])
      .filter(([key, value]) => value && value !== original[key]),
  ) as Partial<T>;

export const editsOf = (
  form: MetadataForm,
  original: Original,
  /** what was changed another way, e.g. by an agent, and has no field here */
  before: MusicEdits = {},
): MusicEdits => {
  const { year, ...album } = changed(form.album, original.album);
  const tracks = original.songs.map(({ youtube_id }) => {
    const { artists, track, ...rest } = changed(
      form.tracks[youtube_id],
      original.tracks[youtube_id],
    );
    const { genre, year, album_artist } =
      before.tracks?.find(edit => edit.youtube_id === youtube_id) ?? {};
    return {
      ...(genre && { genre }),
      ...(year && { year }),
      ...(album_artist && { album_artist }),
      ...rest,
      ...(artists && {
        artists: artists
          .split(';')
          .map(name => name.trim())
          .filter(Boolean),
      }),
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
