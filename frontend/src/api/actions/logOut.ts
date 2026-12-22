import defaultHeaders from '../../configuration/defaultHeaders';
import getApiUrl from '../../configuration/getApiUrl';
import getFetchCredentials from '../../configuration/getFetchCredentials';
import getCookie from '../../functions/getCookie';

/** end the session; not through APIClient, which logs out itself when the session is over */
const logOut = async () => {
  try {
    await fetch(`${getApiUrl()}/api/user/logout/`, {
      method: 'POST',
      headers: { ...defaultHeaders, 'X-CSRFToken': getCookie('csrftoken') || '' },
      credentials: getFetchCredentials(),
    });
  } catch (error) {
    console.error('could not log out', error);
  }
};

export default logOut;
