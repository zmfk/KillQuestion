import type { CloudProviderId } from './types';

export interface CloudEnv {
  provider: CloudProviderId | 'none';
  supabaseUrl: string;
  supabaseAnonKey: string;
  leancloudAppId: string;
  leancloudAppKey: string;
  leancloudServerUrl: string;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function readCloudEnv(): CloudEnv {
  const raw = clean(import.meta.env.VITE_CLOUD_PROVIDER).toLowerCase();
  const provider: CloudEnv['provider'] =
    raw === 'supabase' || raw === 'leancloud' ? raw : 'none';
  return {
    provider,
    supabaseUrl: clean(import.meta.env.VITE_SUPABASE_URL),
    supabaseAnonKey: clean(import.meta.env.VITE_SUPABASE_ANON_KEY),
    leancloudAppId: clean(import.meta.env.VITE_LEANCLOUD_APP_ID),
    leancloudAppKey: clean(import.meta.env.VITE_LEANCLOUD_APP_KEY),
    leancloudServerUrl: clean(import.meta.env.VITE_LEANCLOUD_SERVER_URL).replace(/\/+$/, ''),
  };
}

export function isSupabaseConfigured(env: CloudEnv): boolean {
  return Boolean(env.supabaseUrl && env.supabaseAnonKey);
}

export function isLeanCloudConfigured(env: CloudEnv): boolean {
  return Boolean(env.leancloudAppId && env.leancloudAppKey && env.leancloudServerUrl);
}
