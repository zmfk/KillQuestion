/**
 * 题库文本 → 结构化题目。
 *
 * 规则与 scripts/parse_bank.py 一一对应（那份脚本当初跑通过 159 页的原书），
 * 区别只是跑在浏览器里、且不再依赖某个单位特有的收尾标题：
 *
 *   一、填空题   题干里留「（ ）」表示空位，答案行以「答：」开头
 *   二、选择题   选项 A. B. C. D.，答案行以「正确答案：」开头，多字母即多选
 *   三、判断题   题干后接答案行，值认 √ / × / 对 / 错 / 正确 / 错误（附件 3 没有这一节，别的题库很常见）
 *   四、简答题   「答：」后面整段就是答案；没有「答：」时认 ①②/(1) 或「术语：说明」多行列表
 *   五、论述题   【材料】+ 若干小问 +【答案】+ 分问答案
 *
 * 排版造成的脏活（PDF 把答案挤到选项行尾、选项粘连、页眉页脚）都在这里吸收掉。
 */
import { normalizeJudge } from './grade';
import { breakInlineMarkers } from './lineBreaks';
import type { Question, QuestionType } from '../types';

export const SECTION_LABEL: Record<string, string> = {
  fill: '填空题',
  choice: '选择题',
  judge: '判断题',
  short: '简答题',
  calc: '计算题',
  essay: '论述题',
};

const PAGE_MARK = /^<<<PAGE\s+(\d+)>>>$/;
const PAGE_HEADER = /^第\s*\d+\s*页\s*共\s*\d+\s*页$/;
/** 题号：顺手认全角句点（Word/PDF 里 1．2． 很常见） */
const QNUM = /^(\d{1,3})(?![\d\s年届次月日%])(?:[.、．]\s*)?(.*)$/;
const OPTION = /^([A-H])[.、．]\s*(.*)$/;
const BIG_TITLE = /^[一二三四五六七八九十]+、/;

/** 小节标题：「一、填空题」这种；序号可以是任意汉字序号，题型名按别名认 */
const SECTION_HEADING = /^[一二三四五六七八九十]+[、.．]\s*(.+)$/;
/**
 * 没写序号的题型标题：「判断题：」「填空题」「简答题（五个）」。
 * 题库导出的 Word 里这种写法比「三、判断题」还常见，一样当小节标题切。
 */
const LOOSE_HEADING = /^([^：:（）()]{2,8})\s*[：:]?\s*(?:[（(][^）)]{0,12}[）)])?$/;
/** 「第三章 软件测试」这类章标题：无标题题库里当分隔线，不进题干 */
const CHAPTER_HEADING = /^第[一二三四五六七八九十百千零〇\d]+[章节]/;
/** 「A. 对 / B. 错」式判断题：选项是判断值，不是真正选项 */
const JUDGE_OPTION = /^[A-H][.、．]\s*(?:对|错|正确|错误|√|×|✓|✗|是|否|[TF])\s*$/i;
/** 答案行前缀：「答：」「解答：」「答案：」「正确答案：」都认 */
const ANSWER_ANCHOR = /^(?:答|解答|答案|正确答案)\s*[：:]/;
/** 答案不以「答：」开头时的分点写法：①、（一）、(1) */
const ANSWER_BULLET = /^(?:[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮]|[（(][一二三四五六七八九十\d]{1,3}[）)])/;
/**
 * 没有「答：」、也没有 ①② 的简答题，答案常写成「术语：说明」的列表
 * （Word 的自动项目符号不会进 .docx 文本，所以切出来只剩「同步控制：…」这样的行）。
 * 只认短标签 + 冒号 + 实质内容。
 */
