import { afterEach, describe, expect, it, vi } from 'vitest';
import APIClient from './APIClient';

const answer = (status: number, body: object) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

afterEach(() => vi.unstubAllGlobals());

describe('APIClient', () => {
  it('reports a missing permission instead of signing the person out', async () => {
    answer(403, { detail: 'You do not have permission to perform this action.' });
    const before = window.location.href;
    await expect(APIClient('/api/x/')).rejects.toMatchObject({ status: 403 });
    expect(window.location.href).toBe(before);
  });
});
