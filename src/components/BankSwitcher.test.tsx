import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { BankData } from '../types';
import { useQuiz } from '../store/quiz';
import { BankLibraryPanel } from './BankLibraryPanel';
import { BankSwitcher } from './BankSwitcher';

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

afterEach(cleanup);

describe('多题库 UI', () => {
  it('下拉切换当前题库', async () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const idB = useQuiz.getState().activeBankId!;

    render(
      <MemoryRouter>
        <BankSwitcher />
      </MemoryRouter>,
    );
    const select = screen.getByLabelText('切换当前题库') as HTMLSelectElement;
    expect(select.value).toBe(idB);
    expect(screen.getByRole('option', { name: /题库甲/ })).toBeTruthy();

    await userEvent.selectOptions(select, idA);
    expect(useQuiz.getState().activeBankId).toBe(idA);
  });

  it('题库管理面板列出两本，点「切换」能换库', async () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });

    render(<BankLibraryPanel />);
    expect(screen.getByText('多题库 · 实验')).toBeTruthy();
    expect(screen.getByText('题库甲')).toBeTruthy();
    expect(screen.getByText('题库乙')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '切换' })).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: '切换' }));
    expect(useQuiz.getState().activeBankId).toBe(idA);
  });
});