const LABELED_ANSWER_LINE = /^([^：:，,。；;、]{2,16})[：:]\s*\S/;
/** 这些冒号标签更像题面里的材料/提示，碰到了就不能从这行起算答案 */
const STEM_LABEL = /^(?:材料|资料|背景|案例|表|图|例|注|备注|提示|要求|问题|步骤)[一二三四五六七八九十\d]*$/;
/** 题干常见的提问开头，用来确认第一行是一道完整题目，而不是题干中间段 */
const SHORT_QUESTION_CUE = /^(?:请|试)?(?:简述|试述|论述|说明|比较|分析|概括|阐述|解释|何谓|什么是|为什么|如何|怎样|谈谈|列举|写出|指出|判断)/;

/**
 * 找不到「答：」也没有 ①/(1) 时，尝试把「题 + 多行『术语：说明』答案」切开。
 * 条件收紧：题干得像在提问，且至少有两行冒号标签，材料类标签不算，
 * 免得把「材料一：…/材料二：…」这种题面误当答案。
 */
function labeledAnswerStart(lines: string[]): number | null {
  if (lines.length < 2) return null;
  const first = lines[0].trim();
  if (!SHORT_QUESTION_CUE.test(first) && !/[？?]\s*$/.test(first)) return null;
  let start = -1;
  let count = 0;
  for (let i = 1; i < lines.length; i += 1) {
    const m = LABELED_ANSWER_LINE.exec(lines[i].trim());
    if (!m || STEM_LABEL.test(m[1].trim())) continue;
    if (start < 0) start = i;
    count += 1;
  }
  return count >= 2 ? start : null;
}
/** 题型别名 → 内部 key。判断题不在这几年的原书里，但别处题库很常见，一起认。 */
const SECTION_ALIAS: Array<[string, string]> = [
  ['填空题', 'fill'],
  ['选择题', 'choice'],
  ['单项选择题', 'choice'],
  ['多项选择题', 'choice'],
  ['判断题', 'judge'],
  ['简答题', 'short'],
  ['名词解释', 'short'],
  ['问答题', 'short'],
  ['计算题', 'calc'],
  ['分析与计算题', 'calc'],
  ['分析计算题', 'calc'],
  ['计算分析题', 'calc'],
  ['综合题', 'calc'],
  ['论述题', 'essay'],
];

/**
 * 「三、简答题（4 题）」「四、分析与计算题」这类标题去掉序号和括注，只留题型名。
 * 老师编的复习卷几乎都会带「（4 题）」这种标注，删掉才认得出来。
 */
function cleanSectionName(name: string): string {
  return name
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/^[一二三四五六七八九十百]+[、.．]\s*/, '')
    .replace(/[\s　]+/g, '')
    .replace(/[：:。.、]+$/, '')
    .trim();
}

/** 题型名 → key：先认完全一致的，再认「分析与计算题」这种带修饰的写法 */
function aliasKey(name: string): string | null {
  if (!name) return null;
  const exact = SECTION_ALIAS.find(([alias]) => alias === name);
  if (exact) return exact[1];
  // 只认「以题型名结尾」的修饰写法（「分析与计算题」），避免把「计算题的解法」当小节
  const partial = SECTION_ALIAS
    .filter(([alias]) => name.endsWith(alias))
    .sort((a, b) => b[0].length - a[0].length)[0];
  return partial ? partial[1] : null;
}

/** 「一、判断题」→ 'judge'；不是已知题型小节就返回 null */
function sectionKeyOf(text: string): string | null {
  const m = SECTION_HEADING.exec(text.trim());
  if (!m) return null;
  return aliasKey(cleanSectionName(m[1]));
}

/** 「判断题：」「名词解释（五个）」→ 'judge' / 'short'；正文行不会误命中 */
function looseSectionKeyOf(text: string): string | null {
  const s = text.trim().replace(/\s+/g, '');
  if (!s || s.length > 14) return null;
  // 「30．示例计算题」这种带题号的正文行不是小节标题
  if (/^\d/.test(s)) return null;
  const m = LOOSE_HEADING.exec(s);
  if (!m) return null;
  return aliasKey(cleanSectionName(m[1]));
}

type Row = { page: number; text: string };

