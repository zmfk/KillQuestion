import { create } from 'zustand';
import type { BackupImportSummary } from '../core/backup';
import { createCloudProvider } from '../cloud';
import type { CloudProvider, CloudSnapshot, CloudUser } from '../cloud/types';
import { toErrorMessage } from '../cloud/types';
import { applyCloudSnapshot, createLocalSnapshot } from '../cloud/snapshot';
import { useQuiz } from './quiz';

const AUTO_SYNC_KEY = 'killquestion.cloud.autosync';
const LAST_SYNC_PREFIX = 'killquestion.cloud.lastSync.';

function readAutoSync(): boolean {
  try {
    return localStorage.getItem(AUTO_SYNC_KEY) === '1';
  } catch {
    return false;
  }
}

function writeAutoSync(value: boolean): void {
  try {
    localStorage.setItem(AUTO_SYNC_KEY, value ? '1' : '0');
  } catch {
    // ignore
  }
}

function lastSyncKey(provider: string, userId: string): string {
  return `${LAST_SYNC_PREFIX}${provider}.${userId}`;
}

function readLastSync(provider: string, userId: string): number | null {
  try {
    const raw = localStorage.getItem(lastSyncKey(provider, userId));
    const value = raw ? Number(raw) : NaN;
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeLastSync(provider: string, userId: string, value: number): void {
  try {
    localStorage.setItem(lastSyncKey(provider, userId), String(value));
  } catch {
    // ignore
  }
}

interface CloudState {
  initialized: boolean;
  configured: boolean;
  provider: CloudProvider | null;
  user: CloudUser | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  remote: CloudSnapshot | null;
  remoteLoaded: boolean;
  lastSyncAt: number | null;
  autoSync: boolean;

  init: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshRemote: () => Promise<void>;
  upload: () => Promise<void>;
  download: (mode?: 'replace' | 'merge') => Promise<BackupImportSummary>;
  setAutoSync: (value: boolean) => void;
  clearMessage: () => void;
}

let autoTimer: ReturnType<typeof setTimeout> | null = null;

export const useCloud = create<CloudState>((set, get) => ({
  initialized: false,
  configured: false,
  provider: null,
  user: null,
  loading: false,
  busy: false,
  error: null,
  notice: null,
  remote: null,
  remoteLoaded: false,
  lastSyncAt: null,
  autoSync: readAutoSync(),

  init: async () => {
    if (get().initialized) return;
    const provider = createCloudProvider();
    if (!provider) {
      set({ initialized: true, configured: false, provider: null });
      return;
    }
    set({ initialized: true, configured: true, provider, loading: true });
    provider.onAuthChange((user) => {
      set({ user });
      if (user) {
        void get().refreshRemote();
      } else {
        set({ remote: null, remoteLoaded: false, lastSyncAt: null });
      }
    });
    try {
      const user = await provider.getCurrentUser();
      set({
        user,
        loading: false,
        lastSyncAt: user ? readLastSync(provider.id, user.id) : null,
      });
      if (user) await get().refreshRemote();
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
    }

    // 开了自动上传后，答题/导入变化 3 秒后推一次，避免每答一题就发请求
    useQuiz.subscribe((state, prev) => {
      if (!get().autoSync || !get().user || get().busy) return;
      if (state.progress === prev.progress && state.index === prev.index) return;
      if (autoTimer) clearTimeout(autoTimer);
      autoTimer = setTimeout(() => {
        if (get().autoSync && get().user && !get().busy) void get().upload();
      }, 3000);
    });
  },

  signIn: async (email, password) => {
    const provider = get().provider;
    if (!provider) return;
    set({ busy: true, error: null, notice: null });
    try {
      const user = await provider.signIn(email.trim(), password);
      set({ user, busy: false, lastSyncAt: readLastSync(provider.id, user.id) });
      await get().refreshRemote();
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  signUp: async (email, password) => {
    const provider = get().provider;
    if (!provider) return;
    set({ busy: true, error: null, notice: null });
    try {
      const user = await provider.signUp(email.trim(), password);
      set({
        user,
        busy: false,
        lastSyncAt: readLastSync(provider.id, user.id),
        notice: '注册成功。如果开启了邮箱验证，请先查收验证邮件再登录。',
      });
      await get().refreshRemote();
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  signOut: async () => {
    const provider = get().provider;
    if (!provider) return;
    set({ busy: true, error: null, notice: null });
    try {
      await provider.signOut();
      set({ user: null, remote: null, remoteLoaded: false, lastSyncAt: null, busy: false });
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  refreshRemote: async () => {
    const { provider, user } = get();
    if (!provider || !user) return;
    set({ busy: true, error: null });
    try {
      const remote = await provider.loadSnapshot(user.id);
      set({
        remote,
        remoteLoaded: true,
        busy: false,
        lastSyncAt: readLastSync(provider.id, user.id),
        notice: remote ? null : '云端还没有备份，可以先把本机上传上去。',
      });
    } catch (error) {
      set({ busy: false, remoteLoaded: true, error: toErrorMessage(error) });
    }
  },

  upload: async () => {
    const { provider, user } = get();
    if (!provider || !user) return;
    set({ busy: true, error: null, notice: null });
    try {
      const snapshot = createLocalSnapshot();
      await provider.saveSnapshot(user.id, snapshot);
      writeLastSync(provider.id, user.id, snapshot.updatedAt);
      set({
        busy: false,
        remote: snapshot,
        remoteLoaded: true,
        lastSyncAt: snapshot.updatedAt,
        notice: '已上传到云端。',
      });
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  download: async (mode = 'replace') => {
    const { remote } = get();
    if (!remote) throw new Error('云端还没有备份');
    const summary = applyCloudSnapshot(remote, mode);
    const { provider, user } = get();
    if (provider && user) {
      writeLastSync(provider.id, user.id, remote.updatedAt);
    }
    set({
      lastSyncAt: remote.updatedAt,
      notice: mode === 'merge' ? '已把云端记录合并到本机。' : '已用云端备份覆盖本机。',
    });
    return summary;
  },

  setAutoSync: (value) => {
    writeAutoSync(value);
    set({ autoSync: value });
  },

  clearMessage: () => set({ error: null, notice: null }),
}));
