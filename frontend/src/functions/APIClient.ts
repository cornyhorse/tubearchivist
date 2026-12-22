import defaultHeaders from '../configuration/defaultHeaders';
import getApiUrl from '../configuration/getApiUrl';
import getFetchCredentials from '../configuration/getFetchCredentials';
import logOut from '../api/actions/logOut';
import getCookie from './getCookie';
import describeErrorBody from './describeErrorBody';
import Routes from '../configuration/routes/RouteList';
import { useBackendStore } from '../stores/BackendStore';

interface ApiClientOptions extends Omit<RequestInit, 'body'> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: Record<string, unknown> | string;
}

/** what every failed request throws; status 0: the server couldn't be reached */
export interface ApiError {
  status: number;
  message: string;
}

export type ApiResponseType<T> = {
  data?: T;
  status: number;
};

const signedOut = (status: number): ApiError => {
  logOut();
  window.location.href = Routes.Login;
  return { status, message: 'You’re signed out.' };
};

/** ask the server; answers only when it worked, anything else is thrown as an ApiError */
const APIClient = async <T>(
  endpoint: string,
  { method = 'GET', body, headers = {}, ...options }: ApiClientOptions = {},
): Promise<ApiResponseType<T>> => {
  const apiUrl = getApiUrl();
  const csrfToken = getCookie('csrftoken');

  const response = await fetch(`${apiUrl}${endpoint}`, {
    method,
    headers: {
      ...defaultHeaders,
      ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
      ...headers,
    },
    credentials: getFetchCredentials(),
    body: body ? JSON.stringify(body) : undefined,
    ...options,
  }).catch(error => {
    console.error(`could not reach ${endpoint}`, error);
    throw { status: 0, message: 'The server can’t be reached.' } as ApiError;
  });

  const backendTimestamp = response.headers.get('X-Start-Timestamp');
  if (backendTimestamp) {
    const { setStartTimestamp } = useBackendStore.getState();
    setStartTimestamp(backendTimestamp);
  }

  const { status } = response;

  if (status === 401) throw signedOut(status);

  if (status >= 400) {
    const message = describeErrorBody(await response.json().catch(() => null));
    // signed in, but not allowed to do this: an error to show, not a reason to sign out
    if (status === 403 && !/permission/i.test(message)) throw signedOut(status);
    throw { status, message: message || `The server answered with error ${status}.` } as ApiError;
  }

  // expected empty response
  if (status === 204) return { data: undefined, status };

  try {
    return { data: await response.json(), status };
  } catch (error) {
    console.error(`error fetching data: ${error}`);
    throw { status, message: 'The server’s answer couldn’t be read.' } as ApiError;
  }
};

export default APIClient;
