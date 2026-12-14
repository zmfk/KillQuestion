import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { checkForUpdate, type UpdateStatus } from '../core/update';
import styles from './UpdateNotice.module.css';

/** 自动检查只在安卓端做，每天最多一次，别把匿名 GitHub 接口的 60 次/小时刷光 */
const AUTO_CHECK_INTERVAL = 24 * 60 * 60 * 1000;
const AUTO_CHECK_KEY = 'killquestion.update.lastCheck.v1';

function autoCheckDue(now = Date.now()): boolean {
  try {
    const last = Number(localStorage.getItem(AUTO_CHECK_KEY) ?? '0');
    return !Number.isFinite(last) || now - last >= AUTO_CHECK_INTERVAL;
  } catch {
    return true;
  }
}

function markChecked(now = Date.now()): void {
  try {
    localStorage.setItem(AUTO_CHECK_KEY, String(now));
  } catch {
    // 存不下就算了，大不了下次启动再查一遍
  }
}

/**
 * 页脚里的版本号 + 「检查更新」，以及发现新版本时的提示条。
 * 不自动下载、不静默安装：安卓上给一个 APK 下载链接，网页版提示刷新。
 */
export function UpdateNotice({ currentVersion }: { currentVersion: string }) {
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const mounted = useRef(true);
  const autoRan = useRef(false);
  const native = Capacitor.isNativePlatform();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const runCheck = useCallback(
    async (silent: boolean) => {
      setChecking(true);
      if (!silent) {
        setMessage(null);
        setStatus(null);
        setDismissed(false);
      }
      try {
        const next = await checkForUpdate(currentVersion);
        if (!mounted.current) return;
        setStatus(next);
        setDismissed(false);
        markChecked();
      } catch (err) {
        if (!mounted.current) return;
        // 启动时静默检查失败不打扰人（没网、限流都算），手动点才把原因说出来
        if (silent) return;
        setMessage(err instanceof Error ? err.message : String(err));
      } finally {
        if (mounted.current) setChecking(false);
      }
    },
    [currentVersion],
  );

  useEffect(() => {
    if (autoRan.current) return;
    autoRan.current = true;
    if (!native || !autoCheckDue()) return;
    void runCheck(true);
  }, [native, runCheck]);

  const hasUpdate = status?.hasUpdate === true;

  return (
    <>
      {hasUpdate && !dismissed && status && (
        <div className={styles.banner} role="status">
          <span>
            发现新版本 <strong>v{status.latest.version}</strong>
            {native ? '，下载安装包覆盖安装即可，数据不会丢' : `，当前网页是 v${currentVersion}，刷新页面即可`}
          </span>
          <span className={styles.bannerActions}>
            {native ? (
              <a
                className={styles.download}
                href={status.latest.apkUrl ?? status.latest.releaseUrl}
                target="_blank"
                rel="noreferrer"
              >
                {status.latest.apkUrl ? '下载 APK' : '打开 Release'}
              </a>
            ) : (
              <button
                type="button"
                className={styles.linkBtn}
                onClick={() => window.location.reload()}
              >
                刷新页面
              </button>
            )}
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => setDismissed(true)}
            >
              稍后
            </button>
          </span>
        </div>
      )}
      <div className={styles.row}>
        <span>KillQuestion v{currentVersion}</span>
        <span aria-hidden="true">·</span>
        <button
          type="button"
          className={styles.linkBtn}
          onClick={() => void runCheck(false)}
          disabled={checking}
        >
          {checking ? '正在检查…' : '检查更新'}
        </button>
        {!checking && status && !hasUpdate && <span>已是最新版本</span>}
        {message && (
          <span className={styles.error} role="alert">
            {message}
          </span>
        )}
      </div>
    </>
  );
}
