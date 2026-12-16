/**
 * 多题库的本地存储（实验性）。
 *
 * 旧版把题库和进度写死在 `killquestion.bank.v1` / `killquestion.progress.v1` 两个键里，
 * 一个浏览器只能放一本题库。现在改成：
 *
 *   killquestion.library.v1                 题库目录（id、标题、题数、当前库）
 *   killquestion.library.bank.v1.<id>       每本题库的题目数据
 *   killquestion.library.progress.v1.<id>   每本题库的答题进度
 *
 * 旧的两个键保留为「当前题库」的镜像：升级第一次启动时从旧键迁移成 id=`default`，
 * 之后继续同步写，升级后立刻降级回旧版本也还能读到当前题库。
 */
import { normalizeProgress } from '../core/backup';
import { validateBank } from '../data/bank';
import type { BankBackupEntry, BankData, BankSummary, Progress } from '../types';

export const LIBRARY_KEY = 'killquestion.library.v1';
export const LEGACY_BANK_KEY = 'killquestion.bank.v1';
export const LEGACY_PROGRESS_KEY = 'killquestion.progress.v1';
export const DEFAULT_BANK_ID = 'default';
const BANK_PREFIX = 'killquestion.library.bank.v1.';
const PROGRESS_PREFIX = 'killquestion.library.progress.v1.';

export interface LibraryIndex {
  version: 1;
  activeBankId: string | null;
  banks: BankSummary[];
}

export interface LoadedLibrary {
  index: LibraryIndex;
  activeData: BankData | null;
  activeProgress: Progress | null;
}

export function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式 / 配额不足时静默降级
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function bankKey(id: string): string {
  return `${BANK_PREFIX}${id}`;
}

export function progressKey(id: string): string {
  return `${PROGRESS_PREFIX}${id}`;
}

export function createBankId(now = Date.now()): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `b${now.toString(36)}${rand}`;
}

export function summarizeBank(id: string, data: BankData, createdAt: number): BankSummary {
  return {
    id,
    title: data.meta?.title?.trim() || '未命名题库',
    questionCount: data.questions?.length ?? 0,
    topicCount: data.topics?.length ?? 0,
    createdAt: createdAt || Date.now(),
  };
}

/** 读目录；结构坏了就返回 null，让调用方走旧数据迁移 */
export function readLibraryIndex(): LibraryIndex | null {
  const raw = readJson<unknown>(LIBRARY_KEY);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as { version?: unknown; activeBankId?: unknown; banks?: unknown };
  if (!Array.isArray(obj.banks)) return null;
  const banks: BankSummary[] = [];
  const seen = new Set<string>();
  for (const item of obj.banks) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Partial<BankSummary>;
    if (typeof b.id !== 'string' || !b.id || seen.has(b.id)) continue;
    seen.add(b.id);
    banks.push({
      id: b.id,
      title: typeof b.title === 'string' && b.title.trim() ? b.title.trim() : '未命名题库',
      questionCount: Math.max(0, Math.floor(Number(b.questionCount) || 0)),
      topicCount: Math.max(0, Math.floor(Number(b.topicCount) || 0)),
      createdAt: Number(b.createdAt) || 0,
    });
  }
  const active =
    typeof obj.activeBankId === 'string' && seen.has(obj.activeBankId) ? obj.activeBankId : null;
  return { version: 1, activeBankId: active, banks };
}

export function writeLibraryIndex(index: LibraryIndex): void {
  writeJson(LIBRARY_KEY, index);
}

export function readBankData(id: string): BankData | null {
  const raw = readJson<BankData>(bankKey(id));
  if (!raw) return null;
  try {
    return validateBank(raw);
  } catch {
    return null;
  }
}

export function writeBankData(id: string, data: BankData): void {
  writeJson(bankKey(id), data);
}

export function readBankProgress(id: string): Progress | null {
  const raw = readJson<unknown>(progressKey(id));
  if (!raw) return null;
  return normalizeProgress(raw);
}

