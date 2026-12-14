import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UpdateNotice } from './UpdateNotice';

const platform = vi.hoisted(() => ({ native: false }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
}));

const RELEASE = {
  tag_name: 'v1.1.0',
  html_url: 'https://github.com/zmfk/KillQuestion/releases/tag/v1.1.0',
  published_at: '2026-12-14T00:00:00Z',
  assets: [
    {
      name: 'KillQuestion-1.1.0.apk',
      browser_download_url: 'https://example.com/KillQuestion-1.1.0.apk',
    },
  ],
};

function mockGitHub(body: unknown = RELEASE, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('页脚的检查更新', () => {
  beforeEach(() => {
    platform.native = false;
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('网页版不自动发请求，点「检查更新」才查，有新版本提示刷新', async () => {
    const fetchMock = mockGitHub();
    render(<UpdateNotice currentVersion="1.0.8" />);
    expect(screen.getByText('KillQuestion v1.0.8')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: '检查更新' }));
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('发现新版本 v1.1.0');
    expect(banner).toHaveTextContent('刷新页面即可');
    expect(screen.getByRole('button', { name: '刷新页面' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: '下载 APK' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('安卓端启动时自动检查，发现新版本给出 APK 下载链接', async () => {
    platform.native = true;
    const fetchMock = mockGitHub();
    render(<UpdateNotice currentVersion="1.0.8" />);
    const banner = await screen.findByRole('status');
    expect(banner).toHaveTextContent('发现新版本 v1.1.0');
    const link = screen.getByRole('link', { name: '下载 APK' });
    expect(link).toHaveAttribute('href', 'https://example.com/KillQuestion-1.1.0.apk');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('当天已经自动查过就不再打 GitHub 接口', async () => {
    platform.native = true;
    const fetchMock = mockGitHub();
    render(<UpdateNotice currentVersion="1.0.8" />);
    await screen.findByRole('status');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    cleanup();
    render(<UpdateNotice currentVersion="1.0.8" />);
    await waitFor(() => expect(screen.getByText('KillQuestion v1.0.8')).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('已经是最新版就说一句，不弹横幅', async () => {
    mockGitHub({ ...RELEASE, tag_name: 'v1.0.8' });
    render(<UpdateNotice currentVersion="1.0.8" />);
    await userEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(await screen.findByText('已是最新版本')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('查不到时把原因写在页脚，不弹横幅', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    render(<UpdateNotice currentVersion="1.0.8" />);
    await userEvent.click(screen.getByRole('button', { name: '检查更新' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('连不上 GitHub，检查网络后再试');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('点「稍后」可以关掉横幅', async () => {
    platform.native = true;
    mockGitHub();
    render(<UpdateNotice currentVersion="1.0.8" />);
    await screen.findByRole('status');
    await userEvent.click(screen.getByRole('button', { name: '稍后' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Release 没挂 APK 时退回 Release 页面', async () => {
    platform.native = true;
    mockGitHub({ ...RELEASE, assets: [] });
    render(<UpdateNotice currentVersion="1.0.8" />);
    await screen.findByRole('status');
    const link = screen.getByRole('link', { name: '打开 Release' });
    expect(link).toHaveAttribute(
      'href',
      'https://github.com/zmfk/KillQuestion/releases/tag/v1.1.0',
    );
  });
});
