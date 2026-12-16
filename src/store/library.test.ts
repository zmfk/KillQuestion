import { beforeEach, describe, expect, it } from 'vitest';
import { buildLibraryBackup, parseBackupText } from '../core/backup';
import type { BankData, Progress } from '../types';
import { useQuiz } from './quiz';

function bank(title: string): BankData {
  return {
    version: 1,
    meta: { title, total: 1, counters: { single: 1 }, keyTotal: 0 },
    topics: [],
    questions: [
      {
        id: 'Q1',
        type: 'single',
        no: 1,
        section: 'choice',
        sectionLabel: '选择题',
        stem: `${title} 的示例题（）`,
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
        ],
        answer: ['A'],
        answerText: 'A',
        topicIds: [],
      },
    ],
  };
}

function answerOne() {
  const state = useQuiz.getState();
  const q = state.current!;
  for (const key of q.answer ?? []) state.togglePick(key);
  useQuiz.getState().submit();
}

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

function emptyInMemory() {
  useQuiz.setState({
    index: null,
    importError: null,
    banks: [],
    activeBankId: null,
    progress: {
      records: {},
      stars: [],
      keyOverrides: {},
      session: null,
      finishedSessions: 0,
      lastStudyAt: null,
    },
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
  });
}

beforeEach(() => {
  localStorage.clear();
  useQuiz.getState().clearBank();
  useQuiz.setState({ booted: false });
});