export interface ParsedQuestion {
  type: QuestionType;
  no: number;
  section: string;
  sectionLabel: string;
  page: number;
  stem: string;
  options?: Array<{ key: string; text: string }>;
  answer: string[];
  answerText: string;
  blanks?: number;
  material?: string;
}

export interface ParseResult {
  questions: ParsedQuestion[];
  counters: Record<QuestionType, number>;
  /** 识别到的小节（空数组说明这份文件不像题库） */
  sections: string[];
  warnings: string[];
}

function loadRows(raw: string): Row[] {
  const rows: Row[] = [];
  let page = 0;
  for (const original of raw.split(/\r?\n/)) {
    const trimmed = original.trim();
    const mark = PAGE_MARK.exec(trimmed);
    if (mark) {
      page = Number(mark[1]);
      continue;
    }
    if (!trimmed) continue;
    if (PAGE_HEADER.test(trimmed)) continue;

    // 答案被挤到选项行尾时先拆开，后面按行首锚点切块才不会漏答案
    const cut = Math.max(trimmed.indexOf('正确答案：'), trimmed.indexOf('正确答案:'));
    if (cut > 0) {
      rows.push({ page, text: trimmed.slice(0, cut) });
      rows.push({ page, text: trimmed.slice(cut) });
      continue;
    }
    // 选项粘连：「B.坚持…C.坚持…」→ 两行
    if (trimmed.length > 6) {
      const parts = trimmed.split(/(?<=[^\sA-Za-z0-9])(?=[A-H][.、．][\u4e00-\u9fa5“《（])/);
      if (parts.length > 1) {
        for (const p of parts) if (p.trim()) rows.push({ page, text: p });
        continue;
      }
    }
    rows.push({ page, text: trimmed });
  }
  return rows;
}

function findSections(rows: Row[]): Array<{ key: string; start: number }> {
  const hit: Array<{ key: string; start: number }> = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const s = row.text;
    if (s.includes('....')) return; // 目录行
    const key = sectionKeyOf(s) ?? looseSectionKeyOf(s);
    if (key && !seen.has(key)) {
      seen.add(key);
      hit.push({ key, start: i });
    }
  });
  return hit.sort((a, b) => a.start - b.start);
}

/** 最后一个已知题型小节之后，第一个「五、xxx」之类的大标题视为正文结束 */
function findEnd(rows: Row[], from: number): number {
  for (let i = from + 1; i < rows.length; i += 1) {
    if (BIG_TITLE.test(rows[i].text) && sectionKeyOf(rows[i].text) === null) {
      return i;
    }
  }
  return rows.length;
}

/** 断行拼回连续文本；ASCII 与 ASCII 相邻时补空格，免得 2026年全国 粘成乱串 */
function joinText(parts: string[]): string {
  let out = '';
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    if (out && /[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(p)) out += ' ';
    out += p;
  }
  return out;
}

/**
 * 答案按原段落保留换行：简答题的 ①②③、小问、术语要点往往各占一段，
 * 粘成一串后页面虽能显示，但逐条对照时没法读。每段至少是一个独立要点，
 * 不做「短句并上段」那种压缩，否则会和原文对不上。
 */
function joinAnswerLines(parts: string[]): string {
  const lines = parts.map((part) => part.trim()).filter(Boolean);
  return lines.join('\n');
}

/**
 * 题干拼接：中文断行直接接上，但下面两种情况另起一行——
 * 「（1）」「①」这类小问本来就是分段写的；上一行是「存储器扩展与片选」这种
 * 短标题（没标点）时，标题和正文粘在一起不好读。
 */
function joinStem(parts: string[]): string {
  let out = '';
  let prev = '';
  for (const part of parts) {
    const p = part.trim();
    if (!p) continue;
    if (!out) {
      out = p;
      prev = p;
      continue;
    }
    if (ANSWER_BULLET.test(p)) {
      out += '\n' + p;
    } else if (/[A-Za-z0-9]$/.test(out) && /^[A-Za-z0-9]/.test(p)) {
      out += ' ' + p;
    } else if (prev.length <= 12 && !/[。．.？?！!；;：:，,、）)】」』]$/.test(prev)) {
      out += '\n' + p;
    } else {
      out += p;
    }
    prev = p;
  }
  return out;
}

