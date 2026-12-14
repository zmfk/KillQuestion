import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudProvider, CloudSnapshot, CloudUser } from '../cloud/types';
import { useCloud } from './cloud';
import { useQuiz } from './quiz';

const snapshotMocks = vi.hoisted(() => ({
  createLocalSnapshot: vi.fn(),
  applyCloudSnapshot: vi.fn(),
  snapshotSummary: vi.fn(),
}));

vi.mock('../cloud/snapshot', () => snapshotMocks);

const USER: CloudUser = { id: 'u1', email: 'a@example.com', displayName: 'a@example.com' };
const SNAPSHOT: CloudSnapshot = { payload: 'kq1:abc', updatedAt: 100, device: '手机' };

function emptyProgress() {
  return {
    records: {},
    stars: [],
    keyOverrides: {},
    session: null,
    finishedSessions: 0,
    lastStudyAt: null,
  };
}

function fakeProvider(overrides: Partial<CloudProvider> = {}): CloudProvider {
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
    loadSnapshot: vi.fn().mockResolvedValue(SNAPSHOT),
    saveSnapshot: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('cloud store auto sync on login', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    snapshotMocks.createLocalSnapshot.mockReturnValue({
      payload: 'kq1:local',
      updatedAt: 200,
      device: '电脑',
    });
    snapshotMocks.applyCloudSnapshot.mockReturnValue({
      mode: 'merge',
      bankImported: true,
      questionCount: 1,
      records: 1,
      stars: 0,
      finishedSessions: 0,
      sessionResumed: false,
    });
    snapshotMocks.snapshotSummary.mockReturnValue({ bank: { meta: { title: '测试题库' } } });
    useQuiz.setState({
      index: {
        data: { meta: { title: '测试题库' } },
      } as never,
      progress: {
        ...emptyProgress(),
        records: { Q1: { right: 1, wrong: 0, lastAt: 1 } },
      },
      session: null,
    });
  });

  it('merges remote into local and uploads the merged snapshot', async () => {
    const provider = fakeProvider();
    useCloud.setState({
      provider,
      user: USER,
      autoSync: true,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });

    await useCloud.getState().syncAfterLogin();

    expect(snapshotMocks.applyCloudSnapshot).toHaveBeenCalledWith(SNAPSHOT, 'merge');
    expect(provider.saveSnapshot).toHaveBeenCalledWith('u1', expect.objectContaining({ payload: 'kq1:local' }));
    expect(useCloud.getState().error).toBeNull();
  });

  it('downloads remote when local is empty', async () => {
    useQuiz.setState({ index: null, progress: emptyProgress(), session: null });
    const provider = fakeProvider();
    useCloud.setState({
      provider,
      user: USER,
      autoSync: true,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });

    await useCloud.getState().syncAfterLogin();

    expect(snapshotMocks.applyCloudSnapshot).toHaveBeenCalledWith(SNAPSHOT, 'replace');
    expect(provider.saveSnapshot).not.toHaveBeenCalled();
  });

  it('uploads local when cloud has no snapshot', async () => {
    const provider = fakeProvider({ loadSnapshot: vi.fn().mockResolvedValue(null) });
    useCloud.setState({
      provider,
      user: USER,
      autoSync: true,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });

    await useCloud.getState().syncAfterLogin();

    expect(provider.saveSnapshot).toHaveBeenCalledWith('u1', expect.objectContaining({ payload: 'kq1:local' }));
  });

  it('does not overwrite a different local bank automatically', async () => {
    snapshotMocks.snapshotSummary.mockReturnValue({ bank: { meta: { title: '另一本题库' } } });
    const provider = fakeProvider();
    useCloud.setState({
      provider,
      user: USER,
      autoSync: true,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });

    await useCloud.getState().syncAfterLogin();

    expect(snapshotMocks.applyCloudSnapshot).not.toHaveBeenCalled();
    expect(provider.saveSnapshot).not.toHaveBeenCalled();
    expect(useCloud.getState().notice).toContain('题库不同');
  });
});

