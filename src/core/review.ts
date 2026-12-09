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
import type { QuestionRecord } from '../types';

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
