import { Link, useNavigate } from 'react-router-dom';
import logOut from '../api/actions/logOut';
import Routes from '../configuration/routes/RouteList';
import useIsAdmin from '../functions/useIsAdmin';
import { useUserAccountStore } from '../stores/UserAccountStore';
import ThemePicker from './ThemePicker';
import Icon from './ux/Icon';
import Menu, { MenuItem } from './ux/Menu';

/** who is signed in, the theme, settings and log out */
const UserMenu = () => {
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const { userAccount } = useUserAccountStore();

  return (
    <Menu label="Your account and theme" icon="user" className="nav-user">
      {close => (
        <>
          {userAccount?.name && (
            <p className="ux-menu-heading">
              Signed in as <strong>{userAccount.name}</strong>
            </p>
          )}
          <Link to={Routes.SettingsUser} className="ux-menu-item" onClick={close}>
            <Icon name="user" size={18} />
            <span>Your preferences</span>
          </Link>
          {isAdmin && (
            <Link to={Routes.Music} className="ux-menu-item phone-only" onClick={close}>
              <Icon name="music" size={18} />
              <span>Music</span>
            </Link>
          )}
          {isAdmin && (
            <Link to={Routes.Rules} className="ux-menu-item phone-only" onClick={close}>
              <Icon name="rules" size={18} />
              <span>Rules</span>
            </Link>
          )}
          <Link to={Routes.SettingsDashboard} className="ux-menu-item phone-only" onClick={close}>
            <Icon name="settings" size={18} />
            <span>Settings</span>
          </Link>
          <p className="ux-menu-heading">Theme</p>
          <ThemePicker />
          <hr />
          <MenuItem
            icon="logout"
            onClick={async () => {
              await logOut();
              navigate(Routes.Login);
            }}
          >
            Log out
          </MenuItem>
        </>
      )}
    </Menu>
  );
};

export default UserMenu;