/**
 * 逐空编号的答案：「(1) 需求分析」「(1) 甲 (2) 乙」——编号即空序。
 * 没有编号返回 null，走原来「按分号拆」的规则。
 */
function splitTaggedAnswers(text: string): string[] | null {
  const tags = [...text.matchAll(/[（(]\s*(\d{1,2})\s*[)）]/g)];
  if (tags.length === 0) return null;
  const segs: string[] = [];
  tags.forEach((tag, i) => {
    const start = (tag.index ?? 0) + tag[0].length;
    const end = i + 1 < tags.length ? (tags[i + 1].index ?? text.length) : text.length;
    const piece = text
      .slice(start, end)
      .replace(/^[\s：:、]+/, '')
      .replace(/[；;，,。\s]+$/, '')
      .trim();
    if (piece) segs.push(piece);
  });
  return segs.length > 0 ? segs : null;
}

/** 以答案行作题末锚点切块：只有当前题已出现过答案行，下一个「数字.」才算新题 */
function splitBlocks(rows: Row[], start: number, end: number, ansRe: RegExp, looseCut = false) {
  const blocks: Array<{ no: number; page: number; lines: string[] }> = [];
  let cur: { no: number; page: number; lines: string[] } | null = null;
  let inAnswer = false;
  for (const row of rows.slice(start, end)) {
    const s = row.text;
    // 没序号的小节标题、章标题：结束当前题，且不并进任何题面
    if (looseSectionKeyOf(s) || CHAPTER_HEADING.test(s)) {
      if (cur && cur.no !== 0) blocks.push(cur);
      cur = null;
      inAnswer = false;
      continue;
    }
    if (ansRe.test(s)) {
      inAnswer = true;
      cur?.lines.push(s);
      continue;
    }
    const m = QNUM.exec(s);
    if (m && !OPTION.test(s)) {
      const no = Number(m[1]);
      const sequential = cur !== null && cur.no !== 0 && no === cur.no + 1;
      // 填空 / 简答常有「题在、答案留空」的写法（速记、名词解释），没有答案锚点可依，
      // 这时只要题号变了就当作新题，否则几十条会被并成一道。
      const jumped = looseCut && cur !== null && cur.no !== 0 && no !== cur.no + 1;
      if (inAnswer || cur === null || cur.no === 0 || sequential || jumped) {
        if (cur && cur.no !== 0) blocks.push(cur);
        cur = { no, page: row.page, lines: [m[2]] };
        inAnswer = false;
        continue;
      }
    }
    if (!cur) cur = { no: 0, page: row.page, lines: [] };
    cur.lines.push(s);
  }
  if (cur) blocks.push(cur);
  return blocks;
}

