import { describe, expect, it } from 'vitest';
import {
  BACKUP_APP,
  backupFileName,
  buildBackup,
  buildLibraryBackup,
  mergeProgress,
  normalizeProgress,
  parseBackupText,
  summarizeProgress,
} from './backup';
import type { BankBackupEntry, BankData, Progress } from '../types';

const BANK: BankData = {
  version: 1,
  meta: { title: '测试题库', total: 2, counters: { single: 2 }, keyTotal: 1 },
  topics: [{ id: 'k01', section: '一、示例', title: '示例考点', count: 1 }],
  questions: [
    {
      id: 'Q1',
      type: 'single',
      no: 1,
      section: 'choice',
      sectionLabel: '选择题',
      stem: '示例单选（）',
      options: [
        { key: 'A', text: '甲' },
        { key: 'B', text: '乙' },
      ],
      answer: ['A'],
      topicIds: ['k01'],
    },
    {
      id: 'Q2',
      type: 'single',
      no: 2,
      section: 'choice',
      sectionLabel: '选择题',
      stem: '示例单选二（）',
      options: [
        { key: 'A', text: '丙' },
        { key: 'B', text: '丁' },
      ],
      answer: ['B'],
      topicIds: [],
    },
  ],
};

function progress(partial: Partial<Progress> = {}): Progress {
  return {
    records: {
      Q1: { right: 3, wrong: 1, lastAt: 1000 },
      Q2: { right: 0, wrong: 2, lastAt: 2000 },
    },
    stars: ['Q1'],
    keyOverrides: {},
    session: {
      mode: 'all',
      label: '全量刷题',
      queue: ['Q1', 'Q2'],
      index: 1,
      results: [],
      startedAt: 1500,
      endsAt: null,
    },
    finishedSessions: 2,
    lastStudyAt: 2000,
    ...partial,
  };
}

describe('summarizeProgress', () => {
  it('数出答过多少题、对错次数、收藏与完成轮次', () => {
    expect(summarizeProgress(progress(), 2)).toEqual({
      questionCount: 2,
      answered: 2,
      right: 3,
      wrong: 3,
      stars: 1,
      finishedSessions: 2,
    });
  });

  it('空进度不炸', () => {
    const empty: Progress = {
      records: {},
      stars: [],
      keyOverrides: {},
      session: null,
      finishedSessions: 0,
      lastStudyAt: null,
    };
    expect(summarizeProgress(empty)).toMatchObject({ answered: 0, right: 0, wrong: 0, stars: 0 });
  });
});

describe('buildBackup', () => {
  it('带题库时打包题库并给出题数', () => {
    const backup = buildBackup(BANK, progress(), true, new Date('2026-11-02T08:30:00'));
    expect(backup.app).toBe(BACKUP_APP);
    expect(backup.bank?.questions).toHaveLength(2);
    expect(backup.stats.questionCount).toBe(2);
    expect(new Date(backup.exportedAt).getTime()).toBe(new Date('2026-11-02T08:30:00').getTime());
    expect(backup.progress.records.Q1).toEqual({ right: 3, wrong: 1, lastAt: 1000 });
  });

  it('不带题库时 bank 为 null，答题记录照旧', () => {
    const backup = buildBackup(BANK, progress(), false);
    expect(backup.bank).toBeNull();
    expect(backup.stats.answered).toBe(2);
  });

  it('本机没有题库也能导出', () => {
    const backup = buildBackup(null, progress(), true);
    expect(backup.bank).toBeNull();
  });
});

describe('多题库备份 v2', () => {
  const BANK_B: BankData = {
    ...BANK,
    meta: { ...BANK.meta, title: '第二题库' },
  };
  const entries: BankBackupEntry[] = [
    { id: 'a', title: '测试题库', data: BANK, progress: progress(), createdAt: 1 },
    {
      id: 'b',
      title: '第二题库',
      data: BANK_B,
      progress: progress({ records: {}, stars: [], session: null, finishedSessions: 0, lastStudyAt: null }),
      createdAt: 2,
    },
  ];

  it('打包后再解析：两本库和当前库都在，旧字段镜像当前库', () => {
    const text = JSON.stringify(
      buildLibraryBackup(entries, 'b', true, new Date('2026-11-02T08:30:00')),
    );
    const parsed = parseBackupText(text);
    expect(parsed.version).toBe(2);
    expect(parsed.legacy).toBe(false);
    expect(parsed.banks.map((b) => b.id)).toEqual(['a', 'b']);
    expect(parsed.banks[1].data?.meta.title).toBe('第二题库');
    expect(parsed.activeBankId).toBe('b');
    expect(parsed.bank?.meta.title).toBe('第二题库');
    expect(parsed.progress.records).toEqual({});
  });

  it('不连题库打包时只保留 id / 标题 / 进度', () => {
    const text = JSON.stringify(buildLibraryBackup(entries, 'a', false));
    const parsed = parseBackupText(text);
    expect(parsed.banks.map((b) => b.id)).toEqual(['a', 'b']);
    expect(parsed.banks.every((b) => b.data === null)).toBe(true);
    expect(parsed.banks[0].progress.records.Q1).toBeDefined();
    expect(parsed.bank).toBeNull();
  });

  it('旧的单题库备份解析成 legacy，并给出一个 default 库条目', () => {
    const parsed = parseBackupText(JSON.stringify(buildBackup(BANK, progress(), true)));
    expect(parsed.legacy).toBe(true);
    expect(parsed.banks).toHaveLength(1);
    expect(parsed.banks[0]).toMatchObject({ id: 'default', title: '测试题库' });
    expect(parsed.banks[0].data?.questions).toHaveLength(2);
  });
});

