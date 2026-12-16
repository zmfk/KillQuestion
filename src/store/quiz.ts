import { create } from 'zustand';
import { gradeEssayAnswer } from '../core/answerMatch';
import type { EssayVerdict } from '../core/answerMatch';
import {
  buildBackup,
  buildLibraryBackup,
  mergeProgress,
  parseBackupText,
} from '../core/backup';
import type { BackupImportSummary } from '../core/backup';
import { clampPlan, countsByType, DEFAULT_EXAM_PLAN, normalizePlan } from '../core/examPlan';
import { autoGrade, hasReferenceAnswer } from '../core/grade';
import { backfillLastAnswer, capInflatedStats, needsReview } from '../core/review';
import { mulberry32 } from '../core/rng';
import { freshSeed, shuffle, shuffleChoiceOptions } from '../core/shuffle';
import { indexBank, validateBank, withKeyOverrides } from '../data/bank';
import type { BankIndex } from '../data/bank';
import {
  bankBackupEntries,
  clearAllBankStorage,
  createBankId,
  LEGACY_BANK_KEY as BANK_KEY,
  LEGACY_PROGRESS_KEY as PROGRESS_KEY,
  loadOrMigrateLibrary,
  readBankData,
  readBankProgress,
  removeBankStorage,
  removeKey,
  summarizeBank,
  writeBankData,
  writeBankProgress,
  writeJson,
  writeLibraryIndex,
} from './library';
import type {
  BankData,
  BankSummary,
  ExamPlan,
  KeyOverrides,
  PracticeMode,
  Progress,
  Question,
  ResultItem,
  Session,
} from '../types';

const PLAN_KEY = 'killquestion.examplan.v1';
const EXAM_MINUTES = 60;

