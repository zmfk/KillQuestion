# 云同步（可选）

这个项目默认是**本地优先**的：题库、答题记录都在 `localStorage`，不登录也能用。

云同步只做一件事：把当前本地状态打包成一份 **KillQuestion 备份**（题库 + 进度 + 收藏 + 重点调整 + 未完成会话），压缩后存到云端；换设备登录后下载或合并。

它不改变题库解析、判分、刷题逻辑，也不要求后端常驻服务器。

> 分支约定：`feat/cloud-core` 是共享实现（两套适配器都在里面）；`feat/cloud-leancloud` 和 `feat/cloud-supabase` 只是默认 `.env.example` 不同的部署预设，避免共享代码分叉。

## 支持的两家

| Provider | 适合 | 账号 | 数据 |
|---|---|---|---|
| `leancloud` | 国内访问优先、小范围使用 | 邮箱/用户名 + 密码 | LeanCloud Class `KQSnapshot` |
| `supabase` | 公开产品、全球用户、标准 SQL | 邮箱 + 密码 | Postgres 表 `kq_snapshots` |

`VITE_CLOUD_PROVIDER=none` 或 key 没配齐时，账号页会显示配置说明，应用继续纯本地运行。

## 环境变量

复制 `.env.example` 为 `.env.local`：

```bash
# LeanCloud
VITE_CLOUD_PROVIDER=leancloud
VITE_LEANCLOUD_APP_ID=你的AppID
VITE_LEANCLOUD_APP_KEY=你的AppKey
VITE_LEANCLOUD_SERVER_URL=https://api.leancloud.cn

# 或 Supabase
VITE_CLOUD_PROVIDER=supabase
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=你的anonKey
```

> 前端只能放 `anon key` / `AppKey`，**绝不能**把 Supabase `service_role` 或 LeanCloud `MasterKey` 放进 `VITE_*`。

## 构建两个站点

Vite 支持按 mode 读取 `.env.<mode>`：

```bash
# .env.leancloud
VITE_CLOUD_PROVIDER=leancloud
...

# .env.supabase
VITE_CLOUD_PROVIDER=supabase
...

npm run build -- --mode leancloud
npm run build -- --mode supabase
```

两个 `dist` 分别部署到 `lc.example.com` / `sb.example.com` 即可。Cloudflare Pages / Vercel / Netlify 都可以，环境变量在平台面板里配。

## Supabase 初始化

在 Supabase SQL Editor 执行 `supabase/schema.sql`（和下面这段等价）：

```sql
create table if not exists public.kq_snapshots (
  user_id uuid primary key references auth.users(id) on delete cascade,
  payload text not null,
  updated_at bigint not null,
  device text not null default '',
  created_at timestamptz not null default now()
);

alter table public.kq_snapshots enable row level security;

create policy "kq_snapshots_select_own"
  on public.kq_snapshots for select
  using (auth.uid() = user_id);

create policy "kq_snapshots_insert_own"
  on public.kq_snapshots for insert
  with check (auth.uid() = user_id);

create policy "kq_snapshots_update_own"
  on public.kq_snapshots for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "kq_snapshots_delete_own"
  on public.kq_snapshots for delete
  using (auth.uid() = user_id);

grant select, insert, update, delete on public.kq_snapshots to authenticated;
```

然后：

1. Authentication → Providers → Email 开启；
2. 测试阶段可以在 Authentication → Settings 关闭 “Confirm email”，否则注册后要先点邮件；
3. 如果要公开使用，配置自定义 SMTP，避免 Supabase 默认邮件额度/送达率问题。

## LeanCloud 初始化

1. 创建应用，拿到 **AppID / AppKey / ServerURL**；
2. 数据存储 → 新建 Class `KQSnapshot`；
3. 字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `owner` | Pointer → `_User` | 归属用户 |
| `payload` | String | `kq1:` + base64(gzip(备份 JSON)) |
| `clientUpdatedAt` | Number | 客户端毫秒时间戳 |
| `device` | String | 手机 / 电脑 |

4. 安全 →  Web 安全域名里加上你的前端域名；
5. 如果 Class 权限是 “仅创建者可读写”，客户端 ACL 也会再限制一次；
6. LeanCloud 单个 `AV.Object` 建议不超过 128KB，所以 payload 做了 gzip + base64；超过 120KB 会在上传时给出错误，提示先导出 JSON。

## 同步语义

- **登录自动同步**（默认开启）：登录或恢复会话后，拉取云端快照；
  - 云端没有备份：本机有数据就自动上传；
  - 本机没有数据：自动下载云端备份；
  - 两边都有：自动 `merge`，再回传合并后的快照；
  - 两边题库标题不同：跳过自动合并，提示手动选择，避免直接覆盖题库；
- **上传本机到云端**：用当前本地状态覆盖云端快照；
- **合并云端到本机**：复用 `importBackup(..., { mode: 'merge' })`，同一题的对错次数取较大值（不相加，否则每次登录同步都会翻倍）、`lastCorrect` 跟更晚的那次作答走，题库以云端为准；
- **用云端覆盖本机**：复用 `importBackup(..., { mode: 'replace' })`；
- **自动上传**：默认开启。答题/导入变化 3 秒后自动上传一次；可在账号页关闭；
- 没有做实时双向同步：两端同时改同一份数据时，以最后一次上传为准。换设备时建议先登录等自动合并，或手动“合并”，不要直接覆盖。

## 安全与限制

- Supabase 用 RLS 保证用户只能读写自己的行；LeanCloud 用 ACL + Class 权限；
- 免费额度会限流/暂停（Supabase 免费项目 1 周不活跃会暂停；LeanCloud 开发版 3 万 API/天、3 并发）；
- 免费版没有可靠自动备份，重要数据仍要定期“导出备份”；
- 不要把题库/答题数据发给不可信第三方；公开运营时补隐私政策和账号删除入口。
