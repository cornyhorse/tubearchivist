import { redirect } from 'react-router-dom';
import loadAppsettingsConfig from '../../api/loader/loadAppsettingsConfig';
import loadAuth from '../../api/loader/loadAuth';
import loadUserAccount from '../../api/loader/loadUserAccount';
import loadUserMeConfig from '../../api/loader/loadUserConfig';
import Routes from './RouteList';

/** one part that fails leaves the others alone; Base falls back to the defaults for it */
const orNothing = <T>(request: Promise<{ data?: T }>): Promise<T | undefined> =>
  request.then(
    ({ data }) => data,
    error => {
      console.error('could not load the settings', error);
      return undefined;
    },
  );

/** who is signed in and their settings, once per visit; sends everyone else to the login */
const rootLoader = async () => {
  let authData = null;

  try {
    const auth = await loadAuth();
    if (auth.status === 403) {
      return redirect(Routes.Login);
    }

    authData = await auth.json();
  } catch (error) {
    console.error('could not reach the server', error);
    return redirect(Routes.Login);
  }

  const [userConfig, userAccount, appSettings] = await Promise.all([
    orNothing(loadUserMeConfig()),
    orNothing(loadUserAccount()),
    orNothing(loadAppsettingsConfig()),
  ]);

  return { userConfig, userAccount, appSettings, auth: authData };
};

/**
 * Not again while moving around: the stores hold the answers and every save
 * updates them. Coming from the login page always loads.
 */
export const rootShouldRevalidate = () => false;

export default rootLoader;
