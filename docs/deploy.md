# 部署（手机 + 电脑同账号）

应用是 HashRouter + 相对路径，`dist/` 可以直接放 GitHub Pages、Cloudflare Pages、Vercel、Netlify 等静态托管。

云同步的 key 是 **Publishable / anon key**，可以出现在构建产物里；**Secret / service_role 永远不要放进前端**。

## 方式一：GitHub Pages（仓库已有 workflow）

`.github/workflows/pages.yml` 已经会在 push `main` 时跑测试、构建并发布 Pages。

### 1. 配仓库变量（可选）

workflow 已经内置了当前 Supabase 项目的 **publishable** 配置作为兜底，所以不配变量也能直接构建出可登录的 Pages。

如果要换项目或切 LeanCloud，再到 GitHub 仓库 → **Settings → Secrets and variables → Actions → Variables** 覆盖：

| 变量 | 值 |
|---|---|
| `VITE_CLOUD_PROVIDER` | `supabase` 或 `leancloud` |
| `VITE_SUPABASE_URL` | `https://xxxx.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `sb_publishable_...` / anon key |
| `VITE_LEANCLOUD_APP_ID` | LeanCloud AppID（用 LeanCloud 时填） |
| `VITE_LEANCLOUD_APP_KEY` | LeanCloud AppKey |
| `VITE_LEANCLOUD_SERVER_URL` | LeanCloud ServerURL |

没配时用内置 Supabase 配置；配了以仓库变量为准。

### 2. 发布

把分支合到 `main` 并 push，或者手动跑 **Actions → Deploy to GitHub Pages → Run workflow**。

构建产物在 Pages 地址下，形如：

```text
https://你的用户名.github.io/KillQuestion/
```

### 3. 配 Supabase 回跳地址

Supabase → **Authentication → URL Configuration**：

- **Site URL**：`https://你的用户名.github.io/KillQuestion/`
- **Redirect URLs**：加上同一个地址，必要时加 `/**`

HashRouter 的账号页是 `#/account`，Supabase 只关心站点根地址，hash 由前端自己处理。

## 方式二：Cloudflare Pages

1. Cloudflare Dashboard → **Workers & Pages → Create → Pages → Connect to Git**
2. 选仓库，Build command：`npm run build`
3. Build output directory：`dist`
4. 环境变量：
   - `VITE_CLOUD_PROVIDER=supabase`
   - `VITE_SUPABASE_URL=...`
   - `VITE_SUPABASE_ANON_KEY=...`
5. 部署完成后拿到 `https://xxx.pages.dev`
6. 把这个域名加到 Supabase 的 **Site URL / Redirect URLs**

Cloudflare Pages 免费、HTTPS、全球 CDN；国内访问通常比 GitHub Pages 稳一些，但仍建议实测。

## 手机上安装成 App

部署后：

- iPhone Safari → 分享 → **添加到主屏幕**
- Android Chrome → 菜单 → **安装应用 / 添加到主屏幕**

之后从桌面图标打开就是全屏 PWA，账号登录和云端同步与电脑端一致。

## 上线前检查

- 只能把 **publishable / anon key** 放进 `VITE_*`；
- Supabase 的 `kq_snapshots` 已建表，RLS 策略已执行；
- Authentication → Email 已开启；正式环境建议配置自定义 SMTP，并重新打开 Confirm email；
- 账号页能登录、自动合并、上传；
- 手机和电脑各登录一次，确认数据能回来；
- 免费额度限制已了解（Supabase 免费项目 1 周不活跃会暂停；LeanCloud 开发版 3 万 API/天）。
