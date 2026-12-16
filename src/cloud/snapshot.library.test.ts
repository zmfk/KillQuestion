import { beforeEach, describe, expect, it } from 'vitest';
import type { BankData } from '../types';
import { useQuiz } from '../store/quiz';
import { createLocalSnapshot, snapshotSummary } from './snapshot';

function bank(title: string): BankData {
  return {
    version: 1,
    meta: { title, total: 1, counters: { fill: 1 }, keyTotal: 0 },
    topics: [],
    questions: [
      {
        id: 'Q1',
        type: 'fill',
        no: 1,
        section: 'fill',
        sectionLabel: '填空题',
        stem: `${title} 的示例题（ ）`,
        answer: ['示例答案'],
        answerText: '示例答案',
        topicIds: [],
      },
    ],
  };
}

beforeEach(() => {
  localStorage.clear();
  useQuiz.getState().clearBank();
  useQuiz.setState({ booted: false });
});

describe('云快照的多题库格式', () => {
  it('createLocalSnapshot 带上全部题库，snapshotSummary 能读回', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const activeId = useQuiz.getState().activeBankId;

    const snapshot = createLocalSnapshot(123);
    const summary = snapshotSummary(snapshot);

    expect(summary.version).toBe(2);
    expect(summary.banks.map((b) => b.title)).toEqual(['题库甲', '题库乙']);
    expect(summary.activeBankId).toBe(activeId);
  });
});
