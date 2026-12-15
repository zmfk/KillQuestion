import { describe, expect, it } from 'vitest';
import { breakInlineMarkers } from './lineBreaks';

describe('breakInlineMarkers', () => {
  it('标点后的（1）/（2）另起一行', () => {
    const input = '各值如下：甲 = 1，乙 = 2，（1）甲加乙 = 3。（2）甲减乙 = -1。';
    expect(breakInlineMarkers(input)).toBe(
      '各值如下：甲 = 1，乙 = 2，\n（1）甲加乙 = 3。\n（2）甲减乙 = -1。',
    );
  });

  it('正文里的「式（1）」这种引用不拆', () => {
    const text = '如式（1）所示，三式中的（2）也一样。';
    expect(breakInlineMarkers(text)).toBe(text);
  });

  it('已经有换行的文本原样保留', () => {
    const text = '第一行。\n① 第二行；\n② 第三行。';
    expect(breakInlineMarkers(text)).toBe(text);
  });

  it('半角括号和 ①② 也认', () => {
    expect(breakInlineMarkers('示例：甲，(1)乙；②丙')).toBe('示例：甲，\n(1)乙；\n②丙');
  });

  it('空文本不报错', () => {
    expect(breakInlineMarkers('')).toBe('');
  });
});
