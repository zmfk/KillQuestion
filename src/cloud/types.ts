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

export interface CloudProvider {
  id: CloudProviderId;
  label: string;
  /** 环境变量是否齐全。没配置时应用仍可纯本地使用。 */
  configured: boolean;
  capabilities: CloudCapabilities;
  getCurrentUser(): Promise<CloudUser | null>;
  onAuthChange(callback: (user: CloudUser | null) => void): () => void;
  signIn(email: string, password: string): Promise<CloudUser>;
  signUp(email: string, password: string): Promise<CloudUser>;
  signOut(): Promise<void>;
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
