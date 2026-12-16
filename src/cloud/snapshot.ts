import { gzipSync, gunzipSync, strFromU8, strToU8 } from 'fflate';
import { parseBackupText } from '../core/backup';
import type { BackupImportSummary, ParsedBackup } from '../core/backup';
import { useQuiz } from '../store/quiz';
import { CloudError } from './types';
import type { CloudSnapshot } from './types';

const PREFIX = 'kq1:';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeSnapshotPayload(json: string): string {
  return PREFIX + bytesToBase64(gzipSync(strToU8(json)));
}

export function decodeSnapshotPayload(payload: string): string {
  if (!payload.startsWith(PREFIX)) {
    throw new CloudError('云备份格式不正确（缺少 kq1 前缀）');
  }
  try {
    return strFromU8(gunzipSync(base64ToBytes(payload.slice(PREFIX.length))));
  } catch {
    throw new CloudError('云备份解压失败，数据可能已损坏');
  }
}

export function deviceLabel(): string {
  if (typeof navigator === 'undefined') return '未知设备';
  return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ? '手机' : '电脑';
}

/** 从当前本地状态打一份云快照。多题库（实验）后快照里带全部题库及各自进度 */
export function createLocalSnapshot(now = Date.now()): CloudSnapshot {
  const text = useQuiz.getState().exportBackupText({ includeBank: true });
  return {
    payload: encodeSnapshotPayload(text),
    updatedAt: now,
    device: deviceLabel(),
  };
}

export function decodeCloudSnapshot(snapshot: CloudSnapshot): string {
  return decodeSnapshotPayload(snapshot.payload);
}

export function applyCloudSnapshot(
  snapshot: CloudSnapshot,
  mode: 'replace' | 'merge' = 'replace',
): BackupImportSummary {
  // 复用现有备份导入逻辑：replace 覆盖、merge 累加，题库/进度/会话一起处理
  return useQuiz.getState().importBackup(decodeCloudSnapshot(snapshot), { mode });
}

export function snapshotSummary(snapshot: CloudSnapshot): ParsedBackup {
  const text = decodeCloudSnapshot(snapshot);
  return parseBackupText(text);
}