function parseFill(no: number, page: number, lines: string[]): ParsedQuestion {
  const stemLines: string[] = [];
  const ansLines: string[] = [];
  let inAnswer = false;
  for (const line of lines) {
    // 答案行两种写法都认：「答：xxx」和题库导出常见的「正确答案：(1) xxx」
    if (!inAnswer && ANSWER_ANCHOR.test(line)) {
      inAnswer = true;
      ansLines.push(line.replace(/^(?:答|解答|答案|正确答案)\s*[：:]\s*/, ''));
      continue;
    }
    (inAnswer ? ansLines : stemLines).push(line);
  }
  const stem = joinText(stemLines);
  const answerText = joinText(ansLines).replace(/[。；;，]+$/, '');
  // 空位两种写法：「（　）」和导出体里的「________」
  const blanks = (stem.match(/[（(]\s*[）)]|_{2,}/g) ?? []).length;
  // 「(1) 需求分析」这种逐空编号的答案，编号本身就是空序
  const tagged = splitTaggedAnswers(answerText);
  if (tagged) {
    return {
      type: 'fill',
      no,
      page,
      section: 'fill',
      sectionLabel: SECTION_LABEL.fill,
      stem,
      blanks,
      answer: tagged,
      answerText: tagged.join('；'),
    };
  }
  let parts = answerText
    .split(/[；;]/)
    .map((x) => x.trim())
    .filter(Boolean);
  let finalAnswerText = answerText;
  // 少数多空题答案用顿号/逗号串写（如「甲、乙」），只有拆分后恰好等于空数才拆，
  // 避免误伤含顿号的单空答案。
  if (parts.length === 1 && blanks > 1) {
    const extra = answerText
      .split(/[、，,]/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (extra.length === blanks) {
      parts = extra;
      finalAnswerText = parts.join('；');
    }
  }
  return {
    type: 'fill',
    no,
    page,
    section: 'fill',
    sectionLabel: SECTION_LABEL.fill,
    stem,
    blanks,
    answer: parts.length > 1 ? parts : [answerText],
    answerText: finalAnswerText,
  };
}

function parseChoice(no: number, page: number, lines: string[]): ParsedQuestion {
  const stemLines: string[] = [];
  const optLines: string[] = [];
  let ans = '';
  let inOption = false;
  for (const line of lines) {
    const m = /^正确答案\s*[：:]\s*(.+)$/.exec(line);
    if (m) {
      ans = m[1].trim();
      continue;
    }
    if (OPTION.test(line)) inOption = true;
    (inOption ? optLines : stemLines).push(line.trim());
  }
  const stem = joinText(stemLines);

  // 选项整体拼接后按 A/B/C… 重新切，修复粘连
  const joined = optLines.join('');
  const chunks = joined.split(/(?=(?:^|(?<![A-Ha-h]))[A-H](?:[.、．]+\s*|(?=[\u4e00-\u9fa5])))/);
  const options: Array<{ key: string; text: string }> = [];
  for (const chunk of chunks) {
    const ch = chunk.trim();
    if (!ch) continue;
    const mo = /^([A-H])\s*[.、．]*\s*(.+)$/.exec(ch) ?? /^([A-H])(.+)$/.exec(ch);
    if (mo) options.push({ key: mo[1], text: mo[2].trim().replace(/^[ .、．]+/, '') });
  }
  if (options.length === 0) {
    for (const line of optLines) {
      const mo = OPTION.exec(line);
      if (mo) options.push({ key: mo[1], text: mo[2].trim() });
      else if (options.length > 0) options[options.length - 1].text += line.trim();
    }
  }
  const letters = ans.toUpperCase().replace(/[^A-H]/g, '');
  return {
    type: letters.length > 1 ? 'multi' : 'single',
    no,
    page,
    section: 'choice',
    sectionLabel: SECTION_LABEL.choice,
    stem,
    options,
    answer: letters.split(''),
    answerText: letters,
  };
}

function parseShort(
  no: number,
  page: number,
  lines: string[],
  section = 'short',
  sectionLabel = SECTION_LABEL.short,
): ParsedQuestion {
  let stemLines: string[] = [];
  let ansLines: string[] = [];
  let inAnswer = false;
  for (const line of lines) {
    if (!inAnswer && ANSWER_ANCHOR.test(line)) {
      inAnswer = true;
      ansLines.push(line.replace(/^(?:答|解答|答案|正确答案)\s*[：:]\s*/, ''));
      continue;
    }
    (inAnswer ? ansLines : stemLines).push(line);
  }
  // 有些题答案直接以「（一）（二）」或「① ②」起头，没有「答：」前缀
  if (ansLines.length === 0) {
    const i = lines.findIndex((l) => ANSWER_BULLET.test(l.trim()));
    if (i > 0) {
      stemLines = lines.slice(0, i);
      ansLines = lines.slice(i);
    }
  }
  // 有些题连 ①② 也没有，直接是一组「术语：说明」的行
  if (ansLines.length === 0) {
    const start = labeledAnswerStart(lines);
    if (start !== null) {
      stemLines = lines.slice(0, start);
      ansLines = lines.slice(start);
    }
  }
  const answerText = breakInlineMarkers(joinAnswerLines(ansLines));
  return {
    type: 'short',
    no,
    page,
    section,
    sectionLabel,
    stem: joinStem(stemLines),
    answer: ansLines.length > 0 ? [answerText] : [],
    answerText,
  };
}

/** 判断题整节：题干 + 答案行（认「答：」「答案：」「正确答案：」，值认 √/对/T、×/错/F） */
function parseJudge(no: number, page: number, lines: string[]): ParsedQuestion {
  const stemLines: string[] = [];
  let rawAnswer = '';
  let inAnswer = false;
  for (const line of lines) {
    const m = /^(?:答|解答|答案|正确答案)\s*[：:]\s*(.*)$/.exec(line.trim());
    if (!inAnswer && m) {
      inAnswer = true;
      rawAnswer = m[1].trim();
      continue;
    }
    // 有些题库把判断题写成选项形式（A. 对 / B. 错），这两行不是题干
    if (!inAnswer && JUDGE_OPTION.test(line.trim())) continue;
    if (!inAnswer) stemLines.push(line);
  }
  const stem = joinText(stemLines);
  // 有些版式把 √ / × 直接写在题干末尾的括号里
  let answer = normalizeJudge(rawAnswer);
  if (answer === null) {
    const tail = /([√×✓✗对错])\s*[）)]\s*$/.exec(stem);
    if (tail) answer = normalizeJudge(tail[1]);
  }
  return {
    type: 'judge',
    no,
    page,
    section: 'judge',
    sectionLabel: SECTION_LABEL.judge,
    stem,
    answer: answer !== null ? [answer] : [],
    answerText: answer ?? rawAnswer,
  };
}

