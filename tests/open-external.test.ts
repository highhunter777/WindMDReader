/**
 * 外部打开流程:文件关联传入绝对路径时,
 * 必须打开后端定位的那一篇,而不是“最近文件”或上次的库。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../src/store';
import type { DocumentMeta, OpenFile, VaultInfo } from '../src/types';

const mocks = vi.hoisted(() => ({
  openPath: vi.fn(),
  openVault: vi.fn(),
  recentFiles: vi.fn(),
  readFile: vi.fn(),
  getMeta: vi.fn(),
}));

vi.mock('../src/ipc', () => ({
  getBackend: async () => mocks,
}));

import { loadVaultContents, openPathFromOS } from '../src/open-vault';

const vault: VaultInfo = { name: 'notes', root: 'E:/notes', fileCount: 2 };

const readImpl = async (path: string): Promise<OpenFile> => ({
  path,
  content: `# ${path}`,
  mtime: 0,
  size: 10,
});

const metaOf = (path: string): DocumentMeta => ({
  path,
  title: path.replace(/\.md$/, ''),
  size: 10,
  mtime: 0,
  readProgress: 0,
  starred: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    vault: null,
    tabs: [],
    tabDialog: null,
    activePath: null,
    content: '',
    meta: null,
    recentFiles: [],
    panelTab: 'files',
  });
  mocks.openVault.mockResolvedValue(vault);
  mocks.openPath.mockResolvedValue({ vault, path: 'b.md' });
  mocks.recentFiles.mockResolvedValue([metaOf('a.md')]);
  mocks.getMeta.mockImplementation(async (path: string) => metaOf(path));
  mocks.readFile.mockImplementation(readImpl);
});

describe('外部文件打开', () => {
  it('loadVaultContents 指定文档时不回落到最近一篇', async () => {
    await loadVaultContents(vault, 'b.md');

    expect(mocks.readFile).toHaveBeenCalledWith('b.md');
    expect(useStore.getState().activePath).toBe('b.md');
    expect(useStore.getState().content).toBe('# b.md');
    expect(localStorage.getItem('windmd-vault')).toBe('E:/notes');
  });

  it('openPathFromOS 切换到所在目录的库并定位到该文件', async () => {
    await openPathFromOS('E:/notes/b.md');

    expect(mocks.openPath).toHaveBeenCalledWith('E:/notes/b.md');
    expect(useStore.getState().vault?.root).toBe('E:/notes');
    expect(useStore.getState().activePath).toBe('b.md');
    expect(useStore.getState().recentFiles.map((f) => f.path)).toEqual(['a.md']);
  });

  it('同库内再次打开外部文档:追加新标签而不是覆盖旧页面', async () => {
    await loadVaultContents(vault, 'a.md');
    expect(useStore.getState().activePath).toBe('a.md');

    mocks.openPath.mockResolvedValue({ vault, path: 'b.md' });
    await openPathFromOS('E:/notes/b.md');

    const s = useStore.getState();
    expect(s.tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(s.activePath).toBe('b.md');
    expect(s.content).toBe('# b.md');
  });
});

describe('按库恢复标签页', () => {
  it('启动打开库时恢复上次的标签列表与激活标签', async () => {
    localStorage.setItem(
      'windmd-tabs:E:/notes',
      JSON.stringify({ paths: ['a.md', 'b.md'], active: 'a.md' }),
    );
    await loadVaultContents(vault);

    const s = useStore.getState();
    expect(s.tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(s.activePath).toBe('a.md');
    expect(s.content).toBe('# a.md');
  });

  it('恢复时跳过已被删除/移动的标签,激活标签失效则回退到第一篇', async () => {
    localStorage.setItem(
      'windmd-tabs:E:/notes',
      JSON.stringify({ paths: ['gone.md', 'b.md'], active: 'gone.md' }),
    );
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === 'gone.md') throw { code: 'NOT_FOUND', message: '文件不存在' };
      return readImpl(path);
    });

    await loadVaultContents(vault);
    const s = useStore.getState();
    expect(s.tabs.map((t) => t.path)).toEqual(['b.md']);
    expect(s.activePath).toBe('b.md');
  });

  it('上次明确关闭了全部标签:保持无文档,不自动打开最近文件', async () => {
    localStorage.setItem(
      'windmd-tabs:E:/notes',
      JSON.stringify({ paths: [], active: null }),
    );
    await loadVaultContents(vault);
    const s = useStore.getState();
    expect(s.tabs).toHaveLength(0);
    expect(s.activePath).toBeNull();
  });
});
