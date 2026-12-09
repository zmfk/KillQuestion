import type { SupabaseClient, User } from '@supabase/supabase-js';
import { readCloudEnv, isSupabaseConfigured } from '../config';
import { CloudError } from '../types';
import type {
  CloudProvider,
  CloudSnapshot,
  CloudUser,
} from '../types';

const TABLE = 'kq_snapshots';

function toUser(user: User): CloudUser {
  return {
    id: user.id,
    email: user.email ?? '',
    displayName: user.email ?? user.id.slice(0, 8),
  };
}

export class SupabaseCloudProvider implements CloudProvider {
  readonly id = 'supabase' as const;
  readonly label = 'Supabase';
  readonly capabilities = { email: true, phone: false, oauth: [] };
  readonly configured: boolean;
  private client: SupabaseClient | null = null;
  private readonly url: string;
  private readonly key: string;

  constructor() {
    const env = readCloudEnv();
    this.url = env.supabaseUrl;
    this.key = env.supabaseAnonKey;
    this.configured = isSupabaseConfigured(env);
  }

  private async getClient(): Promise<SupabaseClient> {
    if (!this.configured) {
      throw new CloudError('Supabase 未配置：缺少 VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY');
    }
    if (!this.client) {
      // 动态导入：没启用 Supabase 的构建不会把 SDK 打进首屏包
      const { createClient } = await import('@supabase/supabase-js');
      this.client = createClient(this.url, this.key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      });
    }
    return this.client;
  }

  async getCurrentUser(): Promise<CloudUser | null> {
    const client = await this.getClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw new CloudError(error.message, error.name);
    return data.session?.user ? toUser(data.session.user) : null;
  }

  onAuthChange(callback: (user: CloudUser | null) => void): () => void {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void this.getClient().then((client) => {
      if (!active) return;
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        callback(session?.user ? toUser(session.user) : null);
      });
      unsubscribe = () => data.subscription.unsubscribe();
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }

  async signIn(email: string, password: string): Promise<CloudUser> {
    const client = await this.getClient();
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw new CloudError(error.message, error.name);
    if (!data.user) throw new CloudError('登录成功但没有返回用户信息');
    return toUser(data.user);
  }

  async signUp(email: string, password: string): Promise<CloudUser> {
    const client = await this.getClient();
    const redirectTo =
      typeof window === 'undefined'
        ? undefined
        : `${window.location.origin}${window.location.pathname}#/account`;
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: redirectTo ? { emailRedirectTo: redirectTo } : undefined,
    });
    if (error) throw new CloudError(error.message, error.name);
    if (!data.user) throw new CloudError('注册成功但没有返回用户信息');
    if (!data.session) {
      throw new CloudError('注册成功，请先到邮箱点验证链接，再回来登录');
    }
    return toUser(data.user);
  }

  async signOut(): Promise<void> {
    const client = await this.getClient();
    const { error } = await client.auth.signOut();
    if (error) throw new CloudError(error.message, error.name);
  }

  async loadSnapshot(userId: string): Promise<CloudSnapshot | null> {
    const client = await this.getClient();
    const { data, error } = await client
      .from(TABLE)
      .select('payload, updated_at, device')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new CloudError(error.message, error.code);
    if (!data) return null;
    const row = data as { payload?: unknown; updated_at?: unknown; device?: unknown };
    if (typeof row.payload !== 'string') return null;
    return {
      payload: row.payload,
      updatedAt: Number(row.updated_at) || 0,
      device: typeof row.device === 'string' ? row.device : '未知设备',
    };
  }

  async saveSnapshot(userId: string, snapshot: CloudSnapshot): Promise<void> {
    const client = await this.getClient();
    const { error } = await client
      .from(TABLE)
      .upsert(
        {
          user_id: userId,
          payload: snapshot.payload,
          updated_at: snapshot.updatedAt,
          device: snapshot.device,
        },
        { onConflict: 'user_id' },
      );
    if (error) throw new CloudError(error.message, error.code);
  }
}
