/**
 * 备份文件的「打包 / 解包 / 合并」。
 *
 * 用户数据全在本机 localStorage 里，换设备（或清缓存）就没了，所以这里做一份可搬家的 JSON：
 * 答题记录、收藏、完成轮次、正在进行的练习，可选连题库一起带上。
 *
 * 这里只做纯数据：不碰 DOM、不读写 localStorage，由 store 决定写到哪、页面决定怎么下载。
 */
import { readPlan } from './examPlan';
import type {
  BankBackupEntry,
  BankData,
  KeyOverrides,
  Progress,
  QuestionRecord,
  Session,
} from '../types';

export const BACKUP_APP = 'killquestion';
export const BACKUP_KIND = 'backup';
/** 旧版只装一本题库的备份格式 */
export const BACKUP_VERSION = 1;
/** 多题库备份格式：多一个 `banks` 数组，旧字段保留给旧客户端读当前题库 */
export const LIBRARY_BACKUP_VERSION = 2;
export const LEGACY_BANK_ID = 'default';
const LEGACY_BANK_TITLE = '备份题库';

/** 备份里会给页面看的摘要，省得导入后还要自己数 */
export interface BackupStats {
  questionCount: number;
  answered: number;
  right: number;
  wrong: number;
  stars: number;
  finishedSessions: number;
}

export interface BackupFile {
  app: typeof BACKUP_APP;
  kind: typeof BACKUP_KIND;
  version: number;
  /** ISO 时间串，出问题时能对上是哪一份 */
  exportedAt: string;
  stats: BackupStats;
  progress: Progress;
  /** 不带题库时为 null：只搬家答题情况，题库在另一台设备上自己导入 */
  bank: BankData | null;
  /** v2：全部题库。旧备份没有这个字段 */
  banks?: BankBackupEntry[];
  /** v2：备份时的当前题库 id */
  activeBankId?: string | null;
}

/** 解析后的备份总是带 banks 数组；legacy=true 表示来自单题库旧格式 */
export interface ParsedBackup extends BackupFile {
  banks: BankBackupEntry[];
  activeBankId: string | null;
  legacy: boolean;
}

/** 导入完成后的回执，页面直接照着显示 */
export interface BackupImportSummary {
  mode: 'merge' | 'replace';
  /** 这份备份里带了题库、并且已经替换掉本机题库 */
  bankImported: boolean;
  questionCount: number;
  records: number;
  stars: number;
  finishedSessions: number;
  /** 备份里带的进行中练习是否被采纳（合并模式下以本机为准，通常为 false） */
  sessionResumed: boolean;
}

const MODES = new Set([
  'key',
  'all',
  'wrong',
  'wrongKey',
  'star',
  'topic',
  'exam',
  'examKey',
  'todo',
  'todoKey',
]);

/** 摘要：题数、答过多少、对错次数、收藏数、完成轮次 */
export function summarizeProgress(progress: Progress, questionCount = 0): BackupStats {
  const records = Object.values(progress.records ?? {});
  return {
    questionCount,
    answered: records.length,
    right: records.reduce((n, r) => n + (Number(r?.right) || 0), 0),
    wrong: records.reduce((n, r) => n + (Number(r?.wrong) || 0), 0),
    stars: (progress.stars ?? []).length,
    finishedSessions: Math.max(0, Math.floor(Number(progress.finishedSessions) || 0)),
  };
}

/** 组装一份备份。includeBank=false 时只带答题情况 */
export function buildBackup(
  bank: BankData | null,
  progress: Progress,
  includeBank: boolean,
  now: Date = new Date(),
): BackupFile {
  const withBank = includeBank && bank ? bank : null;
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    stats: summarizeProgress(progress, withBank?.questions?.length ?? 0),
    progress,
    bank: withBank,
  };
}

/**
 * 多题库备份。legacy 字段（progress / bank）镜像当前题库，旧版 KillQuestion 读到它
 * 仍能看到当前题库；新版本读 `banks` 拿到全部题库和各自进度。
 */
export function buildLibraryBackup(
  banks: BankBackupEntry[],
  activeBankId: string | null,
  includeBank: boolean,
  now: Date = new Date(),
): BackupFile {
  const included = banks.map((entry) => ({
    ...entry,
    title: entry.title.trim() || entry.data?.meta?.title?.trim() || LEGACY_BANK_TITLE,
    data: includeBank ? entry.data : null,
  }));
  const activeId =
    activeBankId && included.some((b) => b.id === activeBankId)
      ? activeBankId
      : (included[0]?.id ?? null);
  const active = included.find((b) => b.id === activeId) ?? null;
  const progress = active?.progress ?? normalizeProgress({});
  const bank = active?.data ?? null;
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: LIBRARY_BACKUP_VERSION,
    exportedAt: now.toISOString(),
    stats: summarizeProgress(progress, bank?.questions?.length ?? 0),
    progress,
    bank,
    banks: included,
    activeBankId: activeId,
  };
}

