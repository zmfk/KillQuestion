import { describe, expect, it } from 'vitest';
import { isMastered, lastAnswerCorrect, needsReview } from './review';
import type { QuestionRecord } from '../types';

const rec = (patch: Partial<QuestionRecord>): QuestionRecord => ({
  right: 0,
  wrong: 0,
  lastAt: 1,
  ...patch,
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
