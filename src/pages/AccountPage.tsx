import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { summarizeProgress } from '../core/backup';
import { isLikelyInviteCode, normalizeInviteCode } from '../core/invite';
import { useCloud } from '../store/cloud';
import { useQuiz } from '../store/quiz';
import styles from './AccountPage.module.css';

type Mode = 'login' | 'register';

function formatTime(value: number | null): string {
  if (!value) return '还没有同步过';
  return new Date(value).toLocaleString('zh-CN', { hour12: false });
}

export function AccountPage() {
  const configured = useCloud((s) => s.configured);
  const initialized = useCloud((s) => s.initialized);
  const provider = useCloud((s) => s.provider);
  const user = useCloud((s) => s.user);
  const isAdmin = useCloud((s) => s.isAdmin);
  const loading = useCloud((s) => s.loading);
  const busy = useCloud((s) => s.busy);
  const error = useCloud((s) => s.error);
  const notice = useCloud((s) => s.notice);
  const remote = useCloud((s) => s.remote);
  const remoteLoaded = useCloud((s) => s.remoteLoaded);
  const lastSyncAt = useCloud((s) => s.lastSyncAt);
  const autoSync = useCloud((s) => s.autoSync);
  const signIn = useCloud((s) => s.signIn);
  const signUp = useCloud((s) => s.signUp);
  const signOut = useCloud((s) => s.signOut);
  const refreshRemote = useCloud((s) => s.refreshRemote);
  const upload = useCloud((s) => s.upload);
  const download = useCloud((s) => s.download);
  const setAutoSync = useCloud((s) => s.setAutoSync);
  const clearMessage = useCloud((s) => s.clearMessage);

  const index = useQuiz((s) => s.index);
  const progress = useQuiz((s) => s.progress);
  const localStats = useMemo(
    () => summarizeProgress(progress, index?.questions.length ?? 0),
    [progress, index],
  );

  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [invite, setInvite] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  // Supabase 这套可以挂注册闸门（邀请码）；LeanCloud 没有对应的服务端钩子
  const needsInvite = provider?.id === 'supabase';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    if (!email.trim()) {
      setFormError('请填邮箱');
      return;
    }
    if (password.length < 6) {
      setFormError('密码至少 6 位');
      return;
    }
    if (mode === 'register' && needsInvite && !isLikelyInviteCode(invite)) {
      setFormError('邀请码不对：是个 12 位的字母数字串，找发码的人要一个');
      return;
    }
    if (mode === 'login') await signIn(email, password);
    else await signUp(email, password, normalizeInviteCode(invite));
  };

  const doDownload = async (nextMode: 'replace' | 'merge') => {
    const text =
      nextMode === 'replace'
        ? '云端备份会覆盖本机题库和答题记录，确定继续？'
        : '把云端答题记录合并到本机？同题次数取较大值（不会翻倍），题库以云端为准。';
    if (!window.confirm(text)) return;
    try {
      await download(nextMode);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!initialized) {
    return (
      <div className={styles.page}>
        <section className={styles.hero}>
          <p className={styles.eyebrow}>云同步 · 可选</p>
          <h1 className={styles.title}>账号登录</h1>
          <p className={styles.lead}>正在检查云端配置…</p>
        </section>
      </div>
    );
  }

  if (!configured) {
    return (
      <div className={styles.page}>
        <section className={styles.hero}>
          <p className={styles.eyebrow}>云同步 · 可选</p>
          <h1 className={styles.title}>账号登录</h1>
          <p className={styles.lead}>
            当前构建没有配置云端服务，应用仍然可以纯本地使用。要启用手机/电脑同账号同步，先在环境变量里选择
            LeanCloud 或 Supabase。
          </p>
        </section>
        <section className={styles.card}>
          <h2>怎么启用</h2>
          <p className={styles.hint}>
            复制 <code>.env.example</code> 为 <code>.env.local</code>，填入对应服务的 key，然后重新构建。
          </p>
          <pre className={styles.code}>{`# LeanCloud
VITE_CLOUD_PROVIDER=leancloud
VITE_LEANCLOUD_APP_ID=...
VITE_LEANCLOUD_APP_KEY=...
VITE_LEANCLOUD_SERVER_URL=https://api.leancloud.cn

# 或 Supabase
VITE_CLOUD_PROVIDER=supabase
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...`}</pre>
          <p className={styles.hint}>
            完整建表和初始化步骤见仓库的 <code>docs/cloud-sync.md</code>。
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>云同步 · {provider?.label ?? '未配置'}</p>
        <h1 className={styles.title}>账号与同步</h1>
        <p className={styles.lead}>
          登录后自动把本机题库和答题记录与云端合并，手机和电脑用同一个账号就能接着刷。
          不登录也能继续用，数据仍然只在本机。
        </p>
      </section>

      {error && (
        <div className={styles.error} role="alert">
          {error}
          <button type="button" className={styles.linkBtn} onClick={clearMessage}>
            知道了
          </button>
        </div>
      )}
      {notice && (
        <div className={styles.notice} role="status">
          {notice}
          <button type="button" className={styles.linkBtn} onClick={clearMessage}>
            知道了
          </button>
        </div>
      )}

      {!user ? (
        <section className={styles.card}>
          {loading ? (
            <p className={styles.hint}>正在检查登录状态…</p>
          ) : (
            <>
              <div className={styles.tabs}>
                <button
                  type="button"
                  className={mode === 'login' ? styles.tabActive : styles.tab}
                  onClick={() => setMode('login')}
                >
                  登录
                </button>
                <button
                  type="button"
                  className={mode === 'register' ? styles.tabActive : styles.tab}
                  onClick={() => setMode('register')}
                >
                  注册
                </button>
              </div>
              <form className={styles.form} onSubmit={submit}>
                <label className={styles.field}>
                  <span>邮箱</span>
                  <input
                    className="input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
                <label className={styles.field}>
                  <span>密码</span>
                  <input
                    className="input"
                    type="password"
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="至少 6 位"
                  />
                </label>
                {mode === 'register' && needsInvite && (
                  <label className={styles.field}>
                    <span>邀请码</span>
                    <input
                      className="input"
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={invite}
                      onChange={(e) => setInvite(e.target.value)}
                      placeholder="12 位，例如 ab3d-9kmn-2pqr"
                    />
                  </label>
                )}
                {formError && <p className={styles.formError}>{formError}</p>}
                <button type="submit" className="btn btnPrimary" disabled={busy}>
                  {busy ? '请稍候…' : mode === 'login' ? '登录' : '注册'}
                </button>
              </form>
              <p className={styles.hint}>
                {provider?.id === 'supabase'
                  ? '这套部署是邀请制：注册要填管理员发的邀请码，没有码就找发码的人。开了邮箱验证时还要先点邮件里的链接。'
                  : 'LeanCloud 的用户系统自带邮箱/用户名登录；如果控制台开了邮箱验证，需要先验证。'}
              </p>
              {provider?.id === 'supabase' && (
                <p className={styles.hint}>
                  你是管理员？<Link to="/admin">生成/查看邀请码</Link>
                </p>
              )}
            </>
          )}
        </section>
      ) : (
        <>
          <section className={styles.card}>
            <div className={styles.userRow}>
              <div>
                <p className={styles.small}>已登录</p>
                <h2 className={styles.userEmail}>{user.displayName || user.email}</h2>
                <p className={styles.hint}>
                  {provider?.label} · 用户 ID {user.id.slice(0, 8)}…
                </p>
              </div>
              <button type="button" className="btn" onClick={() => void signOut()} disabled={busy}>
                退出登录
              </button>
            </div>
            <div className={styles.stats}>
              <div>
                <strong>{localStats.questionCount}</strong>
                <span>本机题数</span>
              </div>
              <div>
                <strong>{localStats.answered}</strong>
                <span>已答题数</span>
              </div>
              <div>
                <strong>{localStats.stars}</strong>
                <span>收藏</span>
              </div>
              <div>
                <strong>{lastSyncAt ? formatTime(lastSyncAt) : '—'}</strong>
                <span>上次同步</span>
              </div>
            </div>
          </section>

          {isAdmin && (
            <section className={styles.card}>
              <div className={styles.cardHead}>
                <div>
                  <h2>管理员</h2>
                  <p className={styles.hint}>
                    这个部署是邀请制：别人注册要填你发出的码，一张码用一次就作废。
                  </p>
                </div>
                <Link className="btn btnPrimary" to="/admin">
                  邀请码管理
                </Link>
              </div>
            </section>
          )}

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>云端备份</h2>
                <p className={styles.hint}>
                  {remoteLoaded
                    ? remote
                      ? `云端有一份 ${formatTime(remote.updatedAt)} 的备份（来自${remote.device}）`
                      : '云端还没有备份'
                    : '正在读取云端…'}
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => void refreshRemote()}
                disabled={busy}
              >
                刷新云端
              </button>
            </div>

            <div className={styles.actions}>
              <button type="button" className="btn btnPrimary" disabled={busy} onClick={() => void upload()}>
                上传本机到云端
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !remote}
                onClick={() => void doDownload('merge')}
              >
                合并云端到本机
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || !remote}
                onClick={() => void doDownload('replace')}
              >
                用云端覆盖本机
              </button>
            </div>

            <label className={styles.switch}>
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(e) => setAutoSync(e.target.checked)}
              />
              <span>
                自动同步
                <small>
                  登录时自动合并云端记录，答题/导入变化 3 秒后自动上传；多设备同时改同一份数据时仍建议手动合并。
                </small>
              </span>
            </label>
          </section>

          <section className={styles.card}>
            <h2>同步建议</h2>
            <ul className={styles.list}>
              <li>换设备：先登录，再点「合并云端到本机」；本地已有进度就选合并，不要直接覆盖。</li>
              <li>备考期间：每天练完点一次「上传本机到云端」，比自动上传更可控。</li>
              <li>不要在两端同时改同一份题库；题库以最后一次上传为准。</li>
              <li>免费额度不是永久无限，重要数据仍建议定期「导出备份」。</li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
