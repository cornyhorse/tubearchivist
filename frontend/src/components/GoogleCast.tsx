import { useCallback, useEffect, useRef, useState } from 'react';
import { VideoType } from '../pages/Home';
import updateVideoProgressById from '../api/actions/updateVideoProgressById';

const getURL = () => {
  return window.location.origin;
};

function shiftCurrentTime(contentCurrentTime: number | undefined) {
  if (contentCurrentTime === undefined) {
    return 0;
  }

  // Shift media back 3 seconds to prevent missing some of the content
  if (contentCurrentTime > 5) {
    return contentCurrentTime - 3;
  } else {
    return 0;
  }
}

const saveProgress = (youtubeId: string, currentProgress: number) =>
  updateVideoProgressById({ youtubeId, currentProgress }).then(
    ({ data }) => data,
    error => console.error('could not save the progress', error),
  );

async function castVideoProgress(
  player: {
    mediaInfo: { contentId: string | string[] };
    currentTime: number;
    duration: number;
  },
  video: VideoType | undefined,
  onWatchStateChanged?: (status: boolean) => void,
) {
  if (!video) {
    return;
  }
  const videoId = video.youtube_id;

  if (player.mediaInfo.contentId.includes(videoId)) {
    const currentTime = player.currentTime;
    const duration = player.duration;

    if (currentTime % 10 <= 1.0 && currentTime !== 0 && duration !== 0) {
      // Check progress every 10 seconds or else progress is checked a few times a second
      const data = await saveProgress(videoId, currentTime);

      if (data?.watched && video.player.watched !== data.watched) {
        onWatchStateChanged?.(true);
      }
    }
  }
}

async function castVideoPaused(
  player: {
    currentTime: number;
    duration: number;
    mediaInfo: { contentId: string | string[] } | null;
  },
  video: VideoType | undefined,
) {
  if (!video) {
    return;
  }

  const videoId = video?.youtube_id;

  const currentTime = player.currentTime;
  const duration = player.duration;

  if (player.mediaInfo != null) {
    if (player.mediaInfo.contentId.includes(videoId)) {
      if (currentTime !== 0 && duration !== 0) {
        await saveProgress(videoId, currentTime);
      }
    }
  }
}

type GoogleCastProps = {
  video?: VideoType;
  setRefresh?: () => void;
  onWatchStateChanged?: (status: boolean) => void;
};