function emptyProgress(): Progress {
  return {
    records: {},
    stars: [],
    keyOverrides: {},
    session: null,
    finishedSessions: 0,
    lastStudyAt: null,
  };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

const TYPE_ORDER: Record<string, number> = { fill: 0, single: 1, multi: 2, judge: 3, short: 4, essay: 5 };

/** 两种考试卷：全题考试（整本题库配比抽题）、重点考试（只在划重点的题里配比抽题） */
export function isExamMode(mode: PracticeMode): boolean {
  return mode === 'exam' || mode === 'examKey';
}

export function modeLabel(mode: PracticeMode, topicTitle?: string): string {
  switch (mode) {
    case 'key':
      return '重点刷题';
    case 'all':
      return '全量刷题';
    case 'wrong':
      return '错题重刷 · 全部';
    case 'wrongKey':
      return '错题重刷 · 重点';
    case 'star':
      return '收藏夹';
    case 'exam':
      return '全题考试';
    case 'examKey':
      return '重点考试';
    case 'todo':
      return '未完成 · 全量';
    case 'todoKey':
      return '未完成 · 重点';
    case 'topic':
      return topicTitle ? `考点 · ${topicTitle}` : '考点练习';
    default:
      return '练习';
  }
}

interface QuizState {
  index: BankIndex | null;
  importError: string | null;
  /** 本机所有题库的目录（多题库 · 实验） */
  banks: BankSummary[];
  activeBankId: string | null;
  progress: Progress;
  session: Session | null;
  current: Question | null;
  picked: string[];
  fillInputs: string[];
  /** 简答 / 论述的作答输入（切换题目时清空） */
  essayInput: string;
  submitted: boolean;
  lastCorrect: boolean | null;
  awaitingSelfAssess: boolean;
  /** 简答 / 论述的自动对照结果；没答案或没写东西时为 null（走自评） */
  essayVerdict: EssayVerdict | null;
  /** 上次用过的考试配比（存在本机，开始考试前可以逐题型改） */
  examPlan: ExamPlan;
  booted: boolean;

  boot: () => void;
  /** 粘贴 JSON：默认替换当前题库；asNew=true 时另存为一本题库 */
  importBankText: (text: string, opts?: { asNew?: boolean }) => void;
  /** 解析好的题库直接灌进来（PDF/DOCX 转换走这条路）；asNew=true 时另存一本题库 */
  importBankData: (data: BankData, opts?: { keepProgress?: boolean; asNew?: boolean }) => void;
  /** 切换当前题库；数据读不出来时返回 false */
  switchBank: (id: string) => boolean;
  renameBank: (id: string, title: string) => void;
  /** 删除一本题库及其答题记录；删的是当前题库时自动切到下一本 */
  deleteBank: (id: string) => void;
  /** 把当前题库导出成 JSON 文本，便于备份或换设备 */
  exportBankJson: () => string | null;
  /** 把全部题库与答题情况打包成备份 JSON；没题库时仍会导出答题记录 */
  exportBackupText: (opts?: { includeBank?: boolean }) => string;
  /** 导入备份：merge 累加、replace 覆盖；结构不对会抛错（错误信息直接给用户看） */
  importBackup: (text: string, opts?: { mode?: 'merge' | 'replace' }) => BackupImportSummary;
  /** 清空本机所有题库与进度（测试与重置用；不碰云同步配置） */
  clearBank: () => void;
  start: (
    mode: PracticeMode,
    opts?: { topicId?: string; ordered?: boolean; plan?: ExamPlan },
  ) => boolean;
  /** 记下考试配比（下次开考直接沿用，存在本机） */
  setExamPlan: (plan: ExamPlan) => void;
  togglePick: (key: string) => void;
  setFill: (index: number, value: string) => void;
  setEssay: (text: string) => void;
  submit: () => void;
  selfAssess: (correct: boolean) => void;
  /** 推翻简答 / 论述的自动对照结果（词面匹配只是参照，人说了算） */
  reviseEssay: (correct: boolean) => void;
  next: () => void;
  finish: () => void;
  toggleStar: (id: string) => void;
  /**
   * 手动调重点：true 提升为重点，false 降为普通，null 恢复题库口径。
   * 改的是本机记录，不动导入进来的题库原文；全站的重点口径都跟着 index.keyIds 走。
   */
  setKeyOverride: (questionId: string, key: boolean | null) => void;
  resetAll: () => void;
}

interface WorkingBank {
  id: string;
  title: string;
  data: BankData;
  progress: Progress;
  createdAt: number;
}

export const useQuiz = create<QuizState>((set, get) => {
  const commit = (patch: Partial<Progress>) => {
    const progress = { ...get().progress, ...patch };
    const activeId = get().activeBankId;
    if (activeId) writeBankProgress(activeId, progress);
    // 旧键保持当前题库镜像：升级后立刻降级也还能读到当前题库，测试也照旧检查这个键
    writeJson(PROGRESS_KEY, progress);
    set({ progress });
  };

  const saveSession = (session: Session | null) => {
    commit({ session });
    set({ session });
  };

  /**
   * 会话的 queue 里可能残留旧题库的题 id（换题库、合并备份、旧版本数据都会碰到）。
   * 不清理的话：loadCurrent 找不到题 → current 为 null → 页面「没有进行中的练习」，
   * 回首页点「接着刷」又回到同一题，来回死循环。这里剔掉不存在的 id，并按位置重算进度。
   */
  const sanitizeSession = (session: Session | null, index: BankIndex | null): Session | null => {
    if (!session || !index) return session;
    const queue = Array.isArray(session.queue) ? session.queue : [];
    const known = queue.filter((id) => index.questionById.has(id));
    if (known.length === queue.length) return session;
    if (known.length === 0) return null;
    const passed = queue
      .slice(0, Math.max(0, Math.min(session.index ?? 0, queue.length)))
      .filter((id) => index.questionById.has(id)).length;
    return { ...session, queue: known, index: Math.min(passed, known.length) };
  };

  /**
   * 出一道题前的「上桌版」：选择题的选项每次重新打乱，字母按新位置重编，答案同步。
   * 返回的是副本，题库索引里的原题（背题稿、题库页、导出）保持原顺序不动。
   */
  const presentQuestion = (q: Question): Question => {
    if ((q.type !== 'single' && q.type !== 'multi') || (q.options?.length ?? 0) < 2) return q;
    const { options, answer } = shuffleChoiceOptions(q.options ?? [], q.answer ?? [], mulberry32(freshSeed()));
    return { ...q, options, answer };
  };

  const loadCurrent = (session: Session | null, index: BankIndex | null) => {
    if (!session || !index || session.index >= session.queue.length) {
      set({ current: null });
      return;
    }
    const q = index.questionById.get(session.queue[session.index]) ?? null;
    const shown = q ? presentQuestion(q) : null;
    // 填空至少给一个输入框：题库缺答案 / 缺 blanks 时如果按 0 个渲染，
    // 页面上没有可填的地方，提交按钮点了也不动，整轮练习就卡死在这一题。
    const fillCount =
      shown && shown.type === 'fill'
        ? Math.max(
            1,
            Number.isFinite(Number(shown.blanks)) ? Math.floor(Number(shown.blanks)) : 0,
            Array.isArray(shown.answer) ? shown.answer.length : 0,
          )
        : 0;
    set({
      current: shown,
      picked: [],
      fillInputs: new Array(fillCount).fill(''),
      essayInput: '',
      essayVerdict: null,
      submitted: false,
      lastCorrect: null,
      awaitingSelfAssess: false,
    });
  };

  /** 一道题的界面临时状态（切库 / 删库 / 导入题库时清掉） */
  const blankQuestionUi = () => ({
    current: null,
    picked: [] as string[],
    fillInputs: [] as string[],
    essayInput: '',
    submitted: false,
    lastCorrect: null,
    awaitingSelfAssess: false,
    essayVerdict: null,
  });

  /** 从题库数据与原始进度生成索引、清理会话；老数据顺手补 lastCorrect / 压回被放大的次数 */
  const makeBankIndex = (data: BankData, raw: Progress | null) => {
    const base = capInflatedStats(backfillLastAnswer({ ...emptyProgress(), ...(raw ?? {}) }));
    const index = indexBank(data, base.keyOverrides);
    const session = sanitizeSession(base.session, index);
    const progress = session === base.session ? base : { ...base, session };
    return { index, progress, session };
  };

  /** 把一本题库变成当前题库：落盘 + 更新目录 + 镜像旧键；切换和删当前库后都用它 */
  const activateBank = (id: string, data: BankData, raw: Progress | null, banks: BankSummary[]) => {
    const { index, progress, session } = makeBankIndex(data, raw);
    writeBankProgress(id, progress);
    writeJson(BANK_KEY, data);
    writeJson(PROGRESS_KEY, progress);
    writeLibraryIndex({ version: 1, activeBankId: id, banks });
    set({
      banks,
      activeBankId: id,
      index,
      importError: null,
      progress,
      session,
      ...blankQuestionUi(),
    });
    if (session) loadCurrent(session, index);
  };

  /** 导入题库：asNew=true 另存一本题库；默认替换当前题库 */
  const installBank = (data: BankData, opts: { keepProgress?: boolean; asNew?: boolean } = {}) => {
    const state = get();
    const asNew = opts.asNew === true || state.activeBankId === null;
    const id = asNew ? createBankId() : state.activeBankId!;
    const summary = state.banks.find((b) => b.id === id);
    const createdAt = summary?.createdAt ?? Date.now();
    let base: Progress;
    if (asNew) {
      base =
        state.activeBankId === null && state.banks.length === 0 && opts.keepProgress
          ? { ...emptyProgress(), ...state.progress }
          : emptyProgress();
    } else if (opts.keepProgress) {
      base = { ...emptyProgress(), ...state.progress };
    } else {
      base = emptyProgress();
    }
    const index = indexBank(data, base.keyOverrides);
    const session = sanitizeSession(base.session, index);
    const progress = session === base.session ? base : { ...base, session };
    writeBankData(id, data);
    writeBankProgress(id, progress);
    const nextSummary = summarizeBank(id, data, createdAt);
    const banks = asNew
      ? [...state.banks, nextSummary]
      : state.banks.some((b) => b.id === id)
        ? state.banks.map((b) => (b.id === id ? nextSummary : b))
        : [...state.banks, nextSummary];
    writeLibraryIndex({ version: 1, activeBankId: id, banks });
    writeJson(BANK_KEY, data);
    writeJson(PROGRESS_KEY, progress);
    set({
      banks,
      activeBankId: id,
      index,
      importError: null,
      progress,
      session,
      ...blankQuestionUi(),
    });
    if (session) loadCurrent(session, index);
  };

  const readLocalBank = (id: string): { data: BankData; progress: Progress } | null => {
    const state = get();
    if (id === state.activeBankId && state.index) {
      return { data: state.index.data, progress: state.progress };
    }
    const data = readBankData(id);
    if (!data) return null;
    return { data, progress: readBankProgress(id) ?? emptyProgress() };
  };

  const localWorkingBanks = (): Map<string, WorkingBank> => {
    const state = get();
    const out = new Map<string, WorkingBank>();
    for (const summary of state.banks) {
      const record = readLocalBank(summary.id);
      if (!record) continue;
      out.set(summary.id, {
        id: summary.id,
        title: summary.title,
        data: record.data,
        progress: record.progress,
        createdAt: summary.createdAt,
      });
    }
    if (out.size === 0 && state.index) {
      // 测试或极端情况下只有当前题库 index、目录为空时的兜底
      const id = state.activeBankId ?? 'default';
      out.set(id, {
        id,
        title: state.index.data.meta?.title?.trim() || '未命名题库',
        data: state.index.data,
        progress: state.progress,
        createdAt: 0,
      });
    }
    return out;
  };

  /** 记一次作答：题库记录、会话结果、本轮判定一起更新，三个入口（交卷 / 自评 / 改判）共用 */
  const mark = (questionId: string, correct: boolean, picked: string[], score?: number) => {
    const at = Date.now();
    const item: ResultItem = {
      questionId,
      correct,
      picked,
      at,
      ...(score === undefined ? {} : { score }),
    };
    const progress = get().progress;
    const prev = progress.records[questionId] ?? { right: 0, wrong: 0, lastAt: 0 };
    const session = get().session;
    const records = {
      ...progress.records,
      [questionId]: {
        right: prev.right + (correct ? 1 : 0),
        wrong: prev.wrong + (correct ? 0 : 1),
        lastAt: at,
        // 错题本只认最近一次：答错进来，答对出去
        lastCorrect: correct,
      },
    };
    commit({
      records,
      lastStudyAt: at,
      ...(session ? { session: { ...session, results: [...session.results, item] } } : {}),
    });
    if (session) set({ session: { ...session, results: [...session.results, item] } });
    set({ submitted: true, lastCorrect: correct, awaitingSelfAssess: false });
    return item;
  };

  const buildPool = (
    mode: PracticeMode,
    index: BankIndex,
    progress: Progress,
    topicId: string | undefined,
    ordered: boolean,
    plan: ExamPlan,
  ): string[] => {
    let ids: string[];
    switch (mode) {
      case 'key':
        ids = [...index.keyIds];
        break;
      case 'all':
        ids = [...index.allIds];
        break;
      case 'wrong':
        ids = index.questions
          .filter((q) => needsReview(progress.records[q.id]))
          .map((q) => q.id);
        break;
      case 'wrongKey': {
        // 与「错题重刷 · 全部」同一口径，只多一条：必须是划了重点的题
        const keyIds = new Set(index.keyIds);
        ids = index.questions
          .filter((q) => {
            if (!keyIds.has(q.id)) return false;
            return needsReview(progress.records[q.id]);
          })
          .map((q) => q.id);
        break;
      }
      case 'star':
        ids = progress.stars.filter((id) => index.questionById.has(id));
        break;
      // 「还没做过」：作答记录里没有这道题（做过一次就算完成，对错不论）
      case 'todo':
        ids = index.allIds.filter((id) => progress.records[id] === undefined);
        break;
      case 'todoKey':
        ids = index.keyIds.filter((id) => progress.records[id] === undefined);
        break;
      case 'topic':
        ids = index.questions
          .filter((q) => (topicId ? q.topicIds.includes(topicId) : false))
          .map((q) => q.id);
        break;
      case 'exam':
      case 'examKey': {
        // 同一套题量配比；重点考试只在划重点的题里抽，某题型不够就按实际数量出
        const keyOnly = mode === 'examKey';
        const keyIds = keyOnly ? new Set(index.keyIds) : null;
        // 用户可能把某题型填得比库存还多：按库存钳一遍，卷子题量以实际抽到的为准
        const wanted = clampPlan(plan, countsByType(index.questions, new Set(index.keyIds), keyOnly));
        const rng = mulberry32(Date.now() >>> 0);
        const picked: string[] = [];
        for (const [type, count] of Object.entries(wanted)) {
          if (count <= 0) continue;
          const bucket = index.questions
            .filter((q) => q.type === type && (keyIds === null || keyIds.has(q.id)))
            .map((q) => q.id);
          picked.push(...shuffle(bucket, rng).slice(0, count));
        }
        return picked
          .slice()
          .sort((a, b) => {
            const qa = index.questionById.get(a);
            const qb = index.questionById.get(b);
            const ta = TYPE_ORDER[qa?.type ?? ''] ?? 9;
            const tb = TYPE_ORDER[qb?.type ?? ''] ?? 9;
            if (ta !== tb) return ta - tb;
            return (qa?.no ?? 0) - (qb?.no ?? 0);
          });
      }
      default:
        ids = [...index.allIds];
    }
    if (ordered) return ids;
    return shuffle(ids, mulberry32((Date.now() ^ ids.length) >>> 0));
  };

  return {
    index: null,
    importError: null,
    banks: [],
    activeBankId: null,
    progress: emptyProgress(),
    session: null,
    current: null,
    picked: [],
    fillInputs: [],
    essayInput: '',
    submitted: false,
    lastCorrect: null,
    awaitingSelfAssess: false,
    essayVerdict: null,
    booted: false,
    examPlan: DEFAULT_EXAM_PLAN,

    boot: () => {
      if (get().booted) return;
      const loaded = loadOrMigrateLibrary();
      const library = loaded.index;
      let activeId = library.activeBankId;
      let activeData = loaded.activeData;
      // 当前库的数据读不出来时，尽量换到目录里第一本能读的库
      if (activeId && !activeData) {
        for (const bank of library.banks) {
          const candidate = readBankData(bank.id);
          if (candidate) {
            activeId = bank.id;
            activeData = candidate;
            library.activeBankId = bank.id;
            writeLibraryIndex(library);
            break;
          }
        }
      }
      if (activeId && !activeData) {
        activeId = null;
        library.activeBankId = null;
        writeLibraryIndex(library);
      }
      const examPlan = normalizePlan(readJson<ExamPlan>(PLAN_KEY) ?? DEFAULT_EXAM_PLAN);
      const rawProgress = activeId ? (readBankProgress(activeId) ?? loaded.activeProgress) : loaded.activeProgress;
      let index: BankIndex | null = null;
      let session: Session | null = null;
      let progress: Progress;
      if (activeData) {
        const made = makeBankIndex(activeData, rawProgress);
        index = made.index;
        session = made.session;
        progress = made.progress;
        if (activeId) {
          writeBankProgress(activeId, progress);
          writeJson(BANK_KEY, activeData);
        }
      } else {
        progress = capInflatedStats(backfillLastAnswer({ ...emptyProgress(), ...(rawProgress ?? {}) }));
      }
      writeJson(PROGRESS_KEY, progress);
      set({
        banks: library.banks,
        activeBankId: activeId,
        progress,
        index,
        examPlan,
        booted: true,
        session: null,
        ...blankQuestionUi(),
      });
      if (index && session) {
        set({ session });
        loadCurrent(session, index);
      }
    },

    importBankText: (text, opts) => {
      try {
        const parsed = validateBank(JSON.parse(text));
        installBank(parsed, { keepProgress: true, ...opts });
      } catch (err) {
        set({
          importError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    importBankData: (data, opts) => {
      try {
        const parsed = validateBank(data);
        installBank(parsed, opts);
      } catch (err) {
        set({ importError: err instanceof Error ? err.message : String(err) });
      }
    },

    switchBank: (id) => {
      const state = get();
      if (state.activeBankId === id) return true;
      const summary = state.banks.find((b) => b.id === id);
      if (!summary) {
        set({ importError: '找不到这个题库' });
        return false;
      }
      const data = readBankData(id);
      if (!data) {
        set({ importError: `题库「${summary.title}」的数据读不出来` });
        return false;
      }
      activateBank(id, data, readBankProgress(id), state.banks);
      return true;
    },

    renameBank: (id, title) => {
      const name = title.trim().slice(0, 60);
      if (!name) return;
      const state = get();
      const summary = state.banks.find((b) => b.id === id);
      if (!summary) return;
      const dataFromState = id === state.activeBankId && state.index ? state.index.data : null;
      const data = dataFromState ?? readBankData(id);
      if (!data) {
        set({ importError: `题库「${summary.title}」的数据读不出来` });
        return;
      }
      const nextData: BankData = { ...data, meta: { ...data.meta, title: name } };
      writeBankData(id, nextData);
      const nextBanks = state.banks.map((b) => (b.id === id ? { ...b, title: name } : b));
      writeLibraryIndex({ version: 1, activeBankId: state.activeBankId, banks: nextBanks });
      if (id === state.activeBankId) {
        writeJson(BANK_KEY, nextData);
        const index = indexBank(nextData, state.progress.keyOverrides);
        set({ index, banks: nextBanks });
      } else {
        set({ banks: nextBanks });
      }
    },

    deleteBank: (id) => {
      const state = get();
      const target = state.banks.find((b) => b.id === id);
      if (!target) return;
      const remaining = state.banks.filter((b) => b.id !== id);
      removeBankStorage(id);
      if (state.activeBankId !== id) {
        writeLibraryIndex({ version: 1, activeBankId: state.activeBankId, banks: remaining });
        set({ banks: remaining });
        return;
      }
      // 删的是当前题库：自动切到下一本能读的库；一本都没有就回到空态
      for (const next of remaining) {
        const data = readBankData(next.id);
        if (!data) continue;
        activateBank(next.id, data, readBankProgress(next.id), remaining);
        return;
      }
      writeLibraryIndex({ version: 1, activeBankId: null, banks: remaining });
      removeKey(BANK_KEY);
      removeKey(PROGRESS_KEY);
      set({
        banks: remaining,
        activeBankId: null,
        index: null,
        importError: null,
        progress: emptyProgress(),
        session: null,
        ...blankQuestionUi(),
      });
    },

    exportBankJson: () => {
      const index = get().index;
      if (!index) return null;
      return JSON.stringify(index.data, null, 1);
    },

    exportBackupText: (opts) => {
      const includeBank = opts?.includeBank ?? true;
      const state = get();
      // 没有题库但可能有「只恢复过答题记录」的孤儿进度，保持旧版单题库格式导出
      if (state.banks.length === 0) {
        return JSON.stringify(buildBackup(null, state.progress, false), null, 1);
      }
      const entries = bankBackupEntries(
        state.banks,
        state.activeBankId,
        state.index ? { data: state.index.data, progress: state.progress } : null,
        includeBank,
      );
      return JSON.stringify(
        buildLibraryBackup(entries, state.activeBankId, includeBank),
        null,
        1,
      );
    },

    importBackup: (text, opts) => {
      const backup = parseBackupText(text);
      const mode = opts?.mode ?? 'merge';
      const state = get();
      const local = localWorkingBanks();
      const localActiveId = state.activeBankId;

      // 先把备份里所有自带题库的数据校验完：任何一本结构不对就整份拒绝，本机一个字节都不动
      const incoming = backup.banks.map((entry) => ({
        ...entry,
        data: entry.data ? validateBank(entry.data) : null,
      }));
      const hasBankData = incoming.some((entry) => entry.data !== null);
      const bankImported = hasBankData;
      const legacy = backup.legacy;
      const final = new Map<string, WorkingBank>();
      let orphan: Progress | null = local.size === 0 ? state.progress : null;
      const titleEq = (a: string, b: string) =>
        a.trim().toLowerCase() === b.trim().toLowerCase();
      const findIn = (target: Map<string, WorkingBank>, id: string, title: string) =>
        target.get(id) ?? [...target.values()].find((b) => titleEq(b.title, title));
      const installFinal = (entry: {
        id: string;
        title: string;
        data: BankData;
        progress: Progress;
        createdAt: number;
      }) => {
        const title = entry.title.trim() || entry.data.meta?.title?.trim() || '未命名题库';
        final.set(entry.id, {
          id: entry.id,
          title,
          data: { ...entry.data, meta: { ...entry.data.meta, title } },
          progress: capInflatedStats(entry.progress),
          createdAt: entry.createdAt || Date.now(),
        });
      };

      if (mode === 'replace' && hasBankData) {
        // 覆盖：只留备份里带数据的题库；只带进度的条目尽量按 id / 标题接到本机已有题库
        for (const entry of incoming) {
          if (entry.data) {
            installFinal({
              id: entry.id,
              title: entry.title,
              data: entry.data,
              progress: entry.progress,
              createdAt: entry.createdAt,
            });
          } else {
            const matched = findIn(local, entry.id, entry.title);
            if (matched) {
              final.set(matched.id, { ...matched, progress: capInflatedStats(entry.progress) });
            }
          }
        }
      } else if (mode === 'replace') {
        // 备份没带题库：保留本机题库，只替换进度
        if (local.size === 0) {
          const source = incoming.find((e) => e.id === backup.activeBankId) ?? incoming[0];
          orphan = capInflatedStats(source?.progress ?? backup.progress);
        } else {
          for (const [id, bank] of local) final.set(id, bank);
          for (const entry of incoming) {
            if (legacy) {
              const targetId =
                localActiveId && final.has(localActiveId)
                  ? localActiveId
                  : (final.keys().next().value as string | undefined);
              if (targetId) {
                const target = final.get(targetId)!;
                final.set(targetId, { ...target, progress: capInflatedStats(entry.progress) });
              }
            } else {
              const matched = findIn(final, entry.id, entry.title);
              if (matched) {
                final.set(matched.id, { ...matched, progress: capInflatedStats(entry.progress) });
              }
            }
          }
        }
      } else {
        // 合并：从本机题库出发，按 id / 标题对齐备份里的每一本
        for (const [id, bank] of local) final.set(id, bank);
        for (const entry of incoming) {
          if (entry.data) {
            let matched = findIn(final, entry.id, entry.title);
            if (matched && legacy && !titleEq(matched.title, entry.title)) {
              // 旧版单题库 id 固定是 default；标题不一样多半是另一本，别拿它覆盖本机同名 id 的库
              matched = undefined;
            }
            if (matched) {
              final.set(matched.id, {
                ...matched,
                data: { ...entry.data, meta: { ...entry.data.meta, title: matched.title } },
                progress: capInflatedStats(mergeProgress(matched.progress, entry.progress)),
              });
            } else {
              const id = final.has(entry.id) ? createBankId() : entry.id;
              installFinal({
                id,
                title: entry.title,
                data: entry.data,
                progress: entry.progress,
                createdAt: entry.createdAt,
              });
            }
          } else if (legacy) {
            // 旧版「只搬答题情况」的备份：并到当前题库；本机也没有题库时作为孤儿进度
            const targetId =
              localActiveId && final.has(localActiveId)
                ? localActiveId
                : final.size === 1
                  ? (final.keys().next().value as string | undefined)
                  : undefined;
            if (targetId) {
              const target = final.get(targetId)!;
              final.set(targetId, {
                ...target,
                progress: capInflatedStats(mergeProgress(target.progress, entry.progress)),
              });
            } else if (final.size === 0) {
              orphan = capInflatedStats(mergeProgress(orphan ?? emptyProgress(), entry.progress));
            }
          } else {
            const matched = findIn(final, entry.id, entry.title);
            if (matched) {
              final.set(matched.id, {
                ...matched,
                progress: capInflatedStats(mergeProgress(matched.progress, entry.progress)),
              });
            } else if (final.size === 0) {
              orphan = capInflatedStats(mergeProgress(orphan ?? emptyProgress(), entry.progress));
            }
          }
        }
      }

      // 决定当前题库：合并不动本机当前库；覆盖以备份的当前库为准，进度-only 时留在本机当前库
      let nextActive: string | null = null;
      if (final.size > 0) {
        const preferred = backup.activeBankId;
        if (mode === 'merge') {
          nextActive =
            (localActiveId && final.has(localActiveId) ? localActiveId : null) ??
            (preferred && final.has(preferred) ? preferred : null) ??
            (final.keys().next().value as string | undefined) ??
            null;
        } else if (hasBankData) {
          nextActive =
            (preferred && final.has(preferred) ? preferred : null) ??
            (final.keys().next().value as string | undefined) ??
            null;
        } else {
          nextActive =
            (localActiveId && final.has(localActiveId) ? localActiveId : null) ??
            (preferred && final.has(preferred) ? preferred : null) ??
            (final.keys().next().value as string | undefined) ??
            null;
        }
      }

      // 计算当前库的索引/清洗会话；其它库保持各自进度
      let activeData: BankData | null = null;
      let activeIndex: BankIndex | null = null;
      let activeProgress: Progress | null = null;
      let activeSession: Session | null = null;
      if (nextActive) {
        const activeBank = final.get(nextActive);
        if (activeBank) {
          const made = makeBankIndex(activeBank.data, activeBank.progress);
          activeData = activeBank.data;
          activeIndex = made.index;
          activeProgress = made.progress;
          activeSession = made.session;
          final.set(nextActive, { ...activeBank, progress: activeProgress });
          orphan = null;
        } else {
          nextActive = null;
        }
      }

      // 本机有、备份里没有的题库在「覆盖」时才删除；合并保留
      for (const id of local.keys()) {
        if (!final.has(id)) removeBankStorage(id);
      }
      // 先把最终题库与进度落盘，再改目录；任何一本写不进去也不影响其它库
      const summaries: BankSummary[] = [];
      for (const [id, bank] of final) {
        const progress = id === nextActive && activeProgress ? activeProgress : capInflatedStats(bank.progress);
        writeBankData(id, bank.data);
        writeBankProgress(id, progress);
        summaries.push(summarizeBank(id, bank.data, bank.createdAt));
      }

      if (nextActive && activeData && activeIndex && activeProgress) {
        writeJson(BANK_KEY, activeData);
        writeJson(PROGRESS_KEY, activeProgress);
        writeLibraryIndex({ version: 1, activeBankId: nextActive, banks: summaries });
        set({
          banks: summaries,
          activeBankId: nextActive,
          index: activeIndex,
          importError: null,
          progress: activeProgress,
          session: activeSession,
          ...blankQuestionUi(),
        });
        if (activeSession) loadCurrent(activeSession, activeIndex);
      } else {
        const finalOrphan = orphan ? capInflatedStats(orphan) : emptyProgress();
        removeKey(BANK_KEY);
        writeJson(PROGRESS_KEY, finalOrphan);
        writeLibraryIndex({ version: 1, activeBankId: null, banks: summaries });
        set({
          banks: summaries,
          activeBankId: null,
          index: null,
          importError: null,
          progress: finalOrphan,
          session: finalOrphan.session,
          ...blankQuestionUi(),
        });
      }

      const finalProgress = [...final.values()].map((b) => b.progress);
      if (final.size === 0) finalProgress.push(orphan ?? emptyProgress());
      const stats = finalProgress.reduce(
        (acc, p) => ({
          records: acc.records + Object.keys(p.records ?? {}).length,
          stars: acc.stars + (p.stars?.length ?? 0),
          finishedSessions: acc.finishedSessions + (p.finishedSessions ?? 0),
        }),
        { records: 0, stars: 0, finishedSessions: 0 },
      );
      return {
        mode,
        bankImported,
        questionCount: summaries.reduce((n, b) => n + b.questionCount, 0),
        records: stats.records,
        stars: stats.stars,
        finishedSessions: stats.finishedSessions,
        sessionResumed: Boolean(activeSession) && activeSession === backup.progress.session,
      };
    },

    clearBank: () => {
      clearAllBankStorage();
      set({
        index: null,
        importError: null,
        banks: [],
        activeBankId: null,
        progress: emptyProgress(),
        session: null,
        ...blankQuestionUi(),
      });
    },

    start: (mode, opts) => {
      const index = get().index;
      if (!index) return false;
      const topicId = opts?.topicId;
      const exam = isExamMode(mode);
      // 考试按用户给的配比组卷（没给就用上次存的那套），非考试模式不看配比
      const plan = exam ? normalizePlan(opts?.plan ?? get().examPlan) : DEFAULT_EXAM_PLAN;
      const pool = buildPool(
        mode,
        index,
        get().progress,
        topicId,
        opts?.ordered ?? exam,
        plan,
      );
      if (pool.length === 0) return false;
      const topicTitle = topicId ? index.topicById.get(topicId)?.title : undefined;
      const session: Session = {
        mode,
        topicId,
        label: modeLabel(mode, topicTitle),
        queue: pool,
        index: 0,
        results: [],
        startedAt: Date.now(),
        endsAt: exam ? Date.now() + EXAM_MINUTES * 60_000 : null,
        ...(exam ? { plan } : {}),
      };
      saveSession(session);
      loadCurrent(session, index);
      return true;
    },

    setExamPlan: (plan) => {
      const normalized = normalizePlan(plan);
      writeJson(PLAN_KEY, normalized);
      set({ examPlan: normalized });
    },

    togglePick: (key) => {
      const { current, picked, submitted } = get();
      if (!current || submitted) return;
      // 单选与判断题只能选一个
      if (current.type === 'single' || current.type === 'judge') {
        set({ picked: [key] });
        return;
      }
      set({ picked: picked.includes(key) ? picked.filter((k) => k !== key) : [...picked, key] });
    },

    setFill: (index, value) => {
      const next = get().fillInputs.slice();
      next[index] = value;
      set({ fillInputs: next });
    },

    setEssay: (text) => {
      if (get().submitted) return;
      set({ essayInput: text });
    },

    submit: () => {
      const { current, picked, fillInputs, essayInput, submitted } = get();
      if (!current || submitted) return;

      // 简答 / 论述：有输入且题库有参考答案时按要点对照判，否则退回复习自评
      if (current.type === 'short' || current.type === 'essay') {
        const verdict = gradeEssayAnswer(current, essayInput);
        if (verdict === null) {
          set({ submitted: true, awaitingSelfAssess: true, lastCorrect: null, essayVerdict: null });
          return;
        }
        mark(current.id, verdict.correct, [essayInput.trim().slice(0, 4000)], verdict.score);
        set({ essayVerdict: verdict });
        return;
      }

      // 题库没给答案的题：作答不是必需的（用户本来也没有可对照的东西），
      // 交了就看答案 + 自评，不再因为「没东西可交」把页面卡死。
      const hasKey = hasReferenceAnswer(current);
      if (hasKey) {
        const isChoiceLike =
          current.type === 'single' || current.type === 'multi' || current.type === 'judge';
        if (isChoiceLike && picked.length === 0 && (current.options?.length ?? 0) > 0) return;
        if (current.type === 'fill' && fillInputs.length > 0 && fillInputs.every((v) => v.trim() === '')) {
          return;
        }
      }

      // 选择题没解析出选项：页面上没有可点的字母，直接进「看答案 + 自评」
      if (
        (current.type === 'single' || current.type === 'multi') &&
        (current.options?.length ?? 0) === 0
      ) {
        set({ submitted: true, awaitingSelfAssess: true, lastCorrect: null });
        return;
      }

      const verdict = autoGrade(current, current.type === 'fill' ? fillInputs : picked);
      if (verdict === null) {
        set({ submitted: true, awaitingSelfAssess: true, lastCorrect: null });
        return;
      }
      mark(current.id, verdict, current.type === 'fill' ? fillInputs.slice() : picked.slice());
    },

    selfAssess: (correct) => {
      const { current, awaitingSelfAssess } = get();
      if (!current || !awaitingSelfAssess) return;
      mark(current.id, correct, []);
    },

    reviseEssay: (correct) => {
      const { current, session, submitted, awaitingSelfAssess, lastCorrect } = get();
      if (!current || !submitted || awaitingSelfAssess) return;
      if (current.type !== 'short' && current.type !== 'essay') return;
      if (lastCorrect === correct) return;
      // 词面匹配只是参照分：改判时先把上一次记的分回滚，再记新的，别让同一道题记两遍
      const progress = get().progress;
      const prev = progress.records[current.id] ?? { right: 0, wrong: 0, lastAt: Date.now() };
      const records = {
        ...progress.records,
        [current.id]: {
          right: Math.max(0, prev.right - (lastCorrect ? 1 : 0) + (correct ? 1 : 0)),
          wrong: Math.max(0, prev.wrong - (lastCorrect === false ? 1 : 0) + (correct ? 0 : 1)),
          lastAt: prev.lastAt,
          lastCorrect: correct,
        },
      };
      const last = session?.results.at(-1);
      const results =
        session && last && last.questionId === current.id
          ? [...session.results.slice(0, -1), { ...last, correct }]
          : (session?.results ?? []);
      commit({ records, ...(session ? { session: { ...session, results } } : {}) });
      if (session) set({ session: { ...session, results } });
      set({ lastCorrect: correct });
    },

    next: () => {
      const session = get().session;
      const index = get().index;
      if (!session) return;
      const nextSession: Session = { ...session, index: session.index + 1 };
      saveSession(nextSession);
      loadCurrent(nextSession, index);
    },

    finish: () => {
      const session = get().session;
      if (!session) return;
      const progress = get().progress;
      const done: Session = { ...session, index: session.queue.length };
      commit({ session: done, finishedSessions: progress.finishedSessions + 1 });
      set({ current: null });
    },

    toggleStar: (id) => {
      const stars = get().progress.stars;
      commit({ stars: stars.includes(id) ? stars.filter((x) => x !== id) : [...stars, id] });
    },

    setKeyOverride: (questionId, key) => {
      const index = get().index;
      const question = index?.questionById.get(questionId);
      if (!index || !question) return;
      const overrides: KeyOverrides = { ...(get().progress.keyOverrides ?? {}) };
      const base = (question.topicIds?.length ?? 0) > 0;
      // 与题库口径一致就不必留记录：恢复默认 = 删掉覆盖，数据保持干净
      if (key === null || key === base) delete overrides[questionId];
      else overrides[questionId] = key;
      const progress = { ...get().progress, keyOverrides: overrides };
      const activeId = get().activeBankId;
      if (activeId) writeBankProgress(activeId, progress);
      writeJson(PROGRESS_KEY, progress);
      set({ progress, index: withKeyOverrides(index, overrides) });
    },

    resetAll: () => {
      const progress = emptyProgress();
      const activeId = get().activeBankId;
      if (activeId) writeBankProgress(activeId, progress);
      writeJson(PROGRESS_KEY, progress);
      set({ progress, session: null, current: null });
    },
  };
});
