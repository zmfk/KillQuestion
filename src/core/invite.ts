/**
 * 邀请码：注册闸门的客户端工具函数。
 *
 * 真正的闸门在服务端 —— `auth.users` 上的 AFTER INSERT 触发器核对
 * `raw_user_meta_data->>'invite'` 是否对应一张未使用的邀请码（见 supabase/schema.sql）。
 * 前端只负责：生成码（管理员）、把码带给 signUp、把服务端那句 "Database error saving
 * new user" 翻译成人话。纯函数，便于单测。
 */

/**
 * 去掉容易看错的字符（0/O、1/I/l），只留 31 个：8 个数字 + 23 个小写字母。
 * 邀请码会被人手抄/微信转述，少一种是少一次「我明明输对了」。
 */
export const INVITE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

/** 邀请码正文字数（不含分隔符） */
export const INVITE_LENGTH = 12;

/** 输入框里的码最长认到这里为止，防止有人粘一篇文章进来 */
const MAX_INPUT_LENGTH = 64;

/** 31 能整除的上界，用来做无偏的拒绝采样 */
const SAMPLING_CEIL = Math.floor(256 / INVITE_ALPHABET.length) * INVITE_ALPHABET.length;

function randomBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.getRandomValues === 'function') {
    webCrypto.getRandomValues(bytes);
    return bytes;
  }
  // jsdom / 老环境兜底：只影响管理员生成码的场景，不是加密用途
  for (let i = 0; i < size; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return bytes;
}

/**
 * 生成邀请码正文（小写字母 + 数字，无分隔符）。
 * `length` 只给测试用；生产固定 INVITE_LENGTH。
 */
export function generateInviteCode(length = INVITE_LENGTH): string {
  const size = Math.max(4, Math.trunc(length));
  const chars: string[] = [];
  // 一次多取一点，够不够再补，避免死循环
  while (chars.length < size) {
    const batch = randomBytes(size * 2);
    for (const byte of batch) {
      if (byte >= SAMPLING_CEIL) continue;
      chars.push(INVITE_ALPHABET[byte % INVITE_ALPHABET.length]);
      if (chars.length === size) break;
    }
  }
  return chars.join('');
}

/**
 * 把用户输入的码规整成存库时的形态：去掉空格、短横线、全角符号，统一小写。
 * 服务端触发器也用同样的规则（upper → 只留字母数字 → lower），两边必须一致。
 */
export function normalizeInviteCode(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, MAX_INPUT_LENGTH);
}

/** 看起来像个码（长度门槛），只用于前端校验，不用于鉴权 */
export function isLikelyInviteCode(raw: string | null | undefined): boolean {
  return normalizeInviteCode(raw).length >= 8;
}

/** 方便人念/抄的展示形态：每 4 位一组，全大写 */
export function formatInviteCode(code: string): string {
  const body = normalizeInviteCode(code).toUpperCase();
  return body.replace(/(.{4})(?=.)/g, '$1-');
}

export type InviteState = 'active' | 'used' | 'expired';

/** 一张码现在是什么状态；`usedBy` 优先于过期判断（用过的码不该再被当成「过期」展示） */
export function describeInviteState(
  invite: { usedBy: string | null; expiresAt: number | null },
  now = Date.now(),
): InviteState {
  if (invite.usedBy) return 'used';
  if (invite.expiresAt !== null && invite.expiresAt <= now) return 'expired';
  return 'active';
}

/** 到期时间的展示文案；null 表示永久有效 */
export function formatExpiry(expiresAt: number | null): string {
  if (!expiresAt) return '永久有效';
  return new Date(expiresAt).toLocaleString('zh-CN', { hour12: false });
}

/**
 * Supabase 把触发器抛的异常包成一句没有信息量的 "Database error saving new user"，
 * 用户看到这句只会以为是自己密码有问题。这里翻译成能指导操作的文案。
 */
export function friendlySignUpError(message: string): string {
  const text = message.trim();
  if (/database error saving new user|unexpected_failure|500/i.test(text)) {
    return '注册被拒绝：邀请码无效、已用过或已过期。如果确认没用过，请联系管理员查看 Supabase Auth 日志。';
  }
  if (/already registered|already exists|用户已存在/i.test(text)) {
    return '这个邮箱已经注册过了，直接切到「登录」就好。';
  }
  if (/password.*(least|short|长度)/i.test(text)) {
    return '密码太短，至少要 6 位。';
  }
  return text;
}
