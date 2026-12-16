import { BankImporter } from '../components/BankImporter';
import { BankLibraryPanel } from '../components/BankLibraryPanel';
import { BackupPanel } from '../components/BackupPanel';

/** 题库管理 + 导入 + 备份。多题库（实验）后，导入默认另存一本，不再覆盖已有题库。 */
export function ImportPage() {
  return (
    <>
      <BankLibraryPanel />
      <BankImporter />
      <BackupPanel />
    </>
  );
}
