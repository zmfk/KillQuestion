import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { CloudAdminApi, CloudProvider, InviteCode } from '../cloud/types';
import { useCloud } from '../store/cloud';
import { AdminPage } from './AdminPage';

/**
 * 管理页只负责「显示」和「调用」：谁能发码由服务端 is_admin() 决定。
 * 所以这里验的是三个门的状态切换，以及生成一张码之后列表会不会跟着长。
 */
const USER = { id: 'u1', email: 'admin@example.com', displayName: 'admin@example.com' };

function fakeProvider(admin?: Partial<CloudAdminApi>): CloudProvider {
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
    admin: {
      isAdmin: vi.fn().mockResolvedValue(true),
      listInvites: vi.fn().mockResolvedValue([]),
      createInvite: vi.fn(),
      ...admin,
    },
  };
}

const INVITE: InviteCode = {
  code: 'ab3d9kmn2pqr',
  createdAt: Date.now(),
  expiresAt: Date.now() + 86_400_000,
  usedBy: null,
  note: '给张三',
};

function renderAdmin() {
  return render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>,
  );
}

describe('邀请码管理页', () => {
  beforeEach(() => {
    useCloud.setState({
      initialized: true,
      configured: true,
      provider: null,
      user: null,
      loading: false,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });
  });

  afterEach(cleanup);

  it('没登录：先让人去登录，不泄露任何东西', async () => {
    useCloud.setState({ provider: fakeProvider() });
    renderAdmin();
    expect(await screen.findByText('先登录')).toBeTruthy();
    expect(screen.queryByText('生成邀请码')).toBeNull();
  });

  it('登录了但不是管理员：说清楚是权限问题，不是网断了', async () => {
    useCloud.setState({
      provider: fakeProvider({ isAdmin: vi.fn().mockResolvedValue(false) }),
      user: USER,
    });
    renderAdmin();
    expect(await screen.findByText('你不是管理员')).toBeTruthy();
    expect(screen.queryByText('生成邀请码')).toBeNull();
  });

  it('管理员：生成一张码之后，列表里立刻出现带短横线的展示形态', async () => {
    const createInvite = vi.fn().mockResolvedValue(INVITE);
    useCloud.setState({
      provider: fakeProvider({ createInvite }),
      user: USER,
    });
    renderAdmin();

    const button = await screen.findByRole('button', { name: '生成邀请码' });
    await userEvent.click(button);

    await waitFor(() => expect(createInvite).toHaveBeenCalledTimes(1));
    expect(createInvite).toHaveBeenCalledWith({ days: 7, note: '' });
    expect(await screen.findByText('AB3D-9KMN-2PQR')).toBeTruthy();
  });

  it('云端换成 LeanCloud 时说清楚那儿不支持邀请码', async () => {
    const leancloud = fakeProvider();
    delete leancloud.admin;
    useCloud.setState({ provider: { ...leancloud, id: 'leancloud', label: 'LeanCloud' }, user: USER });
    renderAdmin();
    expect(await screen.findByText('当前云端不支持邀请码')).toBeTruthy();
  });
});
