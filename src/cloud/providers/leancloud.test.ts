import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LeanCloudProvider } from './leancloud';

const SESSION_KEY = 'killquestion.cloud.leancloud.session';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('LeanCloudProvider REST adapter', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_LEANCLOUD_APP_ID', 'test-app');
    vi.stubEnv('VITE_LEANCLOUD_APP_KEY', 'test-key');
    vi.stubEnv('VITE_LEANCLOUD_SERVER_URL', 'https://lc.example.test');
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('logs in with email/password and stores the session token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        objectId: 'u1',
        username: 'a@example.com',
        email: 'a@example.com',
        sessionToken: 'token-1',
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new LeanCloudProvider();
    const user = await provider.signIn('a@example.com', 'secret');

    expect(user.id).toBe('u1');
    expect(user.email).toBe('a@example.com');
    expect(localStorage.getItem(SESSION_KEY)).toContain('token-1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://lc.example.test/1.1/login');
    expect((init.headers as Record<string, string>)['X-LC-Id']).toBe('test-app');
  });

  it('loads the snapshot owned by the logged-in user', async () => {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        sessionToken: 'token-1',
        user: { objectId: 'u1', email: 'a@example.com' },
      }),
    );
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [{ objectId: 's1', payload: 'kq1:abc', clientUpdatedAt: 123, device: '手机' }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new LeanCloudProvider();
    const snapshot = await provider.loadSnapshot('u1');

    expect(snapshot).toEqual({ payload: 'kq1:abc', updatedAt: 123, device: '手机' });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('/1.1/classes/KQSnapshot');
    expect(url).toContain('owner');
  });

  it('creates a snapshot with an owner-only ACL when none exists', async () => {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        sessionToken: 'token-1',
        user: { objectId: 'u1', email: 'a@example.com' },
      }),
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ results: [] }))
      .mockResolvedValueOnce(jsonResponse({ objectId: 's1' }));
    vi.stubGlobal('fetch', fetchMock);

    const provider = new LeanCloudProvider();
    await provider.saveSnapshot('u1', { payload: 'kq1:abc', updatedAt: 123, device: '电脑' });

    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      owner: { objectId: string };
      ACL: Record<string, { read: boolean; write: boolean }>;
    };
    expect(body.owner.objectId).toBe('u1');
    expect(body.ACL.u1).toEqual({ read: true, write: true });
    expect(body.ACL['*']).toEqual({ read: false, write: false });
  });
});