/** 论述题整节：材料 + 小问 + 【答案】+ 分问答案 */
function parseEssaySection(rows: Row[], start: number, end: number): ParsedQuestion[] {
  const lines = rows.slice(start + 1, end).map((r) => r.text);
  const cut = lines.findIndex((l) => l.trim().startsWith('【答案】'));
  if (cut < 0) return [];
  const qPart = lines.slice(0, cut);
  const aPart = lines.slice(cut + 1);

  const materialLines: string[] = [];
  let inMaterial = false;
  let qStart = 0;
  qPart.forEach((line, i) => {
    const s = line.trim();
    if (s.startsWith('【材料】')) {
      inMaterial = true;
      const inline = s.replace(/^【材料】\s*/, '');
      if (inline) materialLines.push(inline); // 材料跟标题写在同一行的版式
      return;
    }
    if (inMaterial && /^(请结合|请根据|根据以上材料|请回答)/.test(s)) {
      inMaterial = false;
      qStart = i + 1;
      return;
    }
    if (inMaterial) materialLines.push(s);
  });
  const material = joinText(materialLines);

  const numbered = (seq: string[]) => {
    const out: Array<{ no: number; text: string }> = [];
    let cur: { no: number; parts: string[] } | null = null;
    for (const line of seq) {
      const s = line.trim();
      const m = QNUM.exec(s);
      if (m) {
        if (cur) out.push({ no: cur.no, text: joinText(cur.parts) });
        cur = { no: Number(m[1]), parts: [m[2]] };
        continue;
      }
      cur?.parts.push(s);
    }
    if (cur) out.push({ no: cur.no, text: joinText(cur.parts) });
    return out;
  };

  const qs = numbered(qPart.slice(qStart));
  const ansMap = new Map<number, string>();
  for (const item of numbered(aPart.map((l) => l.replace(/^(\d{1,3})(?:[.、]\s*)?答\s*[：:]\s*/, '$1. ')))) {
    ansMap.set(item.no, item.text);
  }

  return qs.map((q) => ({
    type: 'essay' as QuestionType,
    no: q.no,
    page: rows[start].page,
    section: 'essay',
    sectionLabel: SECTION_LABEL.essay,
    stem: q.text,
    material,
    answer: ansMap.has(q.no) ? [ansMap.get(q.no) as string] : [],
    answerText: ansMap.get(q.no) ?? '',
  }));
}