export function writeBankProgress(id: string, progress: Progress): void {
  writeJson(progressKey(id), progress);
}

export function removeBankStorage(id: string): void {
  removeKey(bankKey(id));
  removeKey(progressKey(id));
}

/**
 * 启动时读库。第一次升级没有目录时，把旧的单题库迁成 id=`default` 的库。
 * 目录和题库数据对不上时尽量返回能用的部分，不让一份坏目录把整个本地数据判死。
 */
export function loadOrMigrateLibrary(): LoadedLibrary {
  let index = readLibraryIndex();
  if (!index) {
    index = { version: 1, activeBankId: null, banks: [] };
    const legacyRaw = readJson<BankData>(LEGACY_BANK_KEY);
    if (legacyRaw) {
      try {
        const data = validateBank(legacyRaw);
        const id = DEFAULT_BANK_ID;
        writeBankData(id, data);
        const legacyProgress = readJson<unknown>(LEGACY_PROGRESS_KEY);
        if (legacyProgress) writeBankProgress(id, normalizeProgress(legacyProgress));
        index = {
          version: 1,
          activeBankId: id,
          banks: [summarizeBank(id, data, Date.now())],
        };
      } catch {
        // 旧题库坏了：目录保持空，进度仍可从旧键作为孤儿进度登录
      }
    }
    writeLibraryIndex(index);
  }
  if (!index) {
    index = { version: 1, activeBankId: null, banks: [] };
    writeLibraryIndex(index);
  }

  const currentIndex = index;
  const activeBefore = currentIndex.activeBankId;
  let activeBankId =
    activeBefore && currentIndex.banks.some((b) => b.id === activeBefore)
      ? activeBefore
      : (currentIndex.banks[0]?.id ?? null);
  if (activeBankId !== currentIndex.activeBankId) {
    index = { ...currentIndex, activeBankId };
    writeLibraryIndex(index);
  }

  const activeData = activeBankId ? readBankData(activeBankId) : null;
  let activeProgress = activeBankId ? readBankProgress(activeBankId) : null;
  if (activeBankId && !activeProgress) {
    const legacyProgress = readJson<unknown>(LEGACY_PROGRESS_KEY);
    if (legacyProgress) activeProgress = normalizeProgress(legacyProgress);
  }
  if (!activeBankId) {
    // 只恢复过答题记录、还没导题库的情况：进度放旧键里当孤儿进度的落点
    const legacyProgress = readJson<unknown>(LEGACY_PROGRESS_KEY);
    if (legacyProgress) activeProgress = normalizeProgress(legacyProgress);
  }
  return { index, activeData, activeProgress };
}

/** 清楚这本库的数据、进度与两处键（当前题库与后台库都适用） */
export function clearAllBankStorage(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (
        key === LIBRARY_KEY ||
        key === LEGACY_BANK_KEY ||
        key === LEGACY_PROGRESS_KEY ||
        key.startsWith(BANK_PREFIX) ||
        key.startsWith(PROGRESS_PREFIX)
      ) {
        keys.push(key);
      }
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

/** 把当前题库或归档库组装成备份里的条目列表，保持目录顺序 */
export function bankBackupEntries(
  banks: BankSummary[],
  activeBankId: string | null,
  active: { data: BankData; progress: Progress } | null,
  includeData: boolean,
): BankBackupEntry[] {
  return banks.map((summary) => {
    const isActive = summary.id === activeBankId;
    const data = isActive ? (active?.data ?? readBankData(summary.id)) : readBankData(summary.id);
    const progress = isActive
      ? (active?.progress ?? readBankProgress(summary.id))
      : readBankProgress(summary.id);
    return {
      id: summary.id,
      title: summary.title,
      data: includeData ? data : null,
      progress: progress ?? normalizeProgress({}),
      createdAt: summary.createdAt,
    };
  });
}
