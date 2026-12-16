import { useQuiz } from '../store/quiz';
import styles from './BankLibraryPanel.module.css';

/** 题库管理面板：列表、切换、改名、删除。导入新题库仍走下面的 BankImporter */
export function BankLibraryPanel() {
  const banks = useQuiz((s) => s.banks);
  const activeBankId = useQuiz((s) => s.activeBankId);
  const switchBank = useQuiz((s) => s.switchBank);
  const renameBank = useQuiz((s) => s.renameBank);
  const deleteBank = useQuiz((s) => s.deleteBank);
  const error = useQuiz((s) => s.importError);

  const rename = (id: string, current: string) => {
    const next = window.prompt('题库名称（最多 60 字）', current);
    if (next === null) return;
    if (next.trim()) renameBank(id, next);
  };

  const remove = (id: string, title: string, active: boolean) => {
    const hint = active
      ? '它是当前题库，删除后会自动切到下一本。'
      : '该题库的题目与答题记录会一起删除。';
    if (window.confirm(`删除题库「${title}」？${hint}这个操作不能恢复。`)) deleteBank(id);
  };

  return (
    <section className={styles.wrap}>
      <div className={styles.head}>
        <h2 className={styles.title}>
          我的题库 <span className={styles.badge}>多题库 · 实验</span>
        </h2>
        <p className={styles.lead}>
          每本题库有独立的答题记录、错题和收藏。这里切换/改名/删除只影响本机；登录后云快照会把所有题库一起同步。
        </p>
      </div>

      {error && <p className={styles.error}>{error}</p>}

      {banks.length === 0 ? (
        <p className={styles.empty}>还没有题库。在下面拖入 PDF / Word / JSON 导入第一本。</p>
      ) : (
        <ul className={styles.list}>
          {banks.map((bank) => {
            const active = bank.id === activeBankId;
            return (
              <li key={bank.id} className={`${styles.row} ${active ? styles.activeRow : ''}`}>
                <div className={styles.info}>
                  <strong>{bank.title}</strong>
                  <span>
                    {bank.questionCount} 题 · {bank.topicCount} 个考点
                    {active ? ' · 当前题库' : ''}
                  </span>
                </div>
                <div className={styles.actions}>
                  {!active && (
                    <button type="button" className="btn" onClick={() => switchBank(bank.id)}>
                      切换
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => rename(bank.id, bank.title)}>
                    改名
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => remove(bank.id, bank.title, active)}
                  >
                    删除
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
