import { FormEvent, useState } from 'react';
import { Link, NavLink, useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import Routes from '../configuration/routes/RouteList';
import useIsAdmin from '../functions/useIsAdmin';
import QueueIndicator from './QueueIndicator';
import UserMenu from './UserMenu';
import Icon, { IconName } from './ux/Icon';

type NavEntry = { to: string; label: string; icon: IconName; admin?: boolean; phone?: boolean };

const ENTRIES: NavEntry[] = [
  { to: Routes.Home, label: 'Home', icon: 'home', phone: true },
  { to: Routes.Channels, label: 'Channels', icon: 'channels', phone: true },
  { to: Routes.Playlists, label: 'Playlists', icon: 'playlists', phone: true },
  { to: Routes.Downloads, label: 'Found videos', icon: 'found', admin: true, phone: true },
  { to: Routes.Queue, label: 'Queue', icon: 'queue', admin: true, phone: true },
  // five fit in the phone's tab bar; these are in the user menu there
  { to: Routes.Music, label: 'Music', icon: 'music', admin: true },
  { to: Routes.Rules, label: 'Rules', icon: 'rules', admin: true },
];

/** search from any page; on the search page it shows what was searched */
const HeaderSearch = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const current = pathname === Routes.Search ? (searchParams.get('q') ?? '') : '';
  const [draft, setDraft] = useState({ from: current, text: current });
  // follow the address when it changes, keep what's typed otherwise
  const text = draft.from === current ? draft.text : current;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    navigate(`${Routes.Search}?q=${encodeURIComponent(text.trim())}`);
  };

  return (
    <form className="nav-search" role="search" onSubmit={submit}>
      <Icon name="search" size={18} />
      <input
        type="search"
        aria-label="Search your archive"
        placeholder="Search"
        value={text}
        onChange={event => setDraft({ from: current, text: event.target.value })}
      />
    </form>
  );
};

const Navigation = () => {
  const isAdmin = useIsAdmin();
  const { pathname } = useLocation();
  const entries = ENTRIES.filter(entry => !entry.admin || isAdmin);
  const onSearchPage = pathname === Routes.Search;

  return (
    <header className="top-nav">
      <a href="#content" className="skip-link">
        Skip to content
      </a>
      <div className="top-nav-inner">
        <Link to={Routes.Home} className="nav-logo" aria-label="TubeArchivist home" />
        <nav className="nav-items" aria-label="Main">
          {entries.map(entry => (
            <NavLink
              key={entry.to}
              to={entry.to}
              end={entry.to === Routes.Home}
              className={({ isActive }) =>
                `nav-item ${isActive ? 'active' : ''} ${entry.phone ? '' : 'not-phone'}`
              }
            >
              <Icon name={entry.icon} />
              <span>{entry.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="nav-tools">
          {!onSearchPage && <HeaderSearch />}
          <NavLink to={Routes.Search} className="nav-tool nav-search-link" aria-label="Search">
            <Icon name="search" />
          </NavLink>
          {isAdmin && <QueueIndicator />}
          <NavLink
            to={Routes.SettingsDashboard}
            className="nav-tool not-phone"
            aria-label="Settings"
            title="Settings"
          >
            <Icon name="settings" />
          </NavLink>
          <UserMenu />
        </div>
      </div>
    </header>
  );
};

export default Navigation;
