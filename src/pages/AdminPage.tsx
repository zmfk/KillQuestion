import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { InviteCode } from '../cloud/types';
import { toErrorMessage } from '../cloud/types';
import {
  describeInviteState,
  formatExpiry,
  formatInviteCode,
} from '../core/invite';
import { useCloud } from '../store/cloud';
import styles from './AdminPage.module.css';

type Gate = 'checking' | 'ok' | 'denied' | 'unsupported' | 'error';

const STATE_LABEL: Record<string, string> = {
  active: '未使用',
  used: '已使用',
  expired: '已过期',
};

/**
 * 邀请码管理。只有管理员看得到内容，但页面本身不做鉴权 ——
 * 真正拦人的是 Supabase 里 invite_codes 的 RLS 和 is_admin()。
 */
export function AdminPage() {
  const configured = useCloud((s) => s.configured);
  const provider = useCloud((s) => s.provider);
  const user = useCloud((s) => s.user);
  const admin = provider?.admin;

  const [gate, setGate] = useState<Gate>('checking');
  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [days, setDays] = useState('7');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!admin) {
      setGate('unsupported');
      return;
    }
    if (!user) {
      setGate('denied');
      return;
    }
    setGate('checking');
    setError(null);
    try {
      const ok = await admin.isAdmin();
      if (!ok) {
        setGate('denied');
        return;
      }
      setInvites(await admin.listInvites());
      setGate('ok');
    } catch (err) {
      setError(toErrorMessage(err));
      setGate('error');
    }
  }, [admin, user]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const create = async () => {
    if (!admin) return;
    const parsed = Number(days);
    if (!Number.isFinite(parsed) || parsed < 0 || !Number.isInteger(parsed)) {
      setError('有效天数要填 0（永久）或正整数');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await admin.createInvite({ days: parsed, note: note.trim() });
      setInvites((prev) => [created, ...prev]);
      setNote('');
      const expireText = created.expiresAt ? `${formatExpiry(created.expiresAt)} 前有效` : '永久有效';
      setNotice(`${formatInviteCode(created.code)} 已生成，${expireText}`);
    } catch (err) {
      setError(toErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (code: string) => {
    const text = formatInviteCode(code);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(code);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      window.prompt('复制这段发给人：', text);
    }
  };

  if (!configured) {
    return (
      <div className={styles.page}>
        <section className={styles.hero}>
          <p className={styles.eyebrow}>邀请码 · 管理员</p>
          <h1 className={styles.title}>没有启用云同步</h1>
          <p className={styles.lead}>
            这套构建是纯本地的，没有云端也就没有邀请码。要启用请看{' '}
            <code>docs/cloud-sync.md</code>。
          </p>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <p className={styles.eyebrow}>邀请码 · 管理员</p>
        <h1 className={styles.title}>发号</h1>
        <p className={styles.lead}>
          这个部署不开放自助注册：别人在注册页要填一个这里生成的码。码一次性，用过就作废。
        </p>
      </section>

      {gate === 'unsupported' && (
        <section className={styles.card}>
          <h2>当前云端不支持邀请码</h2>
          <p className={styles.hint}>
            现在接的是 {provider?.label ?? '未知云端'}。邀请码靠 Supabase 的
            <code>auth.users</code> 触发器把关，LeanCloud 没有对应的位置；那边请用控制台的用户管理。
          </p>
        </section>
      )}

      {gate === 'denied' && (
        <section className={styles.card}>
          <h2>{user ? '你不是管理员' : '先登录'}</h2>
          <p className={styles.hint}>
            {user
              ? '这个账号不在 app_admins 表里，生成不了邀请码。要用管理员身份，先在 Supabase SQL Editor 里把自己插进去（见 docs/cloud-sync.md）。'
              : '邀请码要管理员登录后才能看。'}
          </p>
          {!user && (
            <Link className="btn btnPrimary" to="/account">
              去登录
            </Link>
          )}
        </section>
      )}

      {gate === 'error' && (
        <section className={styles.card}>
          <h2>读取失败</h2>
          <p className={styles.error}>{error}</p>
          <button type="button" className="btn" onClick={() => void reload()}>
            重试
          </button>
        </section>
      )}

      {gate === 'checking' && <p className={styles.hint}>正在确认管理员身份…</p>}

      {gate === 'ok' && (
        <>
          <section className={styles.card}>
            <h2>生成一张</h2>
            <div className={styles.form}>
              <label className={styles.field}>
                <span>有效天数</span>
                <input
                  className="input"
                  type="number"
                  min={0}
                  step={1}
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  placeholder="7"
                />
                <small>0 = 永久有效</small>
              </label>
              <label className={styles.field}>
                <span>备注（给自己看）</span>
                <input
                  className="input"
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如：给张三"
                />
              </label>
              <button type="button" className="btn btnPrimary" disabled={busy} onClick={() => void create()}>
                {busy ? '生成中…' : '生成邀请码'}
              </button>
            </div>
            {notice && <p className={styles.notice}>{notice}</p>}
            {error && <p className={styles.error}>{error}</p>}
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <div>
                <h2>已经发出去的</h2>
                <p className={styles.hint}>最近 {invites.length} 张，最新的在上面。</p>
              </div>
              <button type="button" className="btn" onClick={() => void reload()} disabled={busy}>
                刷新
              </button>
            </div>
            {invites.length === 0 ? (
              <p className={styles.hint}>还没发过。上面生成一张，把码发给对方就行。</p>
            ) : (
              <ul className={styles.list}>
                {invites.map((invite) => {
                  const state = describeInviteState(invite);
                  return (
                    <li key={invite.code} className={styles.row}>
                      <code className={styles.code} data-state={state}>
                        {formatInviteCode(invite.code)}
                      </code>
                      <span className={styles.state}>{STATE_LABEL[state]}</span>
                      <span className={styles.meta}>{formatExpiry(invite.expiresAt)}</span>
                      {invite.note && <span className={styles.meta}>{invite.note}</span>}
                      {state === 'active' && (
                        <button
                          type="button"
                          className={styles.copy}
                          onClick={() => void copy(invite.code)}
                        >
                          {copied === invite.code ? '已复制' : '复制'}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className={styles.card}>
            <h2>别人注册时</h2>
            <ul className={styles.tips}>
              <li>把码用微信/口头给对方，让他去「账号 → 注册」里填。</li>
              <li>码用过一次就绑定那个账号，重复使用会在数据库层被拒。</li>
              <li>发错了就当没发：换个码再发一张，过期的那些会自己失效。</li>
              <li>
                自己都进不来？先确认 <code>public.app_admins</code> 里有你的 user id，然后{' '}
                <Link to="/account">重新登录</Link> 一次（角色是登录时带上的）。
              </li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
