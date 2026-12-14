import { describe, expect, it, vi } from 'vitest';
import {
  RELEASES_API,
  checkForUpdate,
  fetchLatestRelease,
  isNewerVersion,
  parseVersion,
} from './update';

const RELEASE = {
  tag_name: 'v1.1.0',
  html_url: 'https://github.com/zmfk/KillQuestion/releases/tag/v1.1.0',
  published_at: '2026-12-14T00:00:00Z',
  assets: [
    { name: 'notes.txt', browser_download_url: 'https://example.com/notes.txt' },
    {
      name: 'KillQuestion-1.1.0.apk',
      browser_download_url: 'https://example.com/KillQuestion-1.1.0.apk',
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('版本号比较', () => {
  it('认 1.2.3 与 v1.2.3，别的一律当看不懂', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion(' V10.0.9 ')).toEqual([10, 0, 9]);
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('1.2.3-beta.1')).toBeNull();
    expect(parseVersion('latest')).toBeNull();
  });

  it('按 major / minor / patch 逐位比较', () => {
    expect(isNewerVersion('1.1.0', '1.0.8')).toBe(true);
    expect(isNewerVersion('1.10.0', '1.9.9')).toBe(true);
    expect(isNewerVersion('2.0.0', '1.99.99')).toBe(true);
    expect(isNewerVersion('1.0.8', '1.0.8')).toBe(false);
    expect(isNewerVersion('1.0.8', '1.1.0')).toBe(false);
    expect(isNewerVersion('1.0.9', '1.0.10')).toBe(false);
  });

  it('版本号看不懂时不误报有新版本', () => {
    expect(isNewerVersion('latest', '1.0.8')).toBe(false);
    expect(isNewerVersion('1.2.3', 'dev')).toBe(false);
  });
});

describe('读取 GitHub Release', () => {
  it('请求最新 Release 并挑出 APK 下载地址', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(RELEASE));
    const release = await fetchLatestRelease(fetcher);

    expect(fetcher).toHaveBeenCalledWith(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    expect(release).toEqual({
      version: '1.1.0',
      tag: 'v1.1.0',
      publishedAt: '2026-12-14T00:00:00Z',
      releaseUrl: 'https://github.com/zmfk/KillQuestion/releases/tag/v1.1.0',
      apkUrl: 'https://example.com/KillQuestion-1.1.0.apk',
      apkName: 'KillQuestion-1.1.0.apk',
    });
  });

  it('Release 没挂 APK 时只给出 Release 页，不编个地址', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      jsonResponse({ ...RELEASE, assets: [{ name: 'readme.md', browser_download_url: 'x' }] }),
    );
    const release = await fetchLatestRelease(fetcher);
    expect(release.apkUrl).toBeNull();
    expect(release.apkName).toBeNull();
    expect(release.releaseUrl).toContain('/releases/tag/v1.1.0');
  });

  it('限流、没发过版、其它错误各给一句能看懂的话', async () => {
    for (const [status, text] of [
      [403, '限流'],
      [429, '限流'],
      [404, '还没有发布过版本'],
      [500, 'HTTP 500'],
    ] as const) {
      const fetcher = vi.fn().mockResolvedValue(jsonResponse({}, status));
      await expect(fetchLatestRelease(fetcher)).rejects.toThrow(text);
    }
  });

  it('tag 不是版本号时直接报错，不拿它跟本地比', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ ...RELEASE, tag_name: 'nightly' }));
    await expect(fetchLatestRelease(fetcher)).rejects.toThrow('版本号看不懂');
  });

  it('网络不通时给一句能看懂的话', async () => {
    const fetcher = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(fetchLatestRelease(fetcher)).rejects.toThrow('连不上 GitHub');
  });
});

describe('检查更新', () => {
  it('最新版比当前新：hasUpdate 为 true', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(RELEASE));
    const status = await checkForUpdate('1.0.8', fetcher);
    expect(status.hasUpdate).toBe(true);
    expect(status.latest.version).toBe('1.1.0');
    expect(status.current).toBe('1.0.8');
  });

  it('已经是最新版：hasUpdate 为 false', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(RELEASE));
    const status = await checkForUpdate('1.1.0', fetcher);
    expect(status.hasUpdate).toBe(false);
  });

  it('本地比线上新（开发中）也不提示更新', async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse(RELEASE));
    const status = await checkForUpdate('1.2.0', fetcher);
    expect(status.hasUpdate).toBe(false);
  });
});
