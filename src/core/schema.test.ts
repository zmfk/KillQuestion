import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 邀请码触发器必须挂在 auth.users 的 AFTER INSERT 上。
 *
 * BEFORE INSERT 时新用户行还没写进 auth.users，而触发器里要把 invite_codes.used_by
 * 写成 new.id —— used_by 有外键指向 auth.users(id)，会直接撞外键，导致任何邀请码
 * 都注册失败（1.1.0 前的线上问题）。这里锁住触发器时机，别再被「优化」回去。
 */
const SCHEMA = readFileSync(resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');

describe('Supabase 邀请码触发器', () => {
  it('挂在 auth.users 的 AFTER INSERT 上', () => {
    expect(SCHEMA).toMatch(/create trigger\s+kq_guard_signup\s+after insert on auth\.users/i);
    expect(SCHEMA).not.toMatch(/create trigger\s+kq_guard_signup\s+before insert/i);
  });

  it('占用邀请码时仍然只认未使用且未过期的码', () => {
    expect(SCHEMA).toMatch(/set used_by = new\.id/i);
    expect(SCHEMA).toMatch(/used_by is null/i);
    expect(SCHEMA).toMatch(/expires_at is null or expires_at > now\(\)/i);
  });
});
