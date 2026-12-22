import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import EmbeddableVideoPlayer from './EmbeddableVideoPlayer';
import GoogleCast from './GoogleCast';
import VideoPlayer from './VideoPlayer';
import { VideoType } from '../pages/Home';
import { SponsorBlockType } from '../pages/Video';

const saveProgress = vi.fn();
vi.mock('../api/actions/updateVideoProgressById', () => ({
  default: (args: unknown) => saveProgress(args),
}));
const loadVideo = vi.fn();
vi.mock('../api/loader/loadVideoById', () => ({ default: (id: string) => loadVideo(id) }));
const loadPlaylist = vi.fn();
vi.mock('../api/loader/loadPlaylistById', () => ({ default: (id: string) => loadPlaylist(id) }));

const video = (id: string, playlist: string[] = []) =>
  ({
    youtube_id: id,
    title: `Video ${id}`,
    media_url: `/${id}.mp4`,
    vid_thumb_url: '/t.jpg',
    playlist,
    subtitles: [],
    channel: { channel_id: 'UC1', channel_name: 'Trains' },
    stats: { view_count: 1, like_count: 0, dislike_count: 0 },
    player: { watched: false, duration: 600, duration_str: '10:00', position: 0 },
  }) as unknown as VideoType;

beforeEach(() => {
  saveProgress.mockReset().mockResolvedValue({ data: {} });
  loadVideo.mockReset().mockImplementation(async id => ({ data: video(id, ['PL1']) }));
  loadPlaylist.mockReset().mockResolvedValue({
    data: { playlist_id: 'PL1', playlist_name: 'Best of', playlist_subscribed: true },
  });
  Element.prototype.scrollIntoView = vi.fn();
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(cleanup);

const element = () => document.querySelector('video') as HTMLVideoElement;

describe('VideoPlayer', () => {
  it('jumps when the address asks for another moment of the open video', () => {
    render(
      <MemoryRouter initialEntries={['/?videoId=a&t=00:00:10']}>
        <Link to="/?videoId=a&t=00:01:05">second hit</Link>
        <VideoPlayer video={video('a')} />
      </MemoryRouter>,
    );
    Object.defineProperty(element(), 'readyState', { value: 4 });
    fireEvent.click(screen.getByText('second hit'));
    expect(element().currentTime).toBe(65);
  });

  it('skips a segment once, so you can go back into it', async () => {
    const sponsorBlock = {
      is_enabled: true,
      has_unlocked: false,
      segments: [{ UUID: 's', actionType: 'skip', segment: [10, 20] }],
    } as unknown as SponsorBlockType;
    render(
      <MemoryRouter>
        <VideoPlayer video={video('a')} sponsorBlock={sponsorBlock} />
      </MemoryRouter>,
    );
    const at = async (time: number) => {
      element().currentTime = time;
      await act(async () => {
        fireEvent.timeUpdate(element());
      });
      return element().currentTime;
    };
    expect(await at(10.5)).toBe(20);
    expect(screen.getByText(/Skipped sponsor segment/)).toBeTruthy();
    expect(await at(12)).toBe(12);
    // from before it, it's skipped again
    expect(await at(5)).toBe(5);
    expect(await at(11)).toBe(20);
    expect(await at(35)).toBe(35);
    expect(screen.queryByText(/Skipped sponsor segment/)).toBeNull();
  });
});

describe('EmbeddableVideoPlayer', () => {
  const show = (id: string | null) => (
    <MemoryRouter>
      <EmbeddableVideoPlayer videoId={id} />
    </MemoryRouter>
  );

  it('plays the video even if its playlists can’t be loaded', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadPlaylist.mockRejectedValue({ status: 404, message: 'gone' });
    render(show('a'));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Video a' })).toBeTruthy());
    silence.mockRestore();
  });

  it('shows the video chosen last, whichever loads first', async () => {
    const answers: Record<string, (answer: unknown) => void> = {};
    loadVideo.mockImplementation(id => new Promise(resolve => (answers[id] = resolve)));
    const { rerender } = render(show('a'));
    rerender(show('b'));
    await act(async () => answers.b({ data: video('b') }));
    await act(async () => answers.a({ data: video('a') }));
    expect(screen.getByRole('link', { name: 'Video b' })).toBeTruthy();
    rerender(show(null));
    expect(element()).toBeNull();
  });

  it('says when the video can’t be loaded', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    loadVideo.mockRejectedValue({ status: 500, message: 'boom' });
    render(show('a'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('boom'));
    silence.mockRestore();
  });
});

describe('GoogleCast', () => {
  it('follows the video shown now and stops listening when it’s gone', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const player = {
      isConnected: false,
      isPaused: true,
      currentTime: 20,
      duration: 600,
      mediaInfo: { contentId: 'http://x/b.mp4' },
    };
    vi.stubGlobal('chrome', {
      cast: { media: {}, AutoJoinPolicy: {} },
    });
    vi.stubGlobal('cast', {
      framework: {
        CastContext: { getInstance: () => ({ setOptions: () => {} }) },
        RemotePlayer: function () {
          return player;
        },
        RemotePlayerController: function () {
          return {
            addEventListener: (event: string, listener: () => void) =>
              listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
            removeEventListener: (event: string, listener: () => void) =>
              listeners.get(event)?.delete(listener),
          };
        },
        RemotePlayerEventType: {
          IS_CONNECTED_CHANGED: 'connected',
          CURRENT_TIME_CHANGED: 'time',
          IS_PAUSED_CHANGED: 'paused',
        },
      },
    });

    const { rerender, unmount } = render(<GoogleCast video={video('a')} />);
    rerender(<GoogleCast video={video('b')} />);
    expect(listeners.get('time')?.size).toBe(1);
    await act(async () => listeners.get('time')?.forEach(listener => listener()));
    expect(saveProgress).toHaveBeenCalledWith({ youtubeId: 'b', currentProgress: 20 });
    unmount();
    expect([...listeners.values()].every(set => set.size === 0)).toBe(true);
    vi.unstubAllGlobals();
  });
});
