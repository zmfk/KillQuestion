import { create } from 'zustand';
import { gradeEssayAnswer } from '../core/answerMatch';
import type { EssayVerdict } from '../core/answerMatch';
import { buildBackup, mergeProgress, parseBackupText, summarizeProgress } from '../core/backup';
import type { BackupImportSummary } from '../core/backup';
import { clampPlan, countsByType, DEFAULT_EXAM_PLAN, normalizePlan } from '../core/examPlan';
import { autoGrade, hasReferenceAnswer } from '../core/grade';
import { backfillLastAnswer, capInflatedCounts, needsReview } from '../core/review';
import { mulberry32 } from '../core/rng';
import { freshSeed, shuffle, shuffleChoiceOptions } from '../core/shuffle';
import { indexBank, validateBank, withKeyOverrides } from '../data/bank';
import type { BankIndex } from '../data/bank';
import type {
  BankData,
  ExamPlan,
  KeyOverrides,
  PracticeMode,
  Progress,
  Question,
  ResultItem,
  Session,
} from '../types';

const PROGRESS_KEY = 'killquestion.progress.v1';
const BANK_KEY = 'killquestion.bank.v1';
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

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 隐私模式 / 配额不足时静默降级为「本次有效」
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
  importBankText: (text: string) => void;
  /** 解析好的题库直接灌进来（PDF/DOCX 转换走这条路） */
  importBankData: (data: BankData, opts?: { keepProgress?: boolean }) => void;
  /** 把当前题库导出成 JSON 文本，便于备份或换设备 */
  exportBankJson: () => string | null;
  /** 把答题情况（可带题库）打包成备份 JSON 文本；没题库且不带题库时仍会导出答题记录 */
  exportBackupText: (opts?: { includeBank?: boolean }) => string;
  /** 导入备份：merge 累加、replace 覆盖；结构不对会抛错（错误信息直接给用户看） */
  importBackup: (text: string, opts?: { mode?: 'merge' | 'replace' }) => BackupImportSummary;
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

