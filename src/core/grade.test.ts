import { describe, expect, it } from 'vitest';
import {
  autoGrade,
  blankAccepts,
  gradeBlank,
  gradeChoice,
  gradeFill,
  gradeJudge,
  normalizeFill,
  normalizeJudge,
  splitAccepts,
} from './grade';

describe('gradeChoice', () => {
  it('集合相等即对，与顺序无关', () => {
    expect(gradeChoice(['A', 'C'], ['C', 'A'])).toBe(true);
  });
  it('漏选算错', () => {
    expect(gradeChoice(['A', 'C'], ['A'])).toBe(false);
  });
  it('多选算错', () => {
    expect(gradeChoice(['A'], ['A', 'B'])).toBe(false);
  });
  it('空选算错', () => {
    expect(gradeChoice(['A'], [])).toBe(false);
  });
});

describe('normalizeFill', () => {
  it('全角转半角、去空白、去标点', () => {
    expect(normalizeFill('  全心全意为人民服务。 ')).toBe('全心全意为人民服务');
    expect(normalizeFill('ＡＢＣ')).toBe('abc');
  });
  it('幂等', () => {
    const once = normalizeFill('社会主义 道路、');
    expect(normalizeFill(once)).toBe(once);
  });
});

describe('gradeBlank', () => {
  it('完全一致', () => {
    expect(gradeBlank(['实现共产主义'], '实现共产主义')).toBe(true);
  });
  it('容忍句末标点与空白', () => {
    expect(gradeBlank(['实现共产主义'], '实现共产主义。')).toBe(true);
    expect(gradeBlank(['实现共产主义'], '实现 共产主义')).toBe(true);
  });
  it('空输入算错', () => {
    expect(gradeBlank(['实现共产主义'], '   ')).toBe(false);
  });
  it('多个可接受写法任一命中', () => {
    expect(gradeBlank(['鲁迅', '周树人'], '周树人')).toBe(true);
  });
});

describe('splitAccepts', () => {
  it('按分隔符拆开', () => {
    expect(splitAccepts('发展；生产力')).toEqual(['发展', '生产力']);
  });
});

describe('blankAccepts：同一个东西的两种叫法', () => {
  it('括号里是别名时，只答别名也认', () => {
    const accepts = blankAccepts('中央处理器（CPU）');
    expect(gradeBlank(accepts, 'CPU')).toBe(true);
    expect(gradeBlank(accepts, 'cpu')).toBe(true);
    expect(gradeBlank(accepts, '中央处理器')).toBe(true);
    expect(gradeBlank(accepts, '中央处理器（CPU）')).toBe(true);
    expect(gradeBlank(accepts, '内存')).toBe(false);
  });

  it('「又称 / 简称」这类前缀先剥掉再当别名', () => {
    expect(gradeBlank(blankAccepts('随机存储器（又称 RAM）'), 'RAM')).toBe(true);
    expect(gradeBlank(blankAccepts('只读存储器（简称 ROM）'), 'rom')).toBe(true);
  });

  it('括号里是单位、页码、说明时不认', () => {
    expect(gradeBlank(blankAccepts('10（秒）'), '秒')).toBe(false);
    expect(gradeBlank(blankAccepts('电压（单位：V）'), 'V')).toBe(false);
    expect(gradeBlank(blankAccepts('面积（见教材第 3 章）'), '见教材第3章')).toBe(false);
    // 但原名照样能答
    expect(gradeBlank(blankAccepts('10（秒）'), '10')).toBe(true);
  });

  it('括号外写成「或 / 又称」也认', () => {
    expect(gradeBlank(blankAccepts('中央处理器或 CPU'), 'CPU')).toBe(true);
    expect(gradeBlank(blankAccepts('光合作用或者呼吸作用'), '呼吸作用')).toBe(true);
    expect(gradeBlank(blankAccepts('随机存储器，又称 RAM'), 'RAM')).toBe(true);
    expect(gradeBlank(blankAccepts('随机存储器，又称 RAM'), '随机存储器')).toBe(true);
  });

  it('中英并列只隔一个空格时，两半都算对', () => {
    const accepts = blankAccepts('程序计数器 PC（下一条指令的地址）');
    expect(gradeBlank(accepts, 'PC')).toBe(true);
    expect(gradeBlank(accepts, 'pc')).toBe(true);
    expect(gradeBlank(accepts, '程序计数器')).toBe(true);
    expect(gradeBlank(accepts, '程序计数器PC')).toBe(true);
    expect(gradeBlank(accepts, '程序计数器 PC')).toBe(true);
  });

  it('英文缩写在前也照样拆', () => {
    const accepts = blankAccepts('CPU 中央处理器');
    expect(gradeBlank(accepts, 'CPU')).toBe(true);
    expect(gradeBlank(accepts, '中央处理器')).toBe(true);
  });

  it('括号里的解释不是别名（「…的地址」这种）', () => {
    const accepts = blankAccepts('程序计数器 PC（下一条指令的地址）');
    expect(gradeBlank(accepts, '下一条指令的地址')).toBe(false);
    expect(gradeBlank(accepts, '地址')).toBe(false);
  });

  it('括号外是顿号罗列时不拆，别让只答一项也算对', () => {
    const accepts = blankAccepts('控制器、运算器或存储器');
    expect(gradeBlank(accepts, '运算器')).toBe(false);
  });

  it('括号外还有并列时不拆别名，免得只答一半也算对', () => {
    const accepts = blankAccepts('控制器（CU）与运算器（ALU）');
    expect(gradeBlank(accepts, 'CU')).toBe(false);
    expect(gradeBlank(accepts, '控制器与运算器')).toBe(true);
  });
});