/**
 * 整份文件连一个题型小节标题都没有时（题库导出体常见）：
 * 按题号切块，再按块内容猜题型——有 ABCD 选项就是选择，选项只有对/错就是判断，
 * 题干带空位就是填空，其余算简答。
 */
function parseUntitled(rows: Row[]): { questions: ParsedQuestion[]; labels: string[] } {
  const blocks: Array<{ no: number; page: number; lines: string[] }> = [];
  let cur: { no: number; page: number; lines: string[] } | null = null;

  for (const row of rows) {
    const s = row.text;
    if (s.includes('....')) continue; // 目录行
    // 没序号的小节标题、章标题：只当分隔线，不并进题干
    if (looseSectionKeyOf(s) || CHAPTER_HEADING.test(s)) {
      cur = null;
      continue;
    }
    const m = QNUM.exec(s);
    if (m && !OPTION.test(s)) {
      if (cur) blocks.push(cur);
      cur = { no: Number(m[1]), page: row.page, lines: [m[2]] };
      continue;
    }
    if (!cur) continue; // 题号之前的前言、标题之类
    cur.lines.push(s);
  }
  if (cur) blocks.push(cur);

  const questions = blocks.map((b) => inferBlock(b.no, b.page, b.lines));
  const labels: string[] = [];
  for (const q of questions) {
    if (!labels.includes(q.sectionLabel)) labels.push(q.sectionLabel);
  }
  return { questions, labels };
}

/** 单块猜题型：选项 → 选择/判断；空位 → 填空；剩下的按简答处理 */
function inferBlock(no: number, page: number, lines: string[]): ParsedQuestion {
  const optionLines = lines.filter((l) => OPTION.test(l.trim()));
  if (optionLines.length >= 2) {
    return optionLines.every((l) => JUDGE_OPTION.test(l.trim()))
      ? parseJudge(no, page, lines)
      : parseChoice(no, page, lines);
  }
  const stem = joinText(lines);
  if (/_{2,}/.test(stem) || /[（(]\s*[）)]/.test(stem)) return parseFill(no, page, lines);
  return parseShort(no, page, lines);
}

/**
 * 守卫：这份文本其实是题库，不是划重点。
 *
 * 划重点是一行一条考点，不会出现「正确答案：」和成排的 ABCD 选项。
 * 出现了就说明拖进来的是题库——哪怕解析器没认出来，也别让它被当成考点清单去重标。
 */
export function looksLikeBankText(raw: string): boolean {
  let answerLines = 0;
  let optionLines = 0;
  for (const row of loadRows(raw)) {
    const s = row.text;
    if (/^(?:答|解答|答案|正确答案)\s*[：:]/.test(s)) {
      answerLines += 1;
      if (answerLines >= 2) return true;
    } else if (OPTION.test(s)) {
      optionLines += 1;
      if (optionLines >= 12) return true;
    }
  }
  return false;
}

