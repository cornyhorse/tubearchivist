import { MusicAlbum, MusicTrack } from '../../api/ux/client';

/** where an album is, in a few words */
export const STATE_LABEL: Record<MusicAlbum['state'], string> = {
  downloading: 'Downloading',
  stopped: 'Stopped',
  incomplete: 'Songs missing',
  ready: 'Going to utunes',
  processing: 'utunes is reading it',
  review: 'Waiting for you in utunes',
  landed: 'In your library',
  returned: 'Came back from utunes',
  removed: 'Not kept',
};

export const TRACK_LABEL: Record<MusicTrack['status'], string> = {
  wanted: 'To download',
  downloaded: 'Downloaded',
  failed: 'Failed',
  landed: 'In your library',
  not_landed: 'Not added',
  removed: 'Not kept',
};

/** what became of finished metadata, while a person has something to do in utunes */
export const approvalText = (album: MusicAlbum) => {
  if (album.state !== 'review' || !album.approval) return '';
  if (album.approval === 'approved') {
    return ['Approved, ready to land', album.approval_note].filter(Boolean).join('. ');
  }
  return `On the Pending page: ${album.approval_note}`;
};

/** the title as a person changed it, or else YouTube's */
export const titleOf = (album: MusicAlbum) => album.edits.album || album.title;

/** TA or utunes is busy with it: look again soon */
export const isMoving = (album: MusicAlbum) =>
  ['downloading', 'ready', 'processing'].includes(album.state);

export const songs = (count: number) => `${count} song${count === 1 ? '' : 's'}`;
