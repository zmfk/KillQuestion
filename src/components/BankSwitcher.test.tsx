import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('改名在面板里行内编辑：输入框带原名，保存后更新且不弹 window.prompt', async () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const promptSpy = vi.spyOn(window, 'prompt');
    render(<BankLibraryPanel />);

    await userEvent.click(screen.getByRole('button', { name: '改名' }));
    const input = screen.getByLabelText('题库名称') as HTMLInputElement;
    expect(input.value).toBe('题库甲');
    expect(promptSpy).not.toHaveBeenCalled();

    await userEvent.clear(input);
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(input, '新题库名');
    await userEvent.click(screen.getByRole('button', { name: '保存' }));

    expect(useQuiz.getState().banks[0].title).toBe('新题库名');
    expect(screen.queryByLabelText('题库名称')).toBeNull();
    promptSpy.mockRestore();
  });

  it('改名时 Enter 保存、Escape 取消', async () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    render(<BankLibraryPanel />);

    await userEvent.click(screen.getByRole('button', { name: '改名' }));
    let input = screen.getByLabelText('题库名称');
    await userEvent.clear(input);
    await userEvent.type(input, '改了一半{Escape}');
    expect(useQuiz.getState().banks[0].title).toBe('题库甲');
    expect(screen.queryByLabelText('题库名称')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '改名' }));
    input = screen.getByLabelText('题库名称');
    await userEvent.clear(input);
    await userEvent.type(input, '回车改名{Enter}');
    expect(useQuiz.getState().banks[0].title).toBe('回车改名');
  });

  it('删除在面板里行内确认：取消不删，确认后删掉且不弹 window.confirm', async () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<BankLibraryPanel />);

    await userEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '确认删除' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(useQuiz.getState().banks).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: '删除' }));
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(useQuiz.getState().banks).toHaveLength(0);
    expect(screen.getByText(/还没有题库/)).toBeTruthy();
    confirmSpy.mockRestore();
  });
});
