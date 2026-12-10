/**
 * 「这道题吃透了没有」的唯一口径。
 *
 * 错题本按**最近一次作答**算，而不是累计对错次数。累计比值有两个死结：
 *   1. 先做对几次、后来做错 —— 错多少次都是 `wrong <= right`，永远进不了错题本；
 *   2. 已经在错题本里，答对一次 —— 历史错得多就还是 `wrong > right`，永远出不去。
 *
 * 所以作答时把 `lastCorrect` 记下来，池子只筛 `lastCorrect === false`。
 * 老数据（这个字段还没有的备份）退回累计口径兜底，等下次作答自动补上。
 */
import type { Progress, QuestionRecord } from '../types';

/** 最近一次的对错；老记录没有 lastCorrect 时按历史次数推断，推断不出来返回 null */
export function lastAnswerCorrect(record: QuestionRecord): boolean | null {
  if (typeof record.lastCorrect === 'boolean') return record.lastCorrect;
  // 做错次数多于做对：老口径下这题算「没掌握」
  if (record.wrong > record.right) return false;
  // 做过并且没做错（对过、或对错持平）：老口径下算「已掌握」
  if (record.right > 0 || record.wrong > 0) return true;
  return null;
}

/** 在错题本里：最近一次做错了。没做过的题不算 */
export function needsReview(record: QuestionRecord | undefined): boolean {
  return record !== undefined && lastAnswerCorrect(record) === false;
}

/** 已掌握：做过，而且最近一次答对 */
export function isMastered(record: QuestionRecord | undefined): boolean {
  return record !== undefined && lastAnswerCorrect(record) === true;
}

/**
 * 用当前这一轮的结果给老记录补 `lastCorrect`。
 *
 * 升级前答的题只留下 right/wrong 两个计数，判断不了「最近一次」；但没刷完（或刚刷完）
 * 的那一轮把每题的对错都记在 `session.results` 里，正好可以补上，不用等用户再答一遍。
 * 只补缺字段的记录，而且这轮结果必须不早于记录本身的 `lastAt`，不拿旧结果覆盖新记录。
 */
export function backfillLastAnswer(progress: Progress): Progress {
  const results = progress.session?.results ?? [];
  if (results.length === 0) return progress;

  let changed = false;
  const records = { ...progress.records };
  // 倒着走：同一题在一轮里答过多次时，以最后一次为准
  for (let i = results.length - 1; i >= 0; i -= 1) {
    const result = results[i];
    const record = records[result.questionId];
    if (!record || typeof record.lastCorrect === 'boolean') continue;
    if (result.at < record.lastAt) continue;
    records[result.questionId] = { ...record, lastCorrect: result.correct };
    changed = true;
  }
  return changed ? { ...progress, records } : progress;
}

/** 单题历史次数超过这个数，基本就是旧版同步逻辑留下的坏数据（正常备考不会把一道题答 60 次） */
const SUSPICIOUS_ATTEMPTS = 60;
/** 修复时压到的目标上限，让数字回到「看得出来答过几次」的范围 */
const MAX_ATTEMPTS = 20;
/** 完成轮次超过这个数同样视为被翻倍污染（一个学期认真刷也到不了 100 轮） */
const SUSPICIOUS_SESSIONS = 100;
const MAX_SESSIONS = 20;

/**
 * 修复被「每同步一次就翻倍」放大的统计。
 *
 * 旧版合并是相加，而云端快照本身就是整段历史，于是每次登录自动同步都翻一倍，
 * 刷出了「对 267 / 错 272」「完成轮次 1630」这种数字。真实值已经不可考，这里把
 * 单题对错和完成轮次都按 2 的幂对半砍回可读范围：保住「哪边多」和大致正确率，
 * 也保住错题状态（错题本只看 lastCorrect，跟次数无关）。
 */
export function capInflatedStats(progress: Progress): Progress {
  let changed = false;
  const records = { ...progress.records };
  for (const [id, record] of Object.entries(records)) {
    if (record.right + record.wrong <= SUSPICIOUS_ATTEMPTS) continue;
    let { right, wrong } = record;
    while (right + wrong > MAX_ATTEMPTS) {
      right = Math.floor(right / 2);
      wrong = Math.floor(wrong / 2);
    }
    records[id] = { ...record, right, wrong };
    changed = true;
  }

  let finishedSessions = Math.max(0, Math.floor(progress.finishedSessions) || 0);
  if (finishedSessions > SUSPICIOUS_SESSIONS) {
    while (finishedSessions > MAX_SESSIONS) finishedSessions = Math.floor(finishedSessions / 2);
    changed = true;
  }

  return changed ? { ...progress, records, finishedSessions } : progress;
}