const GoogleCast = ({ video, setRefresh, onWatchStateChanged }: GoogleCastProps) => {
  const [isConnected, setIsConnected] = useState(false);

  // the listeners below live as long as this component, across its videos
  const latest = useRef({ video, setRefresh, onWatchStateChanged });
  useEffect(() => {
    latest.current = { video, setRefresh, onWatchStateChanged };
  });

  useEffect(() => {
    // __onGCastApiAvailable is the google cast window hook ( source: https://developers.google.com/cast/docs/web_sender/integrate )
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const page = globalThis as any;
    let removeListeners = () => {};

    const setup = () => {
      const { cast, chrome } = page;

      cast.framework.CastContext.getInstance().setOptions({
        receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID, // Use built in receiver app on cast device, see https://developers.google.com/cast/docs/styled_receiver if you want to be able to add a theme, splash screen or watermark. Has a $5 one time fee.
        autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
      });

      const player = new cast.framework.RemotePlayer();
      const playerController = new cast.framework.RemotePlayerController(player);
      const { RemotePlayerEventType } = cast.framework;

      const listeners: [string, () => void][] = [
        // a connection to a cast device started or ended
        [RemotePlayerEventType.IS_CONNECTED_CHANGED, () => setIsConnected(player.isConnected)],
        [
          RemotePlayerEventType.CURRENT_TIME_CHANGED,
          () => castVideoProgress(player, latest.current.video, latest.current.onWatchStateChanged),
        ],
        [
          RemotePlayerEventType.IS_PAUSED_CHANGED,
          () => {
            castVideoPaused(player, latest.current.video);
            latest.current.setRefresh?.();
          },
        ],
      ];
      listeners.forEach(([event, listener]) => playerController.addEventListener(event, listener));
      removeListeners = () =>
        listeners.forEach(([event, listener]) =>
          playerController.removeEventListener(event, listener),
        );

      // connected on an earlier page; what already plays there isn't started again
      const playing = String(player.mediaInfo?.contentId ?? '');
      const videoId = latest.current.video?.youtube_id;
      if (player.isConnected && !(videoId && playing.includes(videoId))) setIsConnected(true);
    };

    const onAvailable = (isAvailable: boolean) => {
      if (isAvailable) setup();
    };

    // the script loads once per visit, so only the first player hears that it's ready
    if (page.cast?.framework) setup();
    else page.__onGCastApiAvailable = onAvailable;

    return () => {
      removeListeners();
      if (page.__onGCastApiAvailable === onAvailable) delete page.__onGCastApiAvailable;
    };
  }, []);

  const startPlayback = useCallback(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chrome = (globalThis as any).chrome;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cast = (globalThis as any).cast;
    const castSession = cast.framework.CastContext.getInstance().getCurrentSession();

    const mediaUrl = video?.media_url;
    const vidThumbUrl = video?.vid_thumb_url;
    const contentTitle = video?.title;
    const contentId = `${getURL()}${mediaUrl}`;
    const contentImage = `${getURL()}${vidThumbUrl}`;
    const contentType = 'video/mp4'; // Set content type, only videos right now so it is hard coded

    const contentSubtitles = [];
    const videoSubtitles = video?.subtitles; // Array of subtitles
    if (typeof videoSubtitles !== 'undefined') {
      for (let i = 0; i < videoSubtitles.length; i++) {
        const subtitle = new chrome.cast.media.Track(i, chrome.cast.media.TrackType.TEXT);

        subtitle.trackContentId = videoSubtitles[i].media_url;
        subtitle.trackContentType = 'text/vtt';
        subtitle.subtype = chrome.cast.media.TextTrackType.SUBTITLES;
        subtitle.name = videoSubtitles[i].name;
        subtitle.language = videoSubtitles[i].lang;
        subtitle.customData = null;

        contentSubtitles.push(subtitle);
      }
    }

    const mediaInfo = new chrome.cast.media.MediaInfo(contentId, contentType); // Create MediaInfo var that contains url and content type
    // mediaInfo.streamType = chrome.cast.media.StreamType.BUFFERED; // Set type of stream, BUFFERED, LIVE, OTHER
    mediaInfo.metadata = new chrome.cast.media.GenericMediaMetadata(); // Create metadata var and add it to MediaInfo
    mediaInfo.metadata.title = contentTitle?.replace('&amp;', '&'); // Set the video title
    mediaInfo.metadata.images = [new chrome.cast.Image(contentImage)]; // Set the video thumbnail
    // mediaInfo.textTrackStyle = new chrome.cast.media.TextTrackStyle();
    mediaInfo.tracks = contentSubtitles;

    const request = new chrome.cast.media.LoadRequest(mediaInfo); // Create request with the previously set MediaInfo.
    // request.queueData = new chrome.cast.media.QueueData(); // See https://developers.google.com/cast/docs/reference/web_sender/chrome.cast.media.QueueData for playlist support.
    request.currentTime = shiftCurrentTime(video?.player?.position); // Set video start position based on the browser video position
    // request.activeTrackIds = contentActiveSubtitle; // Set active subtitle based on video player

    castSession.loadMedia(request).then(
      function () {},
      function (error: { code: string }) {
        console.error('cast failed', error, 'Error code: ' + error.code);
      },
    ); // Send request to cast device

    // Do not add videoProgress?.position, this will cause loops!
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video?.media_url, video?.subtitles, video?.title, video?.vid_thumb_url]);

  useEffect(() => {
    if (isConnected) {
      startPlayback();
    }
  }, [isConnected, startPlayback]);

  if (!video) {
    return <p>Video for cast not found...</p>;
  }

  return (
    <div>
      <script
        async
        type="text/javascript"
        src="https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1"
      />

      {/* @ts-expect-error React does not know what to do with the google-cast-launcher, but it works. */}
      <google-cast-launcher id="castbutton"></google-cast-launcher>
    </div>
  );
};

export default GoogleCast;
