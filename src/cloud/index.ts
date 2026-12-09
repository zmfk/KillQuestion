import { readCloudEnv } from './config';
import { LeanCloudProvider } from './providers/leancloud';
import { SupabaseCloudProvider } from './providers/supabase';
import type { CloudProvider } from './types';

/**
 * 按 VITE_CLOUD_PROVIDER 选择适配器。
 * `none` 或没配齐环境变量时返回 null，应用继续纯本地运行。
 */
export function createCloudProvider(): CloudProvider | null {
  const env = readCloudEnv();
  if (env.provider === 'supabase') {
    const provider = new SupabaseCloudProvider();
    return provider.configured ? provider : null;
  }
  if (env.provider === 'leancloud') {
    const provider = new LeanCloudProvider();
    return provider.configured ? provider : null;
  }
  return null;
}

export type { CloudProviderId, CloudProvider, CloudUser, CloudSnapshot } from './types';
