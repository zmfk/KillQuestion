-- KillQuestion 云同步：Supabase 建表 + RLS
-- 在 Supabase Dashboard -> SQL Editor 整段执行。
-- 不要用 service_role / secret key 建表；SQL Editor 本身就是管理员权限。

create table if not exists public.kq_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload text not null,
  updated_at bigint not null,
  device text not null default '',
  created_at timestamptz not null default now()
);

alter table public.kq_snapshots enable row level security;

drop policy if exists "kq_snapshots_select_own" on public.kq_snapshots;
create policy "kq_snapshots_select_own"
  on public.kq_snapshots for select
  using (auth.uid() = user_id);

drop policy if exists "kq_snapshots_insert_own" on public.kq_snapshots;
create policy "kq_snapshots_insert_own"
  on public.kq_snapshots for insert
  with check (auth.uid() = user_id);

drop policy if exists "kq_snapshots_update_own" on public.kq_snapshots;
create policy "kq_snapshots_update_own"
  on public.kq_snapshots for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "kq_snapshots_delete_own" on public.kq_snapshots;
create policy "kq_snapshots_delete_own"
  on public.kq_snapshots for delete
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.kq_snapshots to authenticated;

-- ============================================================================
-- 邀请制注册（可选）：管理员发码，别人自己注册。
-- 下面这段是可选的：不需要「只有被批准的人才能注册」就整段跳过，行为跟以前一样。
--
-- 执行顺序很重要，别把管理员自己关在门外：
--   1. 先照常注册一个自己用的账号（或用 Dashboard → Authentication → Add user 建）；
--   2. 执行这段 SQL；
--   3. 用最后那条 insert 把 1 的账号写进 app_admins；
--   4. 之后所有新注册都必须带邀请码（触发器在 auth.users 的 INSERT 上生效）。
-- ============================================================================

-- 谁是管理员。故意不建任何 policy：anon / authenticated 都读写不了，
-- 只有 SQL Editor 与 service_role 能动；客户端只通过 is_admin() 问一句「我是不是」。
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.app_admins enable row level security;

create or replace function public.is_admin() returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

-- 邀请码：一次性、可过期。code 存规整后的形态（小写字母+数字）。
create table if not exists public.invite_codes (
  code text primary key,
  created_by uuid references auth.users(id) on delete set null,
  used_by uuid references auth.users(id) on delete set null,
  note text not null default '',
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists invite_codes_created_at_idx
  on public.invite_codes (created_at desc);

alter table public.invite_codes enable row level security;

drop policy if exists "invite_admin_all" on public.invite_codes;
create policy "invite_admin_all"
  on public.invite_codes for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

grant select, insert, update, delete on public.invite_codes to authenticated;

-- 注册闸门：没有有效邀请码，auth.users 的 INSERT 直接失败。
-- 只在 INSERT 上挂，不拦 UPDATE —— 否则改邮箱、刷新 token 都会炸。
--
-- 必须是 AFTER INSERT，不能是 BEFORE INSERT：触发器里要把 used_by 写成 new.id，
-- 而 used_by 有外键指向 auth.users(id)。BEFORE INSERT 时新用户行还没写进 auth.users，
-- 这条 UPDATE 会在语句结束时撞外键，整个注册事务回滚；GoTrue 只回一句 500
-- “Database error saving new user”，前端翻成「邀请码无效」，库里那张码看起来还没用过。
-- 挂到 AFTER INSERT 后用户行已经存在，占用邀请码成功才提交；占不到就 raise，
-- 整个注册事务（连同刚插入的用户）一起回滚，码仍然是未使用状态。
create or replace function public.kq_guard_signup() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- 用 Admin API（service_role）建的号可以显式打标跳过，方便后台批量开号
  if coalesce((new.raw_app_meta_data->>'admin_created')::boolean, false) then
    return new;
  end if;

  update public.invite_codes
     set used_by = new.id
   where code = lower(regexp_replace(coalesce(new.raw_user_meta_data->>'invite', ''), '[^A-Za-z0-9]', '', 'g'))
     and used_by is null
     and (expires_at is null or expires_at > now());

  if not found then
    raise exception '需要邀请码：这个应用不开放自助注册' using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists kq_guard_signup on auth.users;
create trigger kq_guard_signup
  after insert on auth.users
  for each row execute function public.kq_guard_signup();

-- 把某个账号设成管理员（改邮箱后执行一次；没有就先去注册/在 Dashboard 建）
-- insert into public.app_admins (user_id)
-- select id from auth.users where email = 'you@example.com'
-- on conflict (user_id) do nothing;

