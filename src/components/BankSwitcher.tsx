import { Link } from 'react-router-dom';
import { useQuiz } from '../store/quiz';
import styles from './BankSwitcher.module.css';

/** 当前题库切换器：多题库（实验）入口，放在首页与题库页顶部 */
export function BankSwitcher() {
  const banks = useQuiz((s) => s.banks);
  const activeBankId = useQuiz((s) => s.activeBankId);
  const switchBank = useQuiz((s) => s.switchBank);
  const importError = useQuiz((s) => s.importError);

  if (banks.length === 0) return null;

  return (
    <div className={styles.wrap}>
      <label className={styles.label}>
        <span>切换题库</span>
        <select
          className={`input ${styles.select}`}
          value={activeBankId ?? ''}
          aria-label="切换当前题库"
          onChange={(e) => {
            void switchBank(e.target.value);
          }}
        >
          {banks.map((bank) => (
            <option key={bank.id} value={bank.id}>
              {bank.title}（{bank.questionCount} 题）
            </option>
          ))}
        </select>
      </label>
      <Link to="/import" className={styles.manage}>
        管理题库 / 导入新的
      </Link>
      {importError && <span className={styles.error}>{importError}</span>}
    </div>
  );
}
