/** 云端同步的公共契约。页面只依赖这些类型，不直接依赖某家 SDK。 */

export type CloudProviderId = 'supabase' | 'leancloud';

export interface CloudUser {
  id: string;
  email: string;
  displayName: string;
}

export interface CloudSnapshot {
  /** base64(gzip(JSON.stringify(BackupFile)))，带 kq1: 前缀 */
  payload: string;
  /** 客户端写入时间，毫秒时间戳；用于展示和冲突提示 */
  updatedAt: number;
  /** 手机 / 电脑，只用于显示，不参与冲突判断 */
  device: string;
}

export interface CloudCapabilities {
  email: boolean;
  phone: boolean;
  oauth: string[];
}

/** 一张邀请码（管理员发给自己人用；能不能读写在 Supabase 的 RLS 里） */
export interface InviteCode {
  code: string;
  /** 毫秒时间戳 */
  createdAt: number;
  /** null = 永久有效 */
  expiresAt: number | null;
  /** 已经用它注册成功的用户 id；null = 还没用 */
  usedBy: string | null;
  note: string;
}

/**
 * 管理员能力。不是每家都支持：LeanCloud 没有对应的注册闸门，就不挂这个属性。
 * 「谁是管理员」由服务端决定（public.is_admin()），前端只拿来决定要不要显示面板。
 */
export interface CloudAdminApi {
  isAdmin(): Promise<boolean>;
  listInvites(limit?: number): Promise<InviteCode[]>;
  createInvite(input: { days: number; note?: string }): Promise<InviteCode>;
}

export interface CloudProvider {
  id: CloudProviderId;
  label: string;
  /** 环境变量是否齐全。没配置时应用仍可纯本地使用。 */
  configured: boolean;
  capabilities: CloudCapabilities;
  getCurrentUser(): Promise<CloudUser | null>;
  onAuthChange(callback: (user: CloudUser | null) => void): () => void;
  signIn(email: string, password: string): Promise<CloudUser>;
  /** invite 只有开了注册闸门的后端才用得上；没有就不传 */
  signUp(email: string, password: string, invite?: string): Promise<CloudUser>;
  signOut(): Promise<void>;
  /** 支持邀请码的后端才有；页面据此决定显不显示管理入口 */
  admin?: CloudAdminApi;
  loadSnapshot(userId: string): Promise<CloudSnapshot | null>;
  saveSnapshot(userId: string, snapshot: CloudSnapshot): Promise<void>;
}

export class CloudError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = 'CloudError';
    this.code = code;
  }
}

export function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return '云端请求失败，请稍后重试';
}