describe('gradeFill', () => {
  const q = {
    id: 't',
    type: 'fill' as const,
    no: 1,
    section: 'fill',
    sectionLabel: '填空题',
    stem: '（）、（）',
    answer: ['理论联系实际', '实事求是'],
    topicIds: [],
  };
  it('两空全对', () => {
    expect(gradeFill(q, ['理论联系实际', '实事求是'])).toBe(true);
  });
  it('错一个就是错', () => {
    expect(gradeFill(q, ['理论联系实际', '与时俱进'])).toBe(false);
  });
  it('漏答算错', () => {
    expect(gradeFill(q, ['理论联系实际'])).toBe(false);
  });
  it('答案里带另一种叫法时，答其中一种也算对', () => {
    const alias = { ...q, stem: '（）', answer: ['中央处理器（CPU）'] };
    expect(gradeFill(alias, ['CPU'])).toBe(true);
    expect(gradeFill(alias, ['中央处理器'])).toBe(true);
    expect(gradeFill(alias, ['内存'])).toBe(false);
  });
});

describe('判断题', () => {
  const judge = (answer: string) => ({
    id: 'j',
    type: 'judge' as const,
    no: 1,
    section: 'judge',
    sectionLabel: '判断题',
    stem: '示例命题。',
    answer: [answer],
    topicIds: [],
  });

  it('各种写法归一化到「正确 / 错误」', () => {
    for (const v of ['正确', '对', '√', '✓', 'T', '是']) expect(normalizeJudge(v)).toBe('正确');
    for (const v of ['错误', '错', '×', '✗', 'F', '否']) expect(normalizeJudge(v)).toBe('错误');
    expect(normalizeJudge('说不清')).toBeNull();
    expect(normalizeJudge('   ')).toBeNull();
  });

  it('选对得分，选错不得分', () => {
    expect(gradeJudge(judge('正确'), ['正确'])).toBe(true);
    expect(gradeJudge(judge('正确'), ['错误'])).toBe(false);
    expect(gradeJudge(judge('错误'), ['×'])).toBe(true);
  });

  it('没作答算错', () => {
    expect(gradeJudge(judge('正确'), [])).toBe(false);
  });

  it('题干没给答案时退回自评（null），不是直接判错', () => {
    expect(autoGrade(judge(''), ['正确'])).toBeNull();
    expect(autoGrade(judge('正确'), ['正确'])).toBe(true);
  });
});