export const useQuiz = create<QuizState>((set, get) => {
  const commit = (patch: Partial<Progress>) => {
    const progress = { ...get().progress, ...patch };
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
      const stored = { ...emptyProgress(), ...(readJson<Progress>(PROGRESS_KEY) ?? {}) };
      // 老数据只有对错次数：拿没刷完的那一轮结果补上「最近一次」，升级后错题本立刻准
      const progress = capInflatedCounts(backfillLastAnswer(stored));
      if (progress !== stored) writeJson(PROGRESS_KEY, progress);
      const examPlan = normalizePlan(readJson<ExamPlan>(PLAN_KEY) ?? DEFAULT_EXAM_PLAN);
      const rawBank = readJson<BankData>(BANK_KEY);
      let index: BankIndex | null = null;
      if (rawBank) {
        try {
          index = indexBank(validateBank(rawBank), progress.keyOverrides);
        } catch {
          index = null;
        }
      }
      set({ progress, index, examPlan, booted: true });
      // 旧题库留下的会话先清洗一遍：queue 里对不上现在题库的 id 全部剔掉
      const session = sanitizeSession(progress.session, index);
      if (session !== progress.session) {
        const repaired = { ...progress, session };
        writeJson(PROGRESS_KEY, repaired);
        set({ progress: repaired });
      }
      if (index && session) {
        set({ session });
        loadCurrent(session, index);
      }
    },

    importBankText: (text) => {
      try {
        const parsed = validateBank(JSON.parse(text));
        const progress = { ...emptyProgress(), ...(readJson<Progress>(PROGRESS_KEY) ?? {}) };
        const index = indexBank(parsed, progress.keyOverrides);
        const session = sanitizeSession(progress.session, index);
        writeJson(BANK_KEY, parsed);
        if (session !== progress.session) writeJson(PROGRESS_KEY, { ...progress, session });
        set({ index, importError: null, progress: { ...progress, session }, session });
        if (session) loadCurrent(session, index);
      } catch (err) {
        set({
          importError: err instanceof Error ? err.message : String(err),
        });
      }
    },

    importBankData: (data, opts) => {
      try {
        const parsed = validateBank(data);
        // 换题库时按旧 id 记的错题/收藏/重点调整都会张冠李戴，默认一起清掉
        const keep = opts?.keepProgress ? readJson<Progress>(PROGRESS_KEY) : null;
        const base = keep ? { ...emptyProgress(), ...keep } : emptyProgress();
        const index = indexBank(parsed, base.keyOverrides);
        const session = sanitizeSession(base.session, index);
        const progress = session === base.session ? base : { ...base, session };
        writeJson(BANK_KEY, parsed);
        writeJson(PROGRESS_KEY, progress);
        set({
          index,
          importError: null,
          progress,
          session,
          current: null,
          submitted: false,
          lastCorrect: null,
          awaitingSelfAssess: false,
          essayInput: '',
          essayVerdict: null,
        });
        if (session) loadCurrent(session, index);
      } catch (err) {
        set({ importError: err instanceof Error ? err.message : String(err) });
      }
    },

    exportBankJson: () => {
      const index = get().index;
      if (!index) return null;
      return JSON.stringify(index.data, null, 1);
    },

    exportBackupText: (opts) => {
      const index = get().index;
      const includeBank = opts?.includeBank ?? true;
      const backup = buildBackup(index?.data ?? null, get().progress, includeBank);
      return JSON.stringify(backup, null, 1);
    },

    importBackup: (text, opts) => {
      const backup = parseBackupText(text);
      const mode = opts?.mode ?? 'merge';

      const local = get().progress;
      // 云端/备份里的次数可能已经被旧版「合并 = 相加」放大过，落库前先压回可读范围
      const progress = capInflatedCounts(
        mode === 'replace' ? backup.progress : mergeProgress(local, backup.progress),
      );

      // 先落题库：进度里的题 id 要能对上题，不然恢复出来是「已答 300 题但一道也打不开」
      let bankImported = false;
      let index = get().index;
      let data = index?.data ?? null;
      if (backup.bank) {
        data = validateBank(backup.bank);
        writeJson(BANK_KEY, data);
        bankImported = true;
      }
      // 重点调整跟着进度走：换 / 恢复题库后按新的 overrides 重算重点题
      if (data) {
        index = indexBank(data, progress.keyOverrides);
        set({ index, importError: null });
      }

      // 备份里的会话可能指向题库里没有的题：先清洗，别让「接着刷」卡在一道不存在的题上
      const session = sanitizeSession(progress.session, index);
      const repaired = session === progress.session ? progress : { ...progress, session };

      writeJson(PROGRESS_KEY, repaired);
      set({
        progress: repaired,
        session,
        current: null,
        picked: [],
        fillInputs: [],
        essayInput: '',
        essayVerdict: null,
        submitted: false,
        lastCorrect: null,
        awaitingSelfAssess: false,
      });
      if (index && session) loadCurrent(session, index);

      const stats = summarizeProgress(progress, index?.questions.length ?? 0);
      return {
        mode,
        bankImported,
        questionCount: stats.questionCount,
        records: stats.answered,
        stars: stats.stars,
        finishedSessions: stats.finishedSessions,
        sessionResumed: Boolean(session) && session === backup.progress.session,
      };
    },

    clearBank: () => {
      try {
        localStorage.removeItem(BANK_KEY);
        localStorage.removeItem(PROGRESS_KEY);
      } catch {
        /* ignore */
      }
      set({
        index: null,
        progress: emptyProgress(),
        session: null,
        current: null,
        essayInput: '',
        essayVerdict: null,
        importError: null,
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
      writeJson(PROGRESS_KEY, progress);
      set({ progress, index: withKeyOverrides(index, overrides) });
    },

    resetAll: () => {
      const progress = emptyProgress();
      writeJson(PROGRESS_KEY, progress);
      set({ progress, session: null, current: null });
    },
  };
});
