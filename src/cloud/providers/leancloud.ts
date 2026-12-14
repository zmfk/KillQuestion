import { readCloudEnv, isLeanCloudConfigured } from '../config';
import { CloudError } from '../types';
import type { CloudProvider, CloudSnapshot, CloudUser } from '../types';

const SESSION_KEY = 'killquestion.cloud.leancloud.session';
const CLASS_NAME = 'KQSnapshot';
const MAX_PAYLOAD = 120_000;

interface LeanCloudUser {
  objectId: string;
  username?: string;
  email?: string;
  sessionToken?: string;
}

interface LeanCloudRow {
  objectId: string;
  payload?: unknown;
  clientUpdatedAt?: unknown;
  device?: unknown;
}

interface LeanCloudList<T> {
  results: T[];
}

interface StoredSession {
  sessionToken: string;
  user: LeanCloudUser;
}

function toUser(raw: LeanCloudUser): CloudUser {
  const email = raw.email ?? raw.username ?? '';
  return {
    id: raw.objectId,
    email,
    displayName: email || raw.objectId.slice(0, 8),
  };
}

export class LeanCloudProvider implements CloudProvider {
  readonly id = 'leancloud' as const;
  readonly label = 'LeanCloud';
  readonly capabilities = { email: true, phone: false, oauth: [] };
  readonly configured: boolean;
  private readonly appId: string;
  private readonly appKey: string;
  private readonly serverUrl: string;
  private readonly listeners = new Set<(user: CloudUser | null) => void>();

  constructor() {
    const env = readCloudEnv();
    this.appId = env.leancloudAppId;
    this.appKey = env.leancloudAppKey;
    this.serverUrl = env.leancloudServerUrl;
    this.configured = isLeanCloudConfigured(env);
  }

  private headers(token?: string): Record<string, string> {
    return {
      'X-LC-Id': this.appId,
      'X-LC-Key': this.appKey,
      'Content-Type': 'application/json',
      ...(token ? { 'X-LC-Session': token } : {}),
    };
  }