describe('注册要带邀请码', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    snapshotMocks.createLocalSnapshot.mockReturnValue({
      payload: 'kq1:local',
      updatedAt: 200,
      device: '电脑',
    });
    snapshotMocks.applyCloudSnapshot.mockReturnValue({ mode: 'replace' });
    snapshotMocks.snapshotSummary.mockReturnValue({ bank: { meta: { title: '测试题库' } } });
    useQuiz.setState({ index: null, progress: emptyProgress(), session: null });
  });

  function reset(user: CloudUser | null) {
    useCloud.setState({
      provider: null,
      user,
      autoSync: true,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });
  }

  it('把规整过的邀请码原样交给 provider', async () => {
    const signUp = vi.fn().mockResolvedValue(USER);
    const provider = fakeProvider({ signUp });
    reset(null);
    useCloud.setState({ provider });

    await useCloud.getState().signUp('a@example.com', '123456', 'ab3d9kmn2pqr');

    expect(signUp).toHaveBeenCalledWith('a@example.com', '123456', 'ab3d9kmn2pqr');
    expect(useCloud.getState().error).toBeNull();
  });

  it('被触发器拒掉时翻译成「邀请码」的提示，而不是 Supabase 那句 500', async () => {
    const provider = fakeProvider({
      signUp: vi.fn().mockRejectedValue(new Error('Database error saving new user')),
    });
    reset(null);
    useCloud.setState({ provider });

    await useCloud.getState().signUp('a@example.com', '123456', 'wrongcode');

    const error = useCloud.getState().error ?? '';
    expect(error).toContain('邀请码');
    expect(error).not.toContain('Database error');
    expect(useCloud.getState().busy).toBe(false);
  });
});

describe('管理员身份跟着登录态走', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    snapshotMocks.createLocalSnapshot.mockReturnValue({
      payload: 'kq1:local',
      updatedAt: 200,
      device: '电脑',
    });
    snapshotMocks.applyCloudSnapshot.mockReturnValue({ mode: 'replace' });
    snapshotMocks.snapshotSummary.mockReturnValue({ bank: { meta: { title: '测试题库' } } });
    useQuiz.setState({ index: null, progress: emptyProgress(), session: null });
    useCloud.setState({
      provider: null,
      user: null,
      isAdmin: null,
      autoSync: false,
      busy: false,
      error: null,
      notice: null,
      remote: null,
      remoteLoaded: false,
      lastSyncAt: null,
    });
  });

  function withAdmin(isAdmin: boolean) {
    return fakeProvider({
      admin: {
        isAdmin: vi.fn().mockResolvedValue(isAdmin),
        listInvites: vi.fn().mockResolvedValue([]),
        createInvite: vi.fn(),
      },
    });
  }

  it('是管理员 → 登录后 isAdmin 为 true（导航据此多出「发号」）', async () => {
    useCloud.setState({ provider: withAdmin(true) });

    await useCloud.getState().signIn('a@example.com', '123456');

    expect(useCloud.getState().isAdmin).toBe(true);
  });

  it('不是管理员 → false；退出登录后回 null，按钮不能留在界面上', async () => {
    useCloud.setState({ provider: withAdmin(false) });

    await useCloud.getState().signIn('a@example.com', '123456');
    expect(useCloud.getState().isAdmin).toBe(false);

    await useCloud.getState().signOut();
    expect(useCloud.getState().isAdmin).toBeNull();
  });

  it('云端没有管理能力（LeanCloud）→ null，不显示入口也不报错', async () => {
    const leancloud = fakeProvider();
    delete leancloud.admin;
    useCloud.setState({ provider: { ...leancloud, id: 'leancloud', label: 'LeanCloud' } });

    await useCloud.getState().signIn('a@example.com', '123456');

    expect(useCloud.getState().isAdmin).toBeNull();
    expect(useCloud.getState().error).toBeNull();
  });

  it('查询管理员身份失败时当作「不知道」，不影响登录本身', async () => {
    useCloud.setState({
      provider: fakeProvider({
        admin: {
          isAdmin: vi.fn().mockRejectedValue(new Error('network down')),
          listInvites: vi.fn().mockResolvedValue([]),
          createInvite: vi.fn(),
        },
      }),
    });

    await useCloud.getState().signIn('a@example.com', '123456');

    expect(useCloud.getState().user).toEqual(USER);
    expect(useCloud.getState().isAdmin).toBeNull();
  });
});
