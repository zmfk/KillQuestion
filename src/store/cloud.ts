import { create } from 'zustand';
import { backupBankHeadings } from '../core/backup';
import type { BackupImportSummary } from '../core/backup';
import { createCloudProvider } from '../cloud';
import type { CloudProvider, CloudSnapshot, CloudUser } from '../cloud/types';
import { toErrorMessage } from '../cloud/types';
import { applyCloudSnapshot, createLocalSnapshot, snapshotSummary } from '../cloud/snapshot';
import { friendlySignUpError } from '../core/invite';
import { useQuiz } from './quiz';

const AUTO_SYNC_KEY = 'killquestion.cloud.autosync';
const LAST_SYNC_PREFIX = 'killquestion.cloud.lastSync.';

function readAutoSync(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_SYNC_KEY);
    // 没设置过时默认开启：登录就自动合并/上传；用户手动关掉才停
    return raw === null ? true : raw === '1';
  } catch {
    return true;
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
  /** 当前账号是不是管理员：null = 不知道（没登录 / 云端不支持 / 查询失败） */
  isAdmin: boolean | null;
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
  signUp: (email: string, password: string, invite?: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshRemote: () => Promise<void>;
  /** 登录后自动拉取/合并/上传；autoSync 关闭时只刷新云端信息 */
  syncAfterLogin: () => Promise<void>;
  upload: (opts?: { silent?: boolean }) => Promise<void>;
  download: (mode?: 'replace' | 'merge') => Promise<BackupImportSummary>;
  setAutoSync: (value: boolean) => void;
  clearMessage: () => void;
}

let autoTimer: ReturnType<typeof setTimeout> | null = null;
/** 正在把云端快照应用到本机时，别让 useQuiz 的变化反过来触发自动上传 */
let applyingRemote = false;
/** 同一个用户一次登录只自动合并一次，避免 Supabase 的 auth 事件重复触发 */
let loginSyncUser: string | null = null;

function hasLocalData(): boolean {
  const { index, progress, banks } = useQuiz.getState();
  return (
    banks.length > 0 ||
    Boolean(index?.data) ||
    Object.keys(progress.records ?? {}).length > 0 ||
    (progress.stars?.length ?? 0) > 0
  );
}

/** 云同步冲突：同 id 的题库标题不同（旧版单题库的兜底也按标题比一次） */
function hasBankConflict(remoteTitles: Array<{ id?: string; title: string }>): boolean {
  const state = useQuiz.getState();
  const localTitles: Array<{ id?: string; title: string }> =
    state.banks.length > 0
      ? state.banks.map((b) => ({ id: b.id, title: b.title }))
      : state.index
        ? [{ title: state.index.data.meta?.title?.trim() || '未命名题库' }]
        : [];
  if (localTitles.length === 0 || remoteTitles.length === 0) return false;
  const norm = (text: string) => text.trim().toLowerCase();
  const sameIdDiffTitle = localTitles.some((l) =>
    remoteTitles.some((r) => l.id && r.id && l.id === r.id && norm(l.title) !== norm(r.title)),
  );
  if (sameIdDiffTitle) return true;
  // 旧版 mock/旧快照没有 id：保持原来的「单题库标题不同就停下来」行为
  const remoteHasId = remoteTitles.some((r) => r.id);
  return (
    !remoteHasId &&
    localTitles.length === 1 &&
    remoteTitles.length === 1 &&
    norm(localTitles[0].title) !== norm(remoteTitles[0].title)
  );
}

function clearAutoTimer(): void {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
}

/**
 * 问一句「这个账号是不是管理员」。查不到就当不知道（null），界面据此不显示管理入口 ——
 * 宁可少显示一个按钮，也不要把入口给错人。真正的权限在服务端，这里只决定要不要渲染。
 */
async function computeIsAdmin(
  provider: CloudProvider | null,
  user: CloudUser | null,
): Promise<boolean | null> {
  if (!provider?.admin || !user) return null;
  try {
    return await provider.admin.isAdmin();
  } catch {
    return null;
  }
}

export const useCloud = create<CloudState>((set, get) => ({
  initialized: false,
  configured: false,
  provider: null,
  user: null,
  isAdmin: null,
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
    // 云同步要用本地题库/进度，先确保本地 boot 完成（重复调用是幂等的）
    useQuiz.getState().boot();
    provider.onAuthChange((user) => {
      // 先清掉：换账号时上一个账号的管理员身份绝不能留在界面上
      set({ user, isAdmin: null });
      if (!user) {
        loginSyncUser = null;
        set({ remote: null, remoteLoaded: false, lastSyncAt: null });
      } else {
        void computeIsAdmin(provider, user).then((value) => set({ isAdmin: value }));
      }
    });
    try {
      const user = await provider.getCurrentUser();
      set({
        user,
        isAdmin: await computeIsAdmin(provider, user),
        loading: false,
        lastSyncAt: user ? readLastSync(provider.id, user.id) : null,
      });
      if (user) await get().syncAfterLogin();
    } catch (error) {
      set({ loading: false, error: toErrorMessage(error) });
    }

    // 答题/导入变化 3 秒后推一次，避免每答一题就发请求；登录自动合并时暂停
    useQuiz.subscribe((state, prev) => {
      if (!get().autoSync || !get().user || get().busy || applyingRemote || loginSyncUser) return;
      if (state.progress === prev.progress && state.index === prev.index) return;
      clearAutoTimer();
      autoTimer = setTimeout(() => {
        if (get().autoSync && get().user && !get().busy && !applyingRemote && !loginSyncUser) {
          void get().upload({ silent: true });
        }
      }, 3000);
    });
  },

  signIn: async (email, password) => {
    const provider = get().provider;
    if (!provider) return;
    set({ busy: true, error: null, notice: null });
    try {
      const user = await provider.signIn(email.trim(), password);
      set({
        user,
        isAdmin: await computeIsAdmin(provider, user),
        lastSyncAt: readLastSync(provider.id, user.id),
      });
      await get().syncAfterLogin();
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  signUp: async (email, password, invite) => {
    const provider = get().provider;
    if (!provider) return;
    set({ busy: true, error: null, notice: null });
    try {
      const user = await provider.signUp(email.trim(), password, invite);
      set({
        user,
        isAdmin: await computeIsAdmin(provider, user),
        lastSyncAt: readLastSync(provider.id, user.id),
        notice: '注册成功。如果开启了邮箱验证，请先查收验证邮件再登录。',
      });
      await get().syncAfterLogin();
    } catch (error) {
      set({ busy: false, error: friendlySignUpError(toErrorMessage(error)) });
    }
  },

  signOut: async () => {
    const provider = get().provider;
    if (!provider) return;
    clearAutoTimer();
    set({ busy: true, error: null, notice: null });
    try {
      await provider.signOut();
      loginSyncUser = null;
      set({ user: null, isAdmin: null, remote: null, remoteLoaded: false, lastSyncAt: null, busy: false });
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  syncAfterLogin: async () => {
    const { provider, user, autoSync } = get();
    if (!provider || !user) return;
    if (loginSyncUser === user.id) return;
    loginSyncUser = user.id;
    clearAutoTimer();
    set({ busy: true, error: null });
    try {
      const remote = await provider.loadSnapshot(user.id);
      set({ remote, remoteLoaded: true });

      if (!autoSync) {
        set({
          busy: false,
          lastSyncAt: readLastSync(provider.id, user.id),
          notice: remote
            ? '已登录；自动同步已关闭，可手动合并云端记录。'
            : '云端还没有备份。',
        });
        return;
      }

      if (!remote) {
        if (hasLocalData()) {
          await get().upload({ silent: true });
          if (!get().error) set({ notice: '云端还没有备份，已自动上传本机记录。' });
        } else {
          set({ busy: false, notice: '云端还没有备份。' });
        }
        return;
      }

      if (!hasLocalData()) {
        applyingRemote = true;
        try {
          applyCloudSnapshot(remote, 'replace');
        } finally {
          applyingRemote = false;
        }
        writeLastSync(provider.id, user.id, remote.updatedAt);
        set({
          busy: false,
          lastSyncAt: remote.updatedAt,
          notice: '已自动下载云端备份。',
        });
        return;
      }

      // 本机和云端都有数据：同一 id 的题库标题不一致就停下来让用户选，避免直接覆盖
      const remoteBackup = snapshotSummary(remote);
      if (hasBankConflict(backupBankHeadings(remoteBackup))) {
        set({
          busy: false,
          notice: '云端题库和本机题库不同，已跳过自动合并；请手动选择“合并”或“覆盖”。',
        });
        return;
      }

      applyingRemote = true;
      try {
        applyCloudSnapshot(remote, 'merge');
      } finally {
        applyingRemote = false;
      }
      writeLastSync(provider.id, user.id, remote.updatedAt);
      await get().upload({ silent: true });
      if (!get().error) set({ notice: '已自动合并云端记录，并把最新进度回传。' });
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    } finally {
      loginSyncUser = null;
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

  upload: async (opts) => {
    const { provider, user } = get();
    if (!provider || !user) return;
    set({ busy: true, error: null, notice: opts?.silent ? get().notice : null });
    try {
      const snapshot = createLocalSnapshot();
      await provider.saveSnapshot(user.id, snapshot);
      writeLastSync(provider.id, user.id, snapshot.updatedAt);
      set({
        busy: false,
        remote: snapshot,
        remoteLoaded: true,
        lastSyncAt: snapshot.updatedAt,
        notice: opts?.silent ? null : '已上传到云端。',
      });
    } catch (error) {
      set({ busy: false, error: toErrorMessage(error) });
    }
  },

  download: async (mode = 'replace') => {
    const { remote } = get();
    if (!remote) throw new Error('云端还没有备份');
    applyingRemote = true;
    let summary: BackupImportSummary;
    try {
      summary = applyCloudSnapshot(remote, mode);
    } finally {
      applyingRemote = false;
    }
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
    if (value) void get().syncAfterLogin();
  },

  clearMessage: () => set({ error: null, notice: null }),
}));
