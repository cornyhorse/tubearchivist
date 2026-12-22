import { NavLink } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import useIsAdmin from '../functions/useIsAdmin';

const ADMIN_PAGES = [
  { to: Routes.SettingsDownload, label: 'What to download' },
  { to: Routes.SettingsWhen, label: 'When' },
  { to: Routes.SettingsMediaServer, label: 'Media server' },
  { to: Routes.SettingsYouTube, label: 'YouTube access' },
  { to: Routes.SettingsNotifications, label: 'Notifications' },
  { to: Routes.SettingsMaintenance, label: 'Maintenance' },
];

const SettingsNavigation = () => {
  const isAdmin = useIsAdmin();

  return (
    <nav className="page-tabs" aria-label="Settings">
      <NavLink to={Routes.SettingsDashboard} end>
        Dashboard
      </NavLink>
      <NavLink to={Routes.SettingsUser}>Your preferences</NavLink>
      {isAdmin &&
        ADMIN_PAGES.map(page => (
          <NavLink key={page.to} to={page.to}>
            {page.label}
          </NavLink>
        ))}
    </nav>
  );
};

export default SettingsNavigation;
