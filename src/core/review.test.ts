import { describe, expect, it } from 'vitest';
import {
  backfillLastAnswer,
  capInflatedStats,
  isMastered,
  lastAnswerCorrect,
  needsReview,
} from './review';
import type { Progress, QuestionRecord } from '../types';

const rec = (patch: Partial<QuestionRecord>): QuestionRecord => ({
  right: 0,
  wrong: 0,
  lastAt: 1,
  ...patch,
});

const progress = (patch: Partial<Progress>): Progress => ({
  records: {},
  stars: [],
  keyOverrides: {},
  session: null,
  finishedSessions: 0,
  lastStudyAt: null,
  ...patch,
});

const sessionWith = (results: Array<{ questionId: string; correct: boolean; at: number }>) =>
  ({
    mode: 'all' as const,
    label: '练习',
    queue: results.map((r) => r.questionId),
    index: 0,
    results: results.map((r) => ({ ...r, picked: [] })),
    startedAt: 0,
    endsAt: null,
  });

describe('错题本口径', () => {
  it('最近一次做错才算错题，哪怕历史做对过很多次', () => {
    expect(needsReview(rec({ right: 9, wrong: 1, lastCorrect: false }))).toBe(true);
  });

  it('最近一次答对就不算错题，哪怕历史错了很多次', () => {
    expect(needsReview(rec({ right: 1, wrong: 9, lastCorrect: true }))).toBe(false);
    expect(isMastered(rec({ right: 1, wrong: 9, lastCorrect: true }))).toBe(true);
  });

  it('没做过不算错题，也不算掌握', () => {
    expect(needsReview(undefined)).toBe(false);
    expect(isMastered(undefined)).toBe(false);
  });

  it('老数据没有 lastCorrect：退回累计口径，等下次作答再补', () => {
    expect(lastAnswerCorrect(rec({ right: 0, wrong: 1 }))).toBe(false);
    expect(lastAnswerCorrect(rec({ right: 1, wrong: 1 }))).toBe(true);
    expect(lastAnswerCorrect(rec({ right: 2, wrong: 1 }))).toBe(true);
    expect(lastAnswerCorrect(rec({ right: 0, wrong: 0 }))).toBeNull();
    expect(needsReview(rec({ right: 0, wrong: 2 }))).toBe(true);
  });
});

describe('用进行中的一轮补老记录', () => {
  it('这轮答对了，老记录补成已掌握', () => {
    const before = progress({
      records: { Q1: { right: 2, wrong: 1, lastAt: 100 } },
      session: sessionWith([{ questionId: 'Q1', correct: true, at: 100 }]),
    });
    const after = backfillLastAnswer(before);
    expect(after.records.Q1).toMatchObject({ right: 2, wrong: 1, lastAt: 100, lastCorrect: true });
    expect(needsReview(after.records.Q1)).toBe(false);
  });

  it('同一题在这一轮答过多次，以最后一次为准', () => {
    const before = progress({
      records: { Q1: { right: 0, wrong: 1, lastAt: 120 } },
      session: sessionWith([
        { questionId: 'Q1', correct: false, at: 100 },
        { questionId: 'Q1', correct: true, at: 120 },
      ]),
    });
    expect(backfillLastAnswer(before).records.Q1?.lastCorrect).toBe(true);
  });

  it('结果比记录还旧就不覆盖，也不动没涉及的记录', () => {
    const before = progress({
      records: {
        Q1: { right: 1, wrong: 0, lastAt: 200 },
        Q2: { right: 1, wrong: 0, lastAt: 50 },
      },
      session: sessionWith([{ questionId: 'Q1', correct: false, at: 100 }]),
    });
    const after = backfillLastAnswer(before);
    expect(after.records.Q1).toBe(before.records.Q1);
    expect(after).toBe(before);
  });

  it('没有进行中的一轮就原样返回', () => {
    const before = progress({ records: { Q1: { right: 0, wrong: 1, lastAt: 1 } } });
    expect(backfillLastAnswer(before)).toBe(before);
  });
});

describe('修复被旧同步逻辑放大的统计', () => {
  it('「对59 错272」这种被翻倍出来的数字压回个位数，比例还留着', () => {
    const before = progress({
      records: { Q1: { right: 59, wrong: 272, lastAt: 1, lastCorrect: false } },
    });
    const after = capInflatedStats(before);
    const record = after.records.Q1;
    expect(record.right + record.wrong).toBeLessThanOrEqual(20);
    expect(record.wrong).toBeGreaterThan(record.right);
    // 错题状态只看 lastCorrect，压数字不能把它弄丢
    expect(record.lastCorrect).toBe(false);
  });

  it('完成轮次被翻倍到 1630，也要压回可读范围', () => {
    const before = progress({ finishedSessions: 1630 });
    const after = capInflatedStats(before);
    expect(after.finishedSessions).toBeLessThanOrEqual(20);
    expect(after.finishedSessions).toBeGreaterThan(0);
  });

  it('正常次数/轮次原样不动，返回同一个对象', () => {
    const before = progress({
      records: {
        Q1: { right: 3, wrong: 1, lastAt: 1, lastCorrect: true },
        Q2: { right: 20, wrong: 0, lastAt: 1, lastCorrect: true },
        Q3: { right: 30, wrong: 5, lastAt: 1, lastCorrect: true },
      },
      finishedSessions: 30,
    });
    expect(capInflatedStats(before)).toBe(before);
  });

  it('只压超标的记录，其它记录保持原样', () => {
    const before = progress({
      records: {
        Q1: { right: 59, wrong: 272, lastAt: 1, lastCorrect: false },
        Q2: { right: 1, wrong: 0, lastAt: 2, lastCorrect: true },
      },
    });
    const after = capInflatedStats(before);
    expect(after.records.Q1.right + after.records.Q1.wrong).toBeLessThanOrEqual(20);
    expect(after.records.Q2).toEqual({ right: 1, wrong: 0, lastAt: 2, lastCorrect: true });
  });
});
