/**
 * 检查更新：去 GitHub 读本仓库最新的 Release，和当前版本比一下。
 *
 * 只做「拿数据 + 比较」，不发请求之外的事，也不碰 DOM 与 Capacitor，
 * 这样页面、测试、以后的启动检查都共用同一套口径。
 */
export const RELEASES_API = 'https://api.github.com/repos/zmfk/KillQuestion/releases/latest';
export const RELEASES_PAGE = 'https://github.com/zmfk/KillQuestion/releases';

export interface LatestRelease {
  /** 去掉 v 前缀的版本号，例如 1.1.0 */
  version: string;
  /** Release 的原始 tag，例如 v1.1.0 */
  tag: string;
  publishedAt: string | null;
  releaseUrl: string;
  /** Release 里最新那份 APK 的下载地址；没挂 APK 时为 null */
  apkUrl: string | null;
  apkName: string | null;
}

export interface UpdateStatus {
  current: string;
  latest: LatestRelease;
  hasUpdate: boolean;
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** 只认 `1.2.3` / `v1.2.3`；预发布之类暂时不参与比较，宁可当看不懂也不误报 */
export function parseVersion(value: string): [number, number, number] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/i.exec(value.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

function pickApk(assets: unknown): { name: string; url: string } | null {
  if (!Array.isArray(assets)) return null;
  for (const item of assets) {
    if (!item || typeof item !== 'object') continue;
    const asset = item as { name?: unknown; browser_download_url?: unknown };
    if (
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.apk') &&
      typeof asset.browser_download_url === 'string'
    ) {
      return { name: asset.name, url: asset.browser_download_url };
    }
  }
  return null;
}

export async function fetchLatestRelease(fetcher: Fetcher = fetch): Promise<LatestRelease> {
  let response: Response;
  try {
    response = await fetcher(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
  } catch {
    throw new Error('连不上 GitHub，检查网络后再试');
  }

  if (!response.ok) {
    if (response.status === 403 || response.status === 429) {
      throw new Error('GitHub 接口被限流了，过一会儿再试');
    }
    if (response.status === 404) throw new Error('还没有发布过版本');
    throw new Error(`查询更新失败（HTTP ${response.status}）`);
  }

  let raw: unknown;
  try {
    raw = await response.json();
  } catch {
    throw new Error('GitHub 返回的内容看不懂');
  }
  const data = (raw ?? {}) as {
    tag_name?: unknown;
    html_url?: unknown;
    published_at?: unknown;
    assets?: unknown;
  };
  const tag = typeof data.tag_name === 'string' ? data.tag_name : '';
  const version = tag.replace(/^v/i, '');
  if (!parseVersion(version)) {
    throw new Error(`最新 Release 的版本号看不懂：${tag || '（空）'}`);
  }
  const apk = pickApk(data.assets);
  return {
    version,
    tag,
    publishedAt: typeof data.published_at === 'string' ? data.published_at : null,
    releaseUrl: typeof data.html_url === 'string' ? data.html_url : `${RELEASES_PAGE}/latest`,
    apkUrl: apk?.url ?? null,
    apkName: apk?.name ?? null,
  };
}

export async function checkForUpdate(
  current: string,
  fetcher: Fetcher = fetch,
): Promise<UpdateStatus> {
  const latest = await fetchLatestRelease(fetcher);
  return { current, latest, hasUpdate: isNewerVersion(latest.version, current) };
}