  private async request<T>(path: string, init: RequestInit, token?: string): Promise<T> {
    if (!this.configured) {
      throw new CloudError(
        'LeanCloud 未配置：缺少 VITE_LEANCLOUD_APP_ID / VITE_LEANCLOUD_APP_KEY / VITE_LEANCLOUD_SERVER_URL',
      );
    }
    let response: Response;
    try {
      response = await fetch(`${this.serverUrl}${path}`, {
        ...init,
        headers: this.headers(token),
      });
    } catch {
      throw new CloudError('连不上 LeanCloud，请检查网络或 ServerURL');
    }
    if (!response.ok) {
      let body: { code?: number; error?: string } | null = null;
      try {
        body = (await response.json()) as { code?: number; error?: string };
      } catch {
        // 非 JSON 错误响应，保留状态码
      }
      throw new CloudError(
        body?.error ?? `LeanCloud 请求失败（HTTP ${response.status}）`,
        body?.code === undefined ? String(response.status) : String(body.code),
      );
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  private readSession(): StoredSession | null {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StoredSession;
      return parsed?.sessionToken && parsed?.user?.objectId ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeSession(session: StoredSession | null): void {
    try {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // 隐私模式 / 配额不足时只影响自动登录，不影响本次会话
    }
  }

  private emit(user: CloudUser | null): void {
    this.listeners.forEach((listener) => listener(user));
  }

  private token(): string {
    const token = this.readSession()?.sessionToken;
    if (!token) throw new CloudError('LeanCloud 登录已失效，请重新登录');
    return token;
  }

  async getCurrentUser(): Promise<CloudUser | null> {
    const session = this.readSession();
    if (!session) return null;
    try {
      const me = await this.request<LeanCloudUser>('/1.1/users/me', { method: 'GET' }, session.sessionToken);
      this.writeSession({ sessionToken: session.sessionToken, user: me });
      return toUser(me);
    } catch (error) {
      if (error instanceof CloudError && (error.code === '401' || error.code === '403')) {
        this.writeSession(null);
        return null;
      }
      throw error;
    }
  }

  onAuthChange(callback: (user: CloudUser | null) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  async signIn(email: string, password: string): Promise<CloudUser> {
    const user = await this.request<LeanCloudUser>('/1.1/login', {
      method: 'POST',
      body: JSON.stringify({ username: email, password }),
    });
    if (!user.sessionToken) throw new CloudError('LeanCloud 登录成功但没有返回 sessionToken');
    this.writeSession({ sessionToken: user.sessionToken, user });
    const mapped = toUser(user);
    this.emit(mapped);
    return mapped;
  }

  // LeanCloud 没有可以挂钩注册流程的服务端，邀请码对它不生效；参数留着是为了接口统一。
  async signUp(email: string, password: string, _invite?: string): Promise<CloudUser> {
    const user = await this.request<LeanCloudUser>('/1.1/users', {
      method: 'POST',
      body: JSON.stringify({ username: email, password, email }),
    });
    if (!user.sessionToken) {
      throw new CloudError('注册成功，但 LeanCloud 没有返回 sessionToken；请到控制台检查邮箱验证设置');
    }
    this.writeSession({ sessionToken: user.sessionToken, user });
    const mapped = toUser(user);
    this.emit(mapped);
    return mapped;
  }

  async signOut(): Promise<void> {
    const token = this.readSession()?.sessionToken;
    try {
      if (token) await this.request('/1.1/logout', { method: 'POST' }, token);
    } finally {
      this.writeSession(null);
      this.emit(null);
    }
  }

  async loadSnapshot(userId: string): Promise<CloudSnapshot | null> {
    const where = encodeURIComponent(
      JSON.stringify({ owner: { __type: 'Pointer', className: '_User', objectId: userId } }),
    );
    const data = await this.request<LeanCloudList<LeanCloudRow>>(
      `/1.1/classes/${CLASS_NAME}?where=${where}&limit=1`,
      { method: 'GET' },
      this.token(),
    );
    const row = data.results?.[0];
    if (!row || typeof row.payload !== 'string') return null;
    return {
      payload: row.payload,
      updatedAt: Number(row.clientUpdatedAt) || 0,
      device: typeof row.device === 'string' ? row.device : '未知设备',
    };
  }

  async saveSnapshot(userId: string, snapshot: CloudSnapshot): Promise<void> {
    if (snapshot.payload.length > MAX_PAYLOAD) {
      throw new CloudError('云备份压缩后仍超过 120KB，LeanCloud 单个对象放不下；请先导出 JSON 备份');
    }
    const token = this.token();
    const where = encodeURIComponent(
      JSON.stringify({ owner: { __type: 'Pointer', className: '_User', objectId: userId } }),
    );
    const existing = await this.request<LeanCloudList<LeanCloudRow>>(
      `/1.1/classes/${CLASS_NAME}?where=${where}&limit=1`,
      { method: 'GET' },
      token,
    );
    const row = existing.results?.[0];
    const fields = {
      payload: snapshot.payload,
      clientUpdatedAt: snapshot.updatedAt,
      device: snapshot.device,
    };
    if (row?.objectId) {
      await this.request(
        `/1.1/classes/${CLASS_NAME}/${row.objectId}`,
        { method: 'PUT', body: JSON.stringify(fields) },
        token,
      );
      return;
    }
    await this.request(
      `/1.1/classes/${CLASS_NAME}`,
      {
        method: 'POST',
        body: JSON.stringify({
          ...fields,
          owner: { __type: 'Pointer', className: '_User', objectId: userId },
          ACL: {
            '*': { read: false, write: false },
            [userId]: { read: true, write: true },
          },
        }),
      },
      token,
    );
  }
}
