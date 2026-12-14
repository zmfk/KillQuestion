import type { SupabaseClient, User } from '@supabase/supabase-js';
import { readCloudEnv, isSupabaseConfigured } from '../config';
import { CloudError } from '../types';
import type {
  CloudAdminApi,
  CloudProvider,
  CloudSnapshot,
  CloudUser,
  InviteCode,
} from '../types';
import { generateInviteCode } from '../../core/invite';

const TABLE = 'kq_snapshots';
const INVITE_TABLE = 'invite_codes';

interface InviteRow {
  code: string;
  created_at: string;
  expires_at: string | null;
  used_by: string | null;
  note: string | null;
}

function toInvite(row: InviteRow): InviteCode {
  return {
    code: row.code,
    createdAt: Date.parse(row.created_at) || 0,
    expiresAt: row.expires_at ? Date.parse(row.expires_at) || null : null,
    usedBy: row.used_by,
    note: row.note ?? '',
  };
}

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

  async signUp(email: string, password: string, invite?: string): Promise<CloudUser> {
    const client = await this.getClient();
    const redirectTo =
      typeof window === 'undefined'
        ? undefined
        : `${window.location.origin}${window.location.pathname}#/account`;
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectTo,
        // 服务端 auth.users 的触发器会核对这个值：没有它注册会直接被拒
        data: invite ? { invite } : undefined,
      },
    });
    if (error) throw new CloudError(error.message, error.name);
    if (!data.user) throw new CloudError('注册成功但没有返回用户信息');
    if (!data.session) {
      throw new CloudError('注册成功，请先到邮箱点验证链接，再回来登录');
    }
    return toUser(data.user);
  }

  /** 管理员面板用的三个操作；权限全在服务端（RLS + is_admin()），这里只是调用方 */
  readonly admin: CloudAdminApi = {
    isAdmin: async () => {
      const client = await this.getClient();
      const { data, error } = await client.rpc('is_admin');
      if (error) throw new CloudError(error.message, error.code);
      return data === true;
    },
    listInvites: async (limit = 50) => {
      const client = await this.getClient();
      const { data, error } = await client
        .from(INVITE_TABLE)
        .select('code, created_at, expires_at, used_by, note')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new CloudError(error.message, error.code);
      return ((data ?? []) as InviteRow[]).map(toInvite);
    },
    createInvite: async ({ days, note = '' }) => {
      const client = await this.getClient();
      const { data: current, error: userError } = await client.auth.getUser();
      if (userError) throw new CloudError(userError.message, userError.name);
      const owner = current.user;
      if (!owner) throw new CloudError('要先登录才能生成邀请码');
      const code = generateInviteCode();
      const expiresAt =
        days > 0 ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString() : null;
      const { data, error } = await client
        .from(INVITE_TABLE)
        .insert({ code, created_by: owner.id, expires_at: expiresAt, note })
        .select('code, created_at, expires_at, used_by, note')
        .single();
      if (error) throw new CloudError(error.message, error.code);
      return toInvite(data as InviteRow);
    },
  };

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
