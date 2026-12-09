import { describe, expect, it } from 'vitest';
import { decodeSnapshotPayload, encodeSnapshotPayload } from './snapshot';

describe('cloud snapshot payload', () => {
  it('round-trips Chinese JSON through gzip + base64', () => {
    const text = JSON.stringify({
      app: 'killquestion',
      kind: 'backup',
      bank: { title: '软件工程', questions: Array.from({ length: 50 }, (_, i) => ({ id: i })) },
    });
    const payload = encodeSnapshotPayload(text);
    expect(payload.startsWith('kq1:')).toBe(true);
    expect(decodeSnapshotPayload(payload)).toBe(text);
  });

  it('keeps a full 212-question bank under the LeanCloud 120KB object limit', () => {
    const questions = Array.from({ length: 212 }, (_, i) => ({
      id: `Q${i}`,
      type: 'single',
      stem: `第 ${i} 题：软件工程的生命周期、内聚耦合、测试与维护。`.repeat(4),
      options: ['工程', '需求分析', '软件设计', '软件测试'].map((text, j) => ({
        key: String.fromCharCode(65 + j),
        text,
      })),
      answer: ['A'],
      topicIds: ['k01'],
    }));
    const text = JSON.stringify({
      app: 'killquestion',
      kind: 'backup',
      version: 1,
      bank: { version: 1, meta: { title: '软件工程' }, topics: [], questions },
      progress: { records: {}, stars: [], keyOverrides: {}, session: null },
    });
    const payload = encodeSnapshotPayload(text);
    expect(payload.length).toBeLessThan(120_000);
    expect(decodeSnapshotPayload(payload)).toBe(text);
  });

  it('rejects a payload without the kq1 prefix', () => {
    expect(() => decodeSnapshotPayload('not-a-snapshot')).toThrow('kq1');
  });

  it('rejects corrupted base64/gzip data', () => {
    expect(() => decodeSnapshotPayload('kq1:not-gzip')).toThrow('解压失败');
  });
});
