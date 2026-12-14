import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useCloud } from '../store/cloud';
import { UpdateNotice } from './UpdateNotice';
import styles from './Layout.module.css';

const NAV = [
  { to: '/', label: '首页' },
  { to: '/topics', label: '考点' },
  { to: '/library', label: '题库' },
  { to: '/recite', label: '背题' },
  { to: '/import', label: '导入' },
  { to: '/account', label: '账号' },
];

/** 管理员才多出来的那一项；不是管理员时导航跟以前一模一样 */
const ADMIN_NAV = { to: '/admin', label: '发号' };

function getTheme(): 'light' | 'dark' {
  const saved = localStorage.getItem('killquestion.theme');
  if (saved === 'dark' || saved === 'light') return saved;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function Layout() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const isAdmin = useCloud((s) => s.isAdmin);
  const nav = isAdmin ? [...NAV, ADMIN_NAV] : NAV;
  const location = useLocation();

  useEffect(() => {
    const t = getTheme();
    setTheme(t);
    document.documentElement.dataset.theme = t;
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    localStorage.setItem('killquestion.theme', next);
  };

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <div className={styles.inner}>
          <Link to="/" className={styles.brand}>
            <span className={styles.mark}>KQ</span>
            <span className={styles.brandText}>
              <strong>KillQuestion</strong>
              <small>本地优先 · 题库刷题</small>
            </span>
          </Link>
          <nav className={styles.nav}>
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) => `${styles.navItem} ${isActive ? styles.navActive : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <button type="button" className={styles.themeBtn} onClick={toggleTheme} aria-label="切换主题">
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>
      <main className={styles.main}>
        <Outlet />
      </main>
      <footer className={styles.footer}>
        <span>本地优先 · 可登录同步 · 断网也能刷</span>
        <UpdateNotice currentVersion={__APP_VERSION__} />
      </footer>
    </div>
  );
}