describe('多题库（实验）', () => {
  it('导入第二本不会覆盖第一本；切换后进度各自保留', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    const recordsA = structuredClone(useQuiz.getState().progress.records);

    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const idB = useQuiz.getState().activeBankId!;
    expect(idB).not.toBe(idA);
    expect(useQuiz.getState().banks.map((b) => b.title)).toEqual(['题库甲', '题库乙']);
    expect(useQuiz.getState().activeBankId).toBe(idB);
    expect(useQuiz.getState().index?.data.meta.title).toBe('题库乙');
    expect(Object.keys(useQuiz.getState().progress.records)).toHaveLength(0);

    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    const recordsB = structuredClone(useQuiz.getState().progress.records);

    expect(useQuiz.getState().switchBank(idA)).toBe(true);
    expect(useQuiz.getState().progress.records).toEqual(recordsA);

    expect(useQuiz.getState().switchBank(idB)).toBe(true);
    expect(useQuiz.getState().progress.records).toEqual(recordsB);
  });

  it('重启后题库目录、当前库和各库进度都还在', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const idB = useQuiz.getState().activeBankId!;

    emptyInMemory();
    useQuiz.getState().boot();

    expect(useQuiz.getState().banks.map((b) => b.title)).toEqual(['题库甲', '题库乙']);
    expect(useQuiz.getState().activeBankId).toBe(idB);
    expect(useQuiz.getState().index?.data.meta.title).toBe('题库乙');
    expect(useQuiz.getState().switchBank(idA)).toBe(true);
    expect(useQuiz.getState().progress.records.Q1).toBeDefined();
  });

  it('改名改的是目录和题库标题，不影响进度', () => {
    useQuiz.getState().importBankData(bank('旧名字'));
    const id = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    const records = structuredClone(useQuiz.getState().progress.records);

    useQuiz.getState().renameBank(id, '新名字');

    expect(useQuiz.getState().banks[0].title).toBe('新名字');
    expect(useQuiz.getState().index?.data.meta.title).toBe('新名字');
    expect(useQuiz.getState().progress.records).toEqual(records);
  });

  it('删除非当前库不切库；删除当前库自动切到下一本；删光后回到空态', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const idB = useQuiz.getState().activeBankId!;

    useQuiz.getState().deleteBank(idA);
    expect(useQuiz.getState().banks.map((b) => b.id)).toEqual([idB]);
    expect(useQuiz.getState().activeBankId).toBe(idB);

    useQuiz.getState().deleteBank(idB);
    expect(useQuiz.getState().banks).toEqual([]);
    expect(useQuiz.getState().activeBankId).toBeNull();
    expect(useQuiz.getState().index).toBeNull();
  });

  it('旧版单题库数据在第一次启动时迁成 default 库，不重复迁移', () => {
    localStorage.clear();
    const legacy = bank('旧题库');
    localStorage.setItem('killquestion.bank.v1', JSON.stringify(legacy));
    localStorage.setItem(
      'killquestion.progress.v1',
      JSON.stringify({
        records: { Q1: { right: 1, wrong: 0, lastAt: 5, lastCorrect: true } },
        stars: ['Q1'],
        keyOverrides: {},
        session: null,
        finishedSessions: 1,
        lastStudyAt: 5,
      }),
    );
    emptyInMemory();

    useQuiz.getState().boot();
    const first = useQuiz.getState();
    expect(first.banks).toHaveLength(1);
    expect(first.banks[0]).toMatchObject({ id: 'default', title: '旧题库', questionCount: 1 });
    expect(first.activeBankId).toBe('default');
    expect(first.index?.data.meta.title).toBe('旧题库');
    expect(first.progress.records.Q1).toMatchObject({ right: 1, wrong: 0 });
    expect(localStorage.getItem('killquestion.library.v1')).not.toBeNull();

    emptyInMemory();
    useQuiz.getState().boot();
    expect(useQuiz.getState().banks).toHaveLength(1);
    expect(useQuiz.getState().banks[0].id).toBe('default');
  });

  it('合并模式：同 id 的进度合并，云端多出来的题库接进本机，当前库不动', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();

    const remoteA: Progress = {
      ...emptyProgress(),
      records: { Q1: { right: 5, wrong: 2, lastAt: 1, lastCorrect: false } },
      stars: ['Q1'],
      finishedSessions: 3,
      lastStudyAt: 1,
    };
    const text = JSON.stringify(
      buildLibraryBackup(
        [
          { id: idA, title: '题库甲', data: bank('题库甲'), progress: remoteA, createdAt: 1 },
          {
            id: 'remote-b',
            title: '题库乙',
            data: bank('题库乙'),
            progress: emptyProgress(),
            createdAt: 2,
          },
        ],
        'remote-b',
        true,
      ),
    );

    const summary = useQuiz.getState().importBackup(text, { mode: 'merge' });
    expect(summary.bankImported).toBe(true);
    expect(useQuiz.getState().banks.map((b) => b.title)).toEqual(['题库甲', '题库乙']);
    expect(useQuiz.getState().activeBankId).toBe(idA);
    expect(useQuiz.getState().progress.records.Q1).toMatchObject({ right: 5, wrong: 2 });
    expect(useQuiz.getState().switchBank('remote-b')).toBe(true);
    expect(useQuiz.getState().progress.records).toEqual({});
  });

  it('导出的备份覆盖恢复后，两本库与各自进度都在', () => {
    useQuiz.getState().importBankData(bank('题库甲'));
    const idA = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    const recordsA = structuredClone(useQuiz.getState().progress.records);

    useQuiz.getState().importBankData(bank('题库乙'), { asNew: true });
    const idB = useQuiz.getState().activeBankId!;
    useQuiz.getState().start('all', { ordered: true });
    answerOne();
    const recordsB = structuredClone(useQuiz.getState().progress.records);

    const text = useQuiz.getState().exportBackupText({ includeBank: true });
    const parsed = parseBackupText(text);
    expect(parsed.banks).toHaveLength(2);

    useQuiz.getState().clearBank();
    const summary = useQuiz.getState().importBackup(text, { mode: 'replace' });
    expect(summary.bankImported).toBe(true);
    expect(useQuiz.getState().banks.map((b) => b.title)).toEqual(['题库甲', '题库乙']);
    expect(useQuiz.getState().activeBankId).toBe(idB);

    expect(useQuiz.getState().switchBank(idA)).toBe(true);
    expect(useQuiz.getState().progress.records).toEqual(recordsA);
    expect(useQuiz.getState().switchBank(idB)).toBe(true);
    expect(useQuiz.getState().progress.records).toEqual(recordsB);
  });
});
