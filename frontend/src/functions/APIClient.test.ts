import { afterEach, describe, expect, it, vi } from 'vitest';
import APIClient from './APIClient';
import logOut from '../api/actions/logOut';

const answer = (status: number, body: object | string) => {
  const fetchMock = vi.fn<(url: string) => Promise<Response>>(
    async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe('APIClient', () => {
  it('reports a missing permission instead of signing the person out', async () => {
    answer(403, { detail: 'You do not have permission to perform this action.' });
    const before = window.location.href;
    await expect(APIClient('/api/x/')).rejects.toMatchObject({ status: 403 });
    expect(window.location.href).toBe(before);
  });

  it.each([
    [400, { error: 'bad regex' }, 'bad regex'],
    [400, { page_size: ['Too big.', 'Really.'] }, 'page size: Too big.; page size: Really.'],
    [400, { downloads: { format: ['Not valid.'] } }, 'downloads: format: Not valid.'],
    [400, { non_field_errors: ['Pick one.'] }, 'Pick one.'],
    [400, { jobs: [], errors: [{ url: 'x', error: 'not a link' }] }, 'x: not a link'],
    [404, { detail: 'Not found.' }, 'Not found.'],
    [409, { error: 'not allowed now' }, 'not allowed now'],
    [429, { error: 'slow down' }, 'slow down'],
    [502, '<html>Bad gateway</html>', 'The server answered with error 502.'],
  ])('throws the reason of a %s', async (status, body, message) => {
    answer(status, body);
    await expect(APIClient('/api/x/')).rejects.toEqual({ status, message });
  });

  it('takes a good answer that has an error field as data', async () => {
    answer(200, { id: 1, error: 'failed before' });
    await expect(APIClient('/api/x/')).resolves.toEqual({
      status: 200,
      data: { id: 1, error: 'failed before' },
    });
  });

  it('says when the server can’t be reached or doesn’t answer in JSON', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    answer(200, '<html>');
    await expect(APIClient('/api/x/')).rejects.toMatchObject({ message: /couldn’t be read/ });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(APIClient('/api/x/')).rejects.toMatchObject({ message: /can’t be reached/ });
    // logging out doesn't depend on it either
    await expect(logOut()).resolves.toBeUndefined();
    silence.mockRestore();
  });

  it('logs out once when the session is over, even if that is refused too', async () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = answer(401, { detail: 'Invalid token.' });
    await expect(APIClient('/api/x/')).rejects.toMatchObject({ status: 401 });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(fetchMock.mock.calls.map(([url]) => url.replace(/^https?:\/\/[^/]+/, ''))).toEqual([
      '/api/x/',
      '/api/user/logout/',
    ]);
    silence.mockRestore();
  });
});
