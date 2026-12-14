import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CloudAdminApi, CloudProvider } from '../cloud/types';
import { useCloud } from '../store/cloud';
import { useQuiz } from '../store/quiz';
import { AccountPage } from './AccountPage';

/**
 * 管理员登录后就再也找不到入口 —— 原来只在「未登录」那张卡里放了个链接，
 * 一登录那块就整段被替换掉了。这里锁住：只有 isAdmin 为 true 才出现「邀请码管理」。
 */
const USER = { id: 'u1', email: 'admin@example.com', displayName: 'admin@example.com' };

function fakeProvider(admin?: CloudAdminApi): CloudProvider {
  return {
    id: 'supabase',
    label: 'Supabase',
    configured: true,
    capabilities: { email: true, phone: false, oauth: [] },
    getCurrentUser: vi.fn().mockResolvedValue(USER),
    onAuthChange: vi.fn(() => () => undefined),
    signIn: vi.fn().mockResolvedValue(USER),
    signUp: vi.fn().mockResolvedValue(USER),
    signOut: vi.fn().mockResolvedValue(undefined),
    loadSnapshot: vi.fn().mockResolvedValue(null),
    saveSnapshot: vi.fn().mockResolvedValue(undefined),
    ...(admin ? { admin } : {}),
  };
}

const ADMIN: CloudAdminApi = {
  isAdmin: vi.fn().mockResolvedValue(true),
  listInvites: vi.fn().mockResolvedValue([]),
  createInvite: vi.fn(),
};

function setup(isAdmin: boolean | null) {
  useCloud.setState({
    initialized: true,
    configured: true,
    provider: fakeProvider(ADMIN),
    user: USER,
    isAdmin,
    loading: false,
    busy: false,
    error: null,
    notice: null,
    remote: null,
    remoteLoaded: false,
    lastSyncAt: null,
  });
  useQuiz.setState({
    index: null,
    progress: {
      records: {},
      stars: [],
      keyOverrides: {},
      session: null,
      finishedSessions: 0,
      lastStudyAt: null,
    },
    session: null,
  });
}

function renderAccount() {
  return render(
    <MemoryRouter>
      <AccountPage />
    </MemoryRouter>,
  );
}

describe('账号页的管理员入口', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  it('管理员登录后能看到「邀请码管理」，不用手改地址', () => {
    setup(true);
    renderAccount();
    expect(screen.getByRole('link', { name: '邀请码管理' })).toBeTruthy();
  });

  it('普通用户看不到这个入口', () => {
    setup(false);
    renderAccount();
    expect(screen.queryByRole('link', { name: '邀请码管理' })).toBeNull();
  });

  it('身份还没查出来（null）时不显示，避免闪一下又消失', () => {
    setup(null);
    renderAccount();
    expect(screen.queryByRole('link', { name: '邀请码管理' })).toBeNull();
  });
});