/** 下载文件名：带日期与时分，导出多份也认得出先后 */
export function backupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
    now.getHours(),
  )}${pad(now.getMinutes())}`;
  return `KillQuestion-备份-${stamp}.json`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 手动重点调整：只认「id → 布尔」，坏值逐条丢掉 */
function normalizeKeyOverrides(raw: unknown): KeyOverrides {
  const out: KeyOverrides = {};
  if (isRecord(raw)) {
    for (const [id, value] of Object.entries(raw)) {
      if (typeof value === 'boolean' && id !== '') out[id] = value;
    }
  }
  return out;
}

function normalizeRecord(raw: unknown): QuestionRecord | null {
  if (!isRecord(raw)) return null;
  const right = Number(raw.right);
  const wrong = Number(raw.wrong);
  if (!Number.isFinite(right) || !Number.isFinite(wrong)) return null;
  const lastAt = Number(raw.lastAt);
  return {
    right: Math.max(0, Math.floor(right)),
    wrong: Math.max(0, Math.floor(wrong)),
    lastAt: Number.isFinite(lastAt) ? lastAt : 0,
    // 老备份没有这个字段：不硬编，读取时由 review.ts 按累计次数兜底
    ...(typeof raw.lastCorrect === 'boolean' ? { lastCorrect: raw.lastCorrect } : {}),
  };
}

function normalizeSession(raw: unknown): Session | null {  if (!isRecord(raw)) return null;
  const queue = raw.queue;
  if (!Array.isArray(queue) || queue.some((id) => typeof id !== 'string')) return null;
  const mode = typeof raw.mode === 'string' && MODES.has(raw.mode) ? raw.mode : null;
  if (mode === null) return null;
  const index = Number(raw.index);
  if (!Number.isFinite(index) || index < 0) return null;
  const results = Array.isArray(raw.results) ? raw.results : [];
  const plan = readPlan(raw.plan);
  return {
    mode: mode as Session['mode'],
    topicId: typeof raw.topicId === 'string' ? raw.topicId : undefined,
    label: typeof raw.label === 'string' ? raw.label : '练习',
    queue,
    index: Math.floor(index),
    // 结果明细只用于结算页，结构不对就丢掉，不影响主数据
    results: results.filter(isRecord).map((r) => ({
      questionId: String(r.questionId ?? ''),
      correct: r.correct === true,
      picked: Array.isArray(r.picked) ? r.picked.map((p) => String(p)) : [],
      at: Number(r.at) || 0,
      ...(Number.isFinite(Number(r.score)) ? { score: Number(r.score) } : {}),
    })),
    startedAt: Number(raw.startedAt) || 0,
    endsAt: raw.endsAt === null || raw.endsAt === undefined ? null : Number(raw.endsAt) || null,
    // 考试卷的题型配比：备份恢复后「再来一轮」还按同一套题量出
    ...(plan ? { plan } : {}),
  };
}

/**
 * 把任意来源的进度收拾成合法结构。坏掉的记录直接丢掉，而不是整份拒绝：
 * 备份能救回多少是多少，总比因为一条脏数据全都导不进去强。
 */
export function normalizeProgress(raw: unknown): Progress {
  const source = isRecord(raw) ? raw : {};
  const records: Record<string, QuestionRecord> = {};
  if (isRecord(source.records)) {
    for (const [id, value] of Object.entries(source.records)) {
      const record = normalizeRecord(value);
      if (record) records[id] = record;
    }
  }
  const stars = Array.isArray(source.stars)
    ? Array.from(new Set(source.stars.filter((s): s is string => typeof s === 'string')))
    : [];
  const lastStudyAt = Number(source.lastStudyAt);
  return {
    records,
    stars,
    keyOverrides: normalizeKeyOverrides(source.keyOverrides),
    session: normalizeSession(source.session),
    finishedSessions: Math.max(0, Math.floor(Number(source.finishedSessions) || 0)),
    lastStudyAt: Number.isFinite(lastStudyAt) && lastStudyAt > 0 ? lastStudyAt : null,
  };
}

function asBankData(value: unknown): BankData | null {
  return isRecord(value) && Array.isArray(value.questions)
    ? (value as unknown as BankData)
    : null;
}

function normalizeBankEntry(raw: unknown, index: number): BankBackupEntry | null {
  if (!isRecord(raw)) return null;
  const data = asBankData(raw.data);
  const progress = normalizeProgress(isRecord(raw.progress) ? raw.progress : {});
  const title =
    typeof raw.title === 'string' && raw.title.trim()
      ? raw.title.trim()
      : data?.meta?.title?.trim() || LEGACY_BANK_TITLE;
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `bank_${index + 1}`,
    title,
    data,
    progress,
    createdAt: Number(raw.createdAt) || 0,
  };
}

/**
 * 解析备份文本。
 *
 * 认三种输入：带 `banks` 的多题库备份、旧的单题库备份（`bank` + `progress`）、
 * 以及裸的 `{ records, stars }` 进度对象（早期版本有可能手工存过这种）。
 * 其余一律抛错，错误信息直接给用户看。
 */
export function parseBackupText(text: string): ParsedBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('这不是 JSON 文件，选错了？');
  }
  if (!isRecord(raw)) throw new Error('备份文件格式不对：顶层应该是一个对象');
  if (typeof raw.app === 'string' && raw.app !== BACKUP_APP) {
    throw new Error(`这份文件来自「${raw.app}」，不是 KillQuestion 的备份`);
  }
  const rawBanks = raw.banks;
  const hasBanks = Array.isArray(rawBanks) && rawBanks.length > 0;
  const hasProgress = isRecord(raw.progress) || isRecord(raw.records) || hasBanks;
  if (!hasProgress) throw new Error('备份里没有找到答题记录（progress / records）');

  if (Array.isArray(rawBanks) && rawBanks.length > 0) {
    const banks: BankBackupEntry[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < rawBanks.length; i += 1) {
      const entry = normalizeBankEntry(rawBanks[i], i);
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      banks.push(entry);
    }
    if (banks.length === 0) throw new Error('备份里的题库列表是空的');
    const activeId =
      typeof raw.activeBankId === 'string' && banks.some((b) => b.id === raw.activeBankId)
        ? raw.activeBankId
        : banks[0].id;
    const active = banks.find((b) => b.id === activeId) ?? banks[0];
    return {
      app: BACKUP_APP,
      kind: BACKUP_KIND,
      version: Number(raw.version) || LIBRARY_BACKUP_VERSION,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
      stats: summarizeProgress(active.progress, active.data?.questions?.length ?? 0),
      progress: active.progress,
      bank: active.data,
      banks,
      activeBankId: activeId,
      legacy: false,
    };
  }

  const progress = normalizeProgress(isRecord(raw.progress) ? raw.progress : raw);
  const bank = asBankData(raw.bank);
  const entry: BankBackupEntry = {
    id: LEGACY_BANK_ID,
    title: bank?.meta?.title?.trim() || LEGACY_BANK_TITLE,
    data: bank,
    progress,
    createdAt: 0,
  };
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: Number(raw.version) || BACKUP_VERSION,
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : '',
    stats: summarizeProgress(progress, bank?.questions?.length ?? 0),
    progress,
    bank,
    banks: [entry],
    activeBankId: bank ? LEGACY_BANK_ID : null,
    legacy: true,
  };
}

/** 给云同步的冲突检查用：取出备份涉及哪些题库（id + 标题） */
export function backupBankHeadings(
  backup: Pick<BackupFile, 'banks' | 'bank'>,
): Array<{ id?: string; title: string }> {
  if (backup.banks && backup.banks.length > 0) {
    return backup.banks.map((b) => ({
      id: b.id,
      title: b.title.trim() || b.data?.meta?.title?.trim() || LEGACY_BANK_TITLE,
    }));
  }
  if (backup.bank) {
    return [{ title: backup.bank.meta?.title?.trim() || LEGACY_BANK_TITLE }];
  }
  return [];
}

/**
 * 合并两份进度：同一道题的对错次数取较大值（对比，不相加）、收藏取并集、
 * 完成轮次取较大值、最后学习时间取较晚的。
 *
 * 为什么不是相加：云端的快照本身就是「整段历史」，登录自动同步每次都会 merge，
 * 相加等于每刷新一次页面就把次数翻一倍（对 267、错 272 就是这么来的）。两份进度
 * 通常覆盖同一段学习历史，取较大值才不会被同步次数污染；代价是两台设备各自独立
 * 多答的那几次里，只保留多的那一边，不影响错题本（错题本只看 lastCorrect）。
 */
export function mergeProgress(local: Progress, incoming: Progress): Progress {
  const records: Record<string, QuestionRecord> = { ...local.records };
  for (const [id, add] of Object.entries(incoming.records)) {
    const prev = records[id];
    if (!prev) {
      records[id] = { ...add };
      continue;
    }
    // 「最近一次对错」只能有一个：以作答时间更晚的那边为准，
    // 否则两台设备一合并，错题本里的题答对了也退不出去（或反过来）。
    const newer = add.lastAt >= prev.lastAt ? add : prev;
    const older = newer === add ? prev : add;
    const lastCorrect = newer.lastCorrect ?? older.lastCorrect;
    records[id] = {
      right: Math.max(prev.right, add.right),
      wrong: Math.max(prev.wrong, add.wrong),
      lastAt: Math.max(prev.lastAt, add.lastAt),
      ...(lastCorrect === undefined ? {} : { lastCorrect }),
    };
  }
  return {
    records,
    stars: Array.from(new Set([...(local.stars ?? []), ...(incoming.stars ?? [])])),
    // 手动改过重点状态的题：两边都有以本机为准（那是这台机器上刚动过的手）
    keyOverrides: { ...(incoming.keyOverrides ?? {}), ...(local.keyOverrides ?? {}) },
    // 正在进行的练习以本机为准：那是这台设备上真实没刷完的那一轮
    session: local.session ?? incoming.session,
    finishedSessions: Math.max(local.finishedSessions ?? 0, incoming.finishedSessions ?? 0),
    lastStudyAt: Math.max(local.lastStudyAt ?? 0, incoming.lastStudyAt ?? 0) || null,
  };
}
