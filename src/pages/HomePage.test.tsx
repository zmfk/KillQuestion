import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useQuiz } from '../store/quiz';
import { HomePage } from './HomePage';
import type { BankData } from '../types';

/**
 * 首页「错题重刷」卡片的数字必须跟做题结果同步：
 * 之前按累计对错算，先做对过再答错的题永远进不了错题本，卡片一直显示 0。
 */
const BANK: BankData = {
  version: 1,
  meta: { title: '错题卡测试', total: 1, counters: { single: 1 }, keyTotal: 1 },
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
      answerText: 'A',
      topicIds: ['k01'],
    },
  ],
};

const renderHome = () =>
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  );

/** 把场上这道单选题按「答对 / 答错」提交（选项是打乱过的，字母看 current 上的答案） */
function answer(correct: boolean) {
  const state = useQuiz.getState();
  const q = state.current!;
  const right = q.answer ?? [];
  const keys = correct
    ? right
    : (q.options ?? []).map((o) => o.key).filter((k) => !right.includes(k)).slice(0, 1);
  for (const key of keys) state.togglePick(key);
  useQuiz.getState().submit();
  expect(useQuiz.getState().lastCorrect).not.toBeNull();
  return useQuiz.getState().lastCorrect;
}

beforeEach(() => {
  localStorage.clear();
  useQuiz.getState().clearBank();
  useQuiz.getState().importBankData(JSON.parse(JSON.stringify(BANK)) as BankData);
});

afterEach(cleanup);

describe('首页错题卡片', () => {
  it('先做对过、现在做错，也要算进错题本', () => {
    // 先答对两次
    for (let i = 0; i < 2; i += 1) {
      useQuiz.getState().start('all');
      expect(answer(true)).toBe(true);
    }
    // 再答错一次
    useQuiz.getState().start('all');
    expect(answer(false)).toBe(false);

    renderHome();
    expect(screen.getByText(/1 道题还没吃透/)).toBeTruthy();
    expect(screen.getByText(/只看重点题里的 1 道错题/)).toBeTruthy();
  });

  it('错题答对一次，卡片立刻回到 0', async () => {
    useQuiz.getState().start('all');
    expect(answer(false)).toBe(false);

    renderHome();
    expect(screen.getByText(/1 道题还没吃透/)).toBeTruthy();

    // 从错题重刷里答对
    useQuiz.getState().start('wrong');
    expect(answer(true)).toBe(true);

    expect(await screen.findByText(/还没有错题，先刷几道/)).toBeTruthy();
  });
});
