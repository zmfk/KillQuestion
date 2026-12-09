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
