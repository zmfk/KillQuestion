import { useState } from 'react';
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
  /** 正在行内改名的题库；不用 window.prompt：App 的 WebView 不带默认值、按钮还是英文 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 正在行内确认删除的题库；不用 window.confirm：同样是英文按钮 */
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const startRename = (id: string, title: string) => {
    setDeletingId(null);
    setEditingId(id);
    setDraft(title);
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraft('');
  };

  const saveRename = (id: string) => {
    const title = draft.trim();
    if (!title) return;
    renameBank(id, title);
    cancelRename();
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
            const editing = editingId === bank.id;
            const deleting = deletingId === bank.id;
            return (
              <li key={bank.id} className={`${styles.row} ${active ? styles.activeRow : ''}`}>
                {editing ? (
                  <>
                    <div className={styles.info}>
                      <input
                        className={`input ${styles.renameInput}`}
                        value={draft}
                        maxLength={60}
                        autoFocus
                        aria-label="题库名称"
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            saveRename(bank.id);
                          } else if (e.key === 'Escape') {
                            cancelRename();
                          }
                        }}
                      />
                      <span>
                        {bank.questionCount} 题 · {bank.topicCount} 个考点
                        {active ? ' · 当前题库' : ''}
                      </span>
                    </div>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className="btn"
                        disabled={!draft.trim()}
                        onClick={() => saveRename(bank.id)}
                      >
                        保存
                      </button>
                      <button type="button" className="btn" onClick={cancelRename}>
                        取消
                      </button>
                    </div>
                  </>
                ) : deleting ? (
                  <>
                    <div className={styles.info}>
                      <strong>{bank.title}</strong>
                      <span className={styles.confirmText}>
                        {active
                          ? '它是当前题库，删除后会自动切到下一本。'
                          : '该题库的题目与答题记录会一起删除。'}
                        这个操作不能恢复。
                      </span>
                    </div>
                    <div className={styles.actions}>
                      <button type="button" className="btn" onClick={() => setDeletingId(null)}>
                        取消
                      </button>
                      <button
                        type="button"
                        className={`btn ${styles.dangerBtn}`}
                        onClick={() => {
                          deleteBank(bank.id);
                          setDeletingId(null);
                        }}
                      >
                        确认删除
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.info}>
                      <strong>{bank.title}</strong>
                      <span>
                        {bank.questionCount} 题 · {bank.topicCount} 个考点
                        {active ? ' · 当前题库' : ''}
                      </span>
                    </div>
                    <div className={styles.actions}>
                      {!active && (
                        <button
                          type="button"
                          className="btn"
                          onClick={() => {
                            setEditingId(null);
                            setDeletingId(null);
                            switchBank(bank.id);
                          }}
                        >
                          切换
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn"
                        onClick={() => startRename(bank.id, bank.title)}
                      >
                        改名
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setEditingId(null);
                          setDeletingId(bank.id);
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
