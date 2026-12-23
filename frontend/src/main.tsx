import * as React from 'react';
import * as ReactDOM from 'react-dom/client';
import { createBrowserRouter, redirect, RouterProvider } from 'react-router-dom';
import Routes from './configuration/routes/RouteList';
import rootLoader, { rootShouldRevalidate } from './configuration/routes/rootLoader';
import './themes.css';
import './style.css';
import './ux.css';
import Base from './pages/Base';
import ErrorPage from './pages/ErrorPage';
import Login from './pages/Login';
import AdminPages from './components/AdminPages';
import lazyPage from './components/lazyPage';
import NotFound from './pages/NotFound';

const Home = lazyPage('Home', () => import('./pages/Home'));
const Video = lazyPage('Video', () => import('./pages/Video'));
const Channels = lazyPage('Channels', () => import('./pages/Channels'));
const ChannelBase = lazyPage('ChannelBase', () => import('./pages/ChannelBase'));
const ChannelVideo = lazyPage('ChannelVideo', () => import('./pages/ChannelVideo'));
const ChannelPlaylist = lazyPage('ChannelPlaylist', () => import('./pages/ChannelPlaylist'));
const ChannelAbout = lazyPage('ChannelAbout', () => import('./pages/ChannelAbout'));
const Playlists = lazyPage('Playlists', () => import('./pages/Playlists'));
const Playlist = lazyPage('Playlist', () => import('./pages/Playlist'));
const FoundVideos = lazyPage('FoundVideos', () => import('./pages/FoundVideos'));
const Queue = lazyPage('Queue', () => import('./pages/Queue'));
const Music = lazyPage('Music', () => import('./pages/Music'));
const Rules = lazyPage('Rules', () => import('./pages/Rules'));
const SettingsDownload = lazyPage('SettingsDownload', () => import('./pages/SettingsDownload'));
const SettingsWhen = lazyPage('SettingsWhen', () => import('./pages/SettingsWhen'));
const SettingsMediaServer = lazyPage(
  'SettingsMediaServer',
  () => import('./pages/SettingsMediaServer'),
);
const SettingsYouTube = lazyPage('SettingsYouTube', () => import('./pages/SettingsYouTube'));
const SettingsNotifications = lazyPage(
  'SettingsNotifications',
  () => import('./pages/SettingsNotifications'),
);
const SettingsMaintenance = lazyPage(
  'SettingsMaintenance',
  () => import('./pages/SettingsMaintenance'),
);
const Search = lazyPage('Search', () => import('./pages/Search'));
const SettingsDashboard = lazyPage('SettingsDashboard', () => import('./pages/SettingsDashboard'));
const SettingsUser = lazyPage('SettingsUser', () => import('./pages/SettingsUser'));
const About = lazyPage('About', () => import('./pages/About'));

const router = createBrowserRouter(
  [
    {
      path: Routes.Home,
      loader: rootLoader,
      shouldRevalidate: rootShouldRevalidate,
      element: <Base />,
      errorElement: <ErrorPage />,
      children: [
        {
          index: true,
          element: <Home />,
        },
        {
          path: Routes.Video(':videoId'),
          element: <Video />,
        },
        {
          path: Routes.Channels,
          element: <Channels />,
        },
        {
          path: Routes.Channel(':channelId'),
          element: <ChannelBase />,
          children: [
            {
              index: true,
              path: Routes.ChannelVideo(':channelId'),
              element: <ChannelVideo videoType="videos" />,
            },
            {
              path: Routes.ChannelStream(':channelId'),
              element: <ChannelVideo videoType="streams" />,
            },
            {
              path: Routes.ChannelShorts(':channelId'),
              element: <ChannelVideo videoType="shorts" />,
            },
            {
              path: Routes.ChannelPlaylist(':channelId'),
              element: <ChannelPlaylist />,
            },
            {
              path: Routes.ChannelAbout(':channelId'),
              element: <ChannelAbout />,
            },
          ],
        },
        {
          path: Routes.Playlists,
          element: <Playlists />,
        },
        {
          path: Routes.Playlist(':playlistId'),
          element: <Playlist />,
        },
        {
          element: <AdminPages />,
          children: [
            {
              path: Routes.Downloads,
              element: <FoundVideos />,
            },
            {
              path: Routes.Queue,
              element: <Queue />,
            },
            {
              path: Routes.Music,
              element: <Music />,
            },
            {
              path: Routes.Rules,
              element: <Rules />,
            },
            {
              path: Routes.SettingsDownload,
              element: <SettingsDownload />,
            },
            {
              path: Routes.SettingsWhen,
              element: <SettingsWhen />,
            },
            {
              path: Routes.SettingsMediaServer,
              element: <SettingsMediaServer />,
            },
            {
              path: Routes.SettingsYouTube,
              element: <SettingsYouTube />,
            },
            {
              path: Routes.SettingsNotifications,
              element: <SettingsNotifications />,
            },
            {
              path: Routes.SettingsMaintenance,
              element: <SettingsMaintenance />,
            },
          ],
        },
        {
          path: Routes.Search,
          element: <Search />,
        },
        {
          path: Routes.SettingsDashboard,
          element: <SettingsDashboard />,
        },
        {
          path: Routes.SettingsApplication,
          loader: () => redirect(Routes.SettingsDownload),
        },
        {
          path: Routes.SettingsScheduling,
          loader: () => redirect(Routes.SettingsWhen),
        },
        {
          path: Routes.SettingsActions,
          loader: () => redirect(Routes.SettingsMaintenance),
        },
        {
          path: Routes.SettingsUser,
          element: <SettingsUser />,
        },
        {
          path: Routes.About,
          element: <About />,
        },
      ],
    },
    {
      path: Routes.Login,
      element: <Login />,
      errorElement: <ErrorPage />,
    },
    {
      path: '*',
      element: <NotFound />,
      errorElement: <ErrorPage />,
    },
  ],
  { basename: import.meta.env.BASE_URL },
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
