import { describe, expect, it } from 'vitest';
import {
  INVITE_ALPHABET,
  INVITE_LENGTH,
  describeInviteState,
  formatExpiry,
  formatInviteCode,
  friendlySignUpError,
  generateInviteCode,
  isLikelyInviteCode,
  normalizeInviteCode,
} from './invite';

/**
 * 邀请码是「谁能注册」的唯一凭据，所以生成要够随机、输入要够宽容：
 * 用户会把码从微信里复制出来，带空格、带短横线、带大写，都得认。
 */
describe('生成邀请码', () => {
  it('默认 12 位，且只用容易辨认的字符', () => {
    const code = generateInviteCode();
    expect(code).toHaveLength(INVITE_LENGTH);
    for (const char of code) expect(INVITE_ALPHABET).toContain(char);
    // 去掉的字符不能让它们偷偷回来
    expect(code).not.toMatch(/[01ilo]/);
  });

  it('可以指定长度（测试用），不会因为拒绝采样少给或超发', () => {
    expect(generateInviteCode(4)).toHaveLength(4);
    expect(generateInviteCode(32)).toHaveLength(32);
  });

  it('连续生成不会撞（12 位、31 个字符空间）', () => {
    const codes = new Set(Array.from({ length: 50 }, () => generateInviteCode()));
    expect(codes.size).toBe(50);
  });
});

describe('规整用户输入', () => {
  it('去空格、短横线、全角符号，统一小写', () => {
    expect(normalizeInviteCode(' ab3d-9KMN 2pqr ')).toBe('ab3d9kmn2pqr');
    expect(normalizeInviteCode('ＡＢ３Ｄ－９ＫＭＮ')).toBe('ab3d9kmn'); // 全角
    expect(normalizeInviteCode('ab3d.9kmn/2pqr+')).toBe('ab3d9kmn2pqr');
  });

  it('空值不炸，超长输入截断', () => {
    expect(normalizeInviteCode(null)).toBe('');
    expect(normalizeInviteCode(undefined)).toBe('');
    expect(normalizeInviteCode('a'.repeat(200))).toHaveLength(64);
  });

  it('长度门槛：少于 8 位不算码', () => {
    expect(isLikelyInviteCode('')).toBe(false);
    expect(isLikelyInviteCode('abc1')).toBe(false);
    expect(isLikelyInviteCode('abc1234')).toBe(false);
    expect(isLikelyInviteCode('abc12345')).toBe(true);
    expect(isLikelyInviteCode('  ab3d-9kmn  ')).toBe(true);
  });
});

describe('展示形态', () => {
  it('每 4 位一组、全大写，且能还原（发出去的码和存库的码是同一个）', () => {
    const display = formatInviteCode('ab3d9kmn2pqr');
    expect(display).toBe('AB3D-9KMN-2PQR');
    expect(normalizeInviteCode(display)).toBe('ab3d9kmn2pqr');
  });
});

describe('邀请码状态', () => {
  const now = Date.parse('2026-12-14T12:00:00Z');

  it('用过的码优先显示「已使用」，即使也过期了', () => {
    expect(describeInviteState({ usedBy: 'u1', expiresAt: now - 1000 }, now)).toBe('used');
  });

  it('没过期、没用过 = 可用；null 表示永久', () => {
    expect(describeInviteState({ usedBy: null, expiresAt: now + 1000 }, now)).toBe('active');
    expect(describeInviteState({ usedBy: null, expiresAt: null }, now)).toBe('active');
  });

  it('过期时间点正好等于现在也算过期', () => {
    expect(describeInviteState({ usedBy: null, expiresAt: now }, now)).toBe('expired');
  });

  it('到期文案：null 说「永久有效」，有值就带年份', () => {
    expect(formatExpiry(null)).toBe('永久有效');
    expect(formatExpiry(now)).toMatch(/2026/);
  });
});

describe('把服务端的报错翻成人话', () => {
  it('触发器拒了注册时，Supabase 只回一句不含信息的 500', () => {
    const msg = friendlySignUpError('Database error saving new user');
    expect(msg).toContain('邀请码');
    expect(msg).not.toContain('Database error');
  });

  it('邮箱重复、密码太短各有各的说法', () => {
    expect(friendlySignUpError('User already registered')).toContain('登录');
    expect(friendlySignUpError('Password should be at least 6 characters')).toContain('6 位');
  });

  it('认不出来的错误原样返回，不要把真原因藏掉', () => {
    expect(friendlySignUpError('network is unreachable')).toBe('network is unreachable');
  });
});
