/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLOUD_PROVIDER?: 'none' | 'supabase' | 'leancloud';
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_LEANCLOUD_APP_ID?: string;
  readonly VITE_LEANCLOUD_APP_KEY?: string;
  readonly VITE_LEANCLOUD_SERVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

/** 由 vite.config.ts 从 package.json 注入，见那里的 define */
declare const __APP_VERSION__: string;