describe('backupFileName', () => {
  it('带日期与时分', () => {
    expect(backupFileName(new Date('2026-11-02T08:07:00'))).toBe('KillQuestion-备份-20261102-0807.json');
  });
});

describe('parseBackupText', () => {
  it('能读回自己导出的备份', () => {
    const text = JSON.stringify(buildBackup(BANK, progress(), true, new Date('2026-11-02T08:30:00')));
    const parsed = parseBackupText(text);
    expect(parsed.progress.records.Q1).toEqual({ right: 3, wrong: 1, lastAt: 1000 });
    expect(parsed.bank?.questions).toHaveLength(2);
    expect(parsed.stats.answered).toBe(2);
  });

  it('裸 progress（没有 app 头）也认', () => {
    const parsed = parseBackupText(JSON.stringify(progress()));
    expect(parsed.progress.records.Q2).toEqual({ right: 0, wrong: 2, lastAt: 2000 });
    expect(parsed.bank).toBeNull();
  });

  it('不是 JSON 时报错', () => {
    expect(() => parseBackupText('随便一段文字')).toThrow(/不是 JSON/);
  });

  it('别的应用导出的文件报错', () => {
    expect(() => parseBackupText(JSON.stringify({ app: 'some-other-app', progress: {} }))).toThrow(
      /不是 KillQuestion 的备份/,
    );
  });

  it('没有答题记录时报错', () => {
    expect(() => parseBackupText(JSON.stringify({ app: 'killquestion', stats: {} }))).toThrow(
      /没有找到答题记录/,
    );
  });
});

describe('normalizeProgress', () => {
  it('丢掉坏记录，保留好记录', () => {
    const normalized = normalizeProgress({
      records: {
        Q1: { right: 2, wrong: 1, lastAt: 10, lastCorrect: false },
        Q2: { right: 'x', wrong: 1 },
        Q3: null,
      },
      stars: ['Q1', 'Q1', 42],
      finishedSessions: '3',
      lastStudyAt: 99,
    });
    expect(Object.keys(normalized.records)).toEqual(['Q1']);
    // 最近一次对错要跟着备份一起搬，否则错题本在新设备上会整本乱掉
    expect(normalized.records.Q1).toEqual({ right: 2, wrong: 1, lastAt: 10, lastCorrect: false });
    expect(normalized.stars).toEqual(['Q1']);
    expect(normalized.finishedSessions).toBe(3);
    expect(normalized.lastStudyAt).toBe(99);
  });

  it('lastCorrect 不是布尔就当没有，读取时按老口径兜底', () => {
    const normalized = normalizeProgress({
      records: { Q1: { right: 1, wrong: 0, lastAt: 1, lastCorrect: 'yes' } },
    });
    expect(normalized.records.Q1).toEqual({ right: 1, wrong: 0, lastAt: 1 });
  });

  it('认不出模式的进行中练习直接丢掉', () => {
    const normalized = normalizeProgress({
      records: {},
      session: { mode: '不认识', queue: ['Q1'], index: 0 },
    });
    expect(normalized.session).toBeNull();
  });

  it('接受合法 session', () => {
    const normalized = normalizeProgress({
      records: {},
      session: { mode: 'todoKey', label: '未完成 · 重点', queue: ['Q1'], index: 0, startedAt: 5 },
    });
    expect(normalized.session).toMatchObject({ mode: 'todoKey', index: 0, endsAt: null });
  });

  it('考试卷的题型配比跟着 session 一起恢复', () => {
    const normalized = normalizeProgress({
      records: {},
      session: {
        mode: 'exam',
        queue: ['Q1'],
        index: 0,
        startedAt: 5,
        plan: { fill: '3', single: 2.7, multi: -1, judge: 0, short: 1 },
      },
    });
    expect(normalized.session?.plan).toEqual({
      fill: 3,
      single: 2,
      multi: 0,
      judge: 0,
      short: 1,
      essay: 0,
    });
  });

  it('配比字段乱写就当没有，恢复时退回默认', () => {
    const normalized = normalizeProgress({
      records: {},
      session: { mode: 'exam', queue: ['Q1'], index: 0, startedAt: 5, plan: '不是对象' },
    });
    expect(normalized.session).not.toBeNull();
    expect(normalized.session?.plan).toBeUndefined();
  });

  it('完全不是对象时给空进度', () => {
    expect(normalizeProgress(null)).toMatchObject({ records: {}, stars: [], finishedSessions: 0 });
  });

  it('手动重点调整只留合法的布尔记录，坏值逐条丢掉', () => {
    const normalized = normalizeProgress({
      records: {},
      stars: [],
      keyOverrides: { Q1: false, Q2: true, 坏值: '是的', 空值: null, '': true },
    });
    expect(normalized.keyOverrides).toEqual({ Q1: false, Q2: true });
  });

  it('没有 keyOverrides 字段时给空对象（兼容旧备份）', () => {
    expect(normalizeProgress({ records: {}, stars: [] }).keyOverrides).toEqual({});
  });
});