export function parseBankText(raw: string): ParseResult {
  const rows = loadRows(raw);
  const sections = findSections(rows);
  const warnings: string[] = [];
  let questions: ParsedQuestion[] = [];
  const counters: Record<QuestionType, number> = {
    fill: 0,
    single: 0,
    multi: 0,
    judge: 0,
    short: 0,
    essay: 0,
  };

  if (sections.length === 0) {
    const auto = parseUntitled(rows);
    if (auto.questions.length > 0) {
      for (const q of auto.questions) counters[q.type] += 1;
      warnings.push(
        `没读到「一、二、」小节标题，已按题号自动分出 ${auto.questions.length} 道题（${auto.labels.join(' / ')}），题型是按内容猜的，导入前扫一眼预览。`,
      );
      return { questions: auto.questions, counters, sections: auto.labels, warnings };
    }
    return {
      questions,
      counters,
      sections: [],
      warnings: [
        '没找到「一、填空题 / 二、选择题 / 三、判断题 / 四、简答题 / 五、分析与计算题」这类小节标题，这份文件可能不是题库。',
      ],
    };
  }

  // 第一个小节标题之前的内容：题库导出体经常把选择题放在最前面却不写「一、选择题」
  const leadLabels: string[] = [];
  if (sections[0].start > 0) {
    const lead = parseUntitled(rows.slice(0, sections[0].start));
    if (lead.questions.length > 0) {
      for (const q of lead.questions) {
        questions.push(q);
        counters[q.type] += 1;
      }
      leadLabels.push(...lead.labels);
    }
  }

  const sections2labels: string[] = [];
  sections.forEach((sec, i) => {
    const end = i + 1 < sections.length ? sections[i + 1].start : findEnd(rows, sec.start);
    // 计算题用原小节名（「分析与计算题」），其余用标准题型名
    const label =
      sec.key === 'calc'
        ? cleanSectionName(rows[sec.start].text) || SECTION_LABEL.calc
        : SECTION_LABEL[sec.key];
    if (!sections2labels.includes(label)) sections2labels.push(label);

    if (sec.key === 'essay') {
      for (const q of parseEssaySection(rows, sec.start, end)) {
        questions.push(q);
        counters.essay += 1;
      }
      return;
    }

    const ansRe =
      sec.key === 'choice'
        ? /^正确答案\s*[：:]/
        : sec.key === 'judge'
          ? /^(?:答|解答|答案|正确答案)\s*[：:]/
          : /^(?:答|解答|正确答案)\s*[：:]/;
    const looseCut = sec.key === 'fill' || sec.key === 'short' || sec.key === 'calc';
    const blocks = splitBlocks(rows, sec.start, end, ansRe, looseCut);
    let expect = blocks.length > 0 ? blocks[0].no : 1;
    for (const block of blocks) {
      if (block.no !== expect) {
        warnings.push(`${label} 题号从 ${expect} 跳到 ${block.no}（第 ${block.page} 页），原书就是断续的可以忽略。`);
      }
      expect = block.no + 1;
      const q =
        sec.key === 'fill'
          ? parseFill(block.no, block.page, block.lines)
          : sec.key === 'choice'
            ? parseChoice(block.no, block.page, block.lines)
            : sec.key === 'judge'
              ? parseJudge(block.no, block.page, block.lines)
              : parseShort(block.no, block.page, block.lines, sec.key, label);
      if (!q.stem.trim()) {
        warnings.push(`${label} 第 ${block.no} 题没读到题干（第 ${block.page} 页），已跳过。`);
        continue;
      }
      questions.push(q);
      counters[q.type] += 1;
    }
  });

  const labels = [...new Set([...leadLabels, ...sections2labels])];
  return { questions, counters, sections: labels, warnings };
}

/** 给题目补上 id / topicIds，长成应用认的样子 */
export function toBankQuestions(parsed: ParsedQuestion[]): Question[] {
  return parsed.map((q, i) => {
    const item: Question = {
      id: `Q${String(i + 1).padStart(4, '0')}`,
      type: q.type,
      no: q.no,
      section: q.section,
      sectionLabel: q.sectionLabel,
      stem: q.stem,
      answer: q.answer,
      answerText: q.answerText,
      topicIds: [],
    };
    if (q.options && q.options.length > 0) item.options = q.options;
    if (q.blanks !== undefined) item.blanks = q.blanks;
    if (q.material) item.material = q.material;
    if (q.type === 'short' || q.type === 'essay') item.selfAssess = true;
    return item;
  });
}