describe('mergeProgress', () => {
  it('同一题次数取较大值、lastAt 取较晚（对比而不是相加）', () => {
    const local = progress({
      records: { Q1: { right: 1, wrong: 0, lastAt: 5000 } },
      stars: ['Q2'],
      finishedSessions: 1,
      lastStudyAt: 5000,
    });
    const incoming = progress({
      records: { Q1: { right: 2, wrong: 1, lastAt: 9000 }, Q2: { right: 1, wrong: 0, lastAt: 9000 } },
      stars: ['Q1'],
      finishedSessions: 2,
      lastStudyAt: 9000,
    });
    const merged = mergeProgress(local, incoming);
    expect(merged.records.Q1).toEqual({ right: 2, wrong: 1, lastAt: 9000 });
    expect(merged.records.Q2).toEqual({ right: 1, wrong: 0, lastAt: 9000 });
    expect(merged.stars.sort()).toEqual(['Q1', 'Q2']);
    expect(merged.finishedSessions).toBe(2);
    expect(merged.lastStudyAt).toBe(9000);
  });

  it('同一份进度合并多少次都不会翻倍（登录自动同步会反复 merge）', () => {
    const local = progress({
      records: { Q1: { right: 3, wrong: 1, lastAt: 5000, lastCorrect: false } },
      finishedSessions: 4,
    });
    const once = mergeProgress(local, local);
    const many = Array.from({ length: 8 }).reduce<typeof local>((acc) => mergeProgress(acc, local), local);
    expect(once.records.Q1).toMatchObject({ right: 3, wrong: 1 });
    expect(many.records.Q1).toMatchObject({ right: 3, wrong: 1 });
    expect(once.finishedSessions).toBe(4);
    expect(many.finishedSessions).toBe(4);
  });

  it('合并时最近一次对错跟着更晚的那次作答走', () => {
    // 本机 09:00 做错，备份 10:00 做对 → 合并后应该已经掌握
    const local = progress({
      records: { Q1: { right: 0, wrong: 1, lastAt: 9, lastCorrect: false } },
    });
    const incoming = progress({
      records: { Q1: { right: 1, wrong: 0, lastAt: 10, lastCorrect: true } },
    });
    expect(mergeProgress(local, incoming).records.Q1).toMatchObject({
      right: 1,
      wrong: 1,
      lastAt: 10,
      lastCorrect: true,
    });

    // 反过来：本机 11:00 才做错（比备份新）→ 合并后回到错题本
    const newerWrong = progress({
      records: { Q1: { right: 0, wrong: 1, lastAt: 11, lastCorrect: false } },
    });
    expect(mergeProgress(incoming, newerWrong).records.Q1).toMatchObject({
      lastAt: 11,
      lastCorrect: false,
    });
  });

  it('进行中的练习以本机为准，本机没有才用备份里的', () => {
    const local = progress({ session: { ...progress().session!, label: '本机的' } });
    const incoming = progress({ session: { ...progress().session!, label: '备份里的' } });
    expect(mergeProgress(local, incoming).session?.label).toBe('本机的');

    const noLocal = progress({ session: null });
    expect(mergeProgress(noLocal, incoming).session?.label).toBe('备份里的');
  });

  it('手动重点调整合并时以本机为准，备份里的新记录补进来', () => {
    const local = progress({ keyOverrides: { Q1: true, Q2: false } });
    const incoming = progress({ keyOverrides: { Q1: false, Q3: true } });
    const merged = mergeProgress(local, incoming);
    expect(merged.keyOverrides).toEqual({ Q1: true, Q2: false, Q3: true });
  });

  it('不修改入参', () => {
    const local = progress();
    const incoming = progress();
    const snapshot = JSON.stringify(local);
    mergeProgress(local, incoming);
    expect(JSON.stringify(local)).toBe(snapshot);
  });
});
