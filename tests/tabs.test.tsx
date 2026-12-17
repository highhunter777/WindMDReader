/**
 * 多标签页:状态模型、按库持久化、未保存确认、标签栏交互。
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore, readSavedTabs } from '../src/store';
import { setDraft, startEditing } from '../src/editor/actions';
import {
  answerTabDialog,
  confirmVaultSwitch,
  requestCloseTab,
} from '../src/tabs';
import { syncChangedPaths } from '../src/tabs-sync';
import { TabBar } from '../src/ui/TabBar';
import type { DocumentMeta } from '../src/types';

const mocks = vi.hoisted(() => ({
  writeFile: vi.fn(),
  readFile: vi.fn(),
  getMeta: vi.fn(),
  failNext: false,
}));

vi.mock('../src/ipc', () => ({
  getBackend: async () => ({
    writeFile: async (path: string, content: string) => {
      if (mocks.failNext) {
        mocks.failNext = false;
        throw { code: 'IO', message: '磁盘写入失败' };
      }
      mocks.writeFile(path, content);
    },
    readFile: async (path: string) => mocks.readFile(path),
    getMeta: async (path: string) => mocks.getMeta(path),
  }),
}));

const metaOf = (path: string, title: string): DocumentMeta => ({
  path,
  title,
  size: 0,
  mtime: 0,
  readProgress: 0,
  starred: false,
});

const ROOT = '/vault';

function resetStore() {
  useStore.setState({
    vault: { name: '测试库', root: ROOT, fileCount: 0 },
    tabs: [],
    tabDialog: null,
    activePath: null,
    content: '',
    meta: null,
    headings: [],
    editing: false,
    draft: '',
    previewSource: '',
    baseline: '',
    lastWritten: null,
    dirty: false,
    saving: false,
    saveError: '',
    savedAt: 0,
    conflict: null,
    zen: false,
    tocVisible: true,
    outlinerTab: 'toc',
    findOpen: false,
  });
}

beforeEach(() => {
  mocks.writeFile.mockReset();
  mocks.readFile.mockReset();
  mocks.getMeta.mockReset();
  mocks.failNext = false;
  resetStore();
});

afterEach(() => {
  act(() => {
    if (useStore.getState().tabDialog) answerTabDialog('cancel');
    resetStore();
  });
});

describe('多标签状态模型', () => {
  it('openDoc 追加新标签;再次打开同一文档只激活已有标签,不重复开', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', metaOf('a.md', 'A'));
    s.openDoc('b.md', '# B', metaOf('b.md', 'B'));
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(useStore.getState().activePath).toBe('b.md');

    useStore.getState().openDoc('a.md', '# 磁盘上的新内容', null);
    const st = useStore.getState();
    expect(st.tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(st.activePath).toBe('a.md');
    // 已有标签用内存中的内容,不覆盖可能未保存的草稿
    expect(st.content).toBe('# A');
  });

  it('每个标签独立记忆编辑态、草稿与脏标记,切回原样恢复', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', metaOf('a.md', 'A'));
    s.openDoc('b.md', '# B', metaOf('b.md', 'B'));
    s.switchTab('a.md');
    act(() => startEditing());
    act(() => setDraft('# A 改过'));
    expect(useStore.getState().dirty).toBe(true);

    act(() => useStore.getState().switchTab('b.md'));
    expect(useStore.getState().editing).toBe(false);
    expect(useStore.getState().draft).toBe('# B');
    expect(useStore.getState().dirty).toBe(false);

    act(() => useStore.getState().switchTab('a.md'));
    const st = useStore.getState();
    expect(st.editing).toBe(true);
    expect(st.draft).toBe('# A 改过');
    expect(st.dirty).toBe(true);
    expect(st.baseline).toBe('# A');
    const tabA = st.tabs.find((t) => t.path === 'a.md')!;
    expect(tabA.editing).toBe(true);
    expect(tabA.draft).toBe('# A 改过');
  });

  it('关闭当前标签激活右侧邻居,没有则左侧;关闭最后一个回到欢迎页', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', null);
    s.openDoc('b.md', '# B', null);
    s.openDoc('c.md', '# C', null);
    s.switchTab('b.md');

    s.closeTab('b.md');
    expect(useStore.getState().activePath).toBe('c.md');
    s.closeTab('c.md');
    expect(useStore.getState().activePath).toBe('a.md');
    s.closeTab('a.md');
    const st = useStore.getState();
    expect(st.tabs).toHaveLength(0);
    expect(st.activePath).toBeNull();
    expect(st.content).toBe('');
  });

  it('关闭非当前标签不影响当前文档', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', null);
    s.openDoc('b.md', '# B', null);
    s.closeTab('a.md');
    expect(useStore.getState().activePath).toBe('b.md');
    expect(useStore.getState().content).toBe('# B');
  });

  it('renameTabPath 同步标签路径并保留草稿与编辑态', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', metaOf('a.md', 'A'));
    act(() => startEditing());
    act(() => setDraft('# A 改过'));
    act(() => useStore.getState().renameTabPath('a.md', 'sub/a2.md', metaOf('sub/a2.md', 'A2')));

    const st = useStore.getState();
    expect(st.activePath).toBe('sub/a2.md');
    expect(st.meta?.title).toBe('A2');
    expect(st.tabs.map((t) => t.path)).toEqual(['sub/a2.md']);
    expect(st.editing).toBe(true);
    expect(st.draft).toBe('# A 改过');
    expect(st.dirty).toBe(true);
  });

  it('applyDiskChange:阅读态重载;编辑态无误改重载;本地有改动时标记冲突', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', null);
    s.openDoc('b.md', '# B', null);
    s.applyDiskChange('a.md', '# A 外部修改');
    const tabA = () => useStore.getState().tabs.find((t) => t.path === 'a.md')!;
    expect(tabA().content).toBe('# A 外部修改');
    expect(tabA().dirty).toBe(false);
    // 当前激活的 b 不受后台 a 变化影响
    expect(useStore.getState().content).toBe('# B');

    useStore.getState().switchTab('a.md');
    act(() => startEditing());
    act(() => setDraft('# A 本地草稿'));
    useStore.getState().applyDiskChange('a.md', '# A 又被外部改了');
    expect(tabA().conflict).toEqual({ incoming: '# A 又被外部改了' });
    expect(useStore.getState().conflict).toEqual({ incoming: '# A 又被外部改了' });
  });
});

describe('按库持久化', () => {
  it('打开/切换/关闭标签都会写入当前库的标签记忆', () => {
    const s = useStore.getState();
    s.openDoc('a.md', '# A', null);
    s.openDoc('b.md', '# B', null);
    s.switchTab('a.md');
    expect(readSavedTabs(ROOT)).toEqual({ paths: ['a.md', 'b.md'], active: 'a.md' });

    s.closeTab('b.md');
    expect(readSavedTabs(ROOT)).toEqual({ paths: ['a.md'], active: 'a.md' });
    s.closeTab('a.md');
    expect(readSavedTabs(ROOT)).toEqual({ paths: [], active: null });
  });

  it('restoreTabs 恢复列表与激活标签,并持久化', () => {
    useStore.getState().restoreTabs(
      [
        { path: 'a.md', content: '# A', meta: metaOf('a.md', 'A') },
        { path: 'b.md', content: '# B', meta: metaOf('b.md', 'B') },
      ],
      'a.md',
    );
    const st = useStore.getState();
    expect(st.tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(st.activePath).toBe('a.md');
    expect(st.content).toBe('# A');
    expect(readSavedTabs(ROOT)).toEqual({ paths: ['a.md', 'b.md'], active: 'a.md' });
  });
});

describe('关闭未保存标签的确认', () => {
  const makeDirty = (content: string) => {
    useStore.getState().openDoc('a.md', content, metaOf('a.md', 'A'));
    act(() => startEditing());
    act(() => setDraft(`${content}!`));
  };

  it('无修改的标签直接关闭', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    await requestCloseTab('a.md');
    expect(useStore.getState().tabs).toHaveLength(0);
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('取消:保留标签与草稿', async () => {
    makeDirty('# A');
    const p = requestCloseTab('a.md');
    expect(useStore.getState().tabDialog).toMatchObject({ mode: 'close', paths: ['a.md'] });
    answerTabDialog('cancel');
    await p;
    const st = useStore.getState();
    expect(st.tabs).toHaveLength(1);
    expect(st.draft).toBe('# A!');
  });

  it('不保存:直接关闭且不写盘', async () => {
    makeDirty('# A');
    const p = requestCloseTab('a.md');
    answerTabDialog('discard');
    await p;
    expect(useStore.getState().tabs).toHaveLength(0);
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });

  it('保存:先写盘再关闭', async () => {
    makeDirty('# A');
    const p = requestCloseTab('a.md');
    answerTabDialog('save');
    await p;
    expect(mocks.writeFile).toHaveBeenCalledWith('a.md', '# A!');
    expect(useStore.getState().tabs).toHaveLength(0);
  });

  it('保存失败:保留标签并带着错误再次询问', async () => {
    makeDirty('# A');
    mocks.failNext = true;
    const p = requestCloseTab('a.md');
    answerTabDialog('save');
    await waitFor(() => {
      expect(useStore.getState().tabDialog?.error).toContain('磁盘写入失败');
    });
    expect(useStore.getState().tabs).toHaveLength(1);
    expect(useStore.getState().tabs[0].saveError).toContain('磁盘写入失败');
    answerTabDialog('cancel');
    await p;
    expect(useStore.getState().tabs).toHaveLength(1);
  });
});

describe('切库前处理未保存标签', () => {
  it('有脏标签时弹窗;全部不保存返回 true;取消返回 false', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    act(() => startEditing());
    act(() => setDraft('# A!'));

    const p1 = confirmVaultSwitch();
    expect(useStore.getState().tabDialog).toMatchObject({ mode: 'vault', paths: ['a.md'] });
    answerTabDialog('cancel');
    expect(await p1).toBe(false);

    const p2 = confirmVaultSwitch();
    answerTabDialog('discard');
    expect(await p2).toBe(true);
  });

  it('全部保存:逐篇写盘后返回 true', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    act(() => startEditing());
    act(() => setDraft('# A!'));
    useStore.getState().openDoc('b.md', '# B', null);
    act(() => startEditing());
    act(() => setDraft('# B!'));

    const p = confirmVaultSwitch();
    answerTabDialog('save');
    expect(await p).toBe(true);
    expect(mocks.writeFile).toHaveBeenCalledWith('a.md', '# A!');
    expect(mocks.writeFile).toHaveBeenCalledWith('b.md', '# B!');
  });

  it('没有脏标签时不弹窗直接返回 true', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    expect(await confirmVaultSwitch()).toBe(true);
    expect(useStore.getState().tabDialog).toBeNull();
  });
});

describe('外部文件变更同步', () => {
  const fileOf = (path: string, content: string) => ({ path, content, mtime: 0, size: content.length });

  it('后台标签跟随磁盘内容重载,不影响当前激活标签', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    useStore.getState().openDoc('b.md', '# B', null);
    mocks.readFile.mockImplementation(async (path: string) => fileOf(path, '# A 外部修改'));

    await syncChangedPaths(['a.md']);
    const s = useStore.getState();
    expect(s.tabs.find((t) => t.path === 'a.md')?.content).toBe('# A 外部修改');
    expect(s.content).toBe('# B');
  });

  it('外部删除关闭对应标签', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    useStore.getState().openDoc('b.md', '# B', null);
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === 'a.md') throw new Error('文件不存在');
      return fileOf(path, '# B');
    });

    await syncChangedPaths(['a.md']);
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['b.md']);
  });

  it('外部改名(同批事件出现内容一致的新路径)迁移标签路径', async () => {
    useStore.getState().openDoc('a.md', '# A', null);
    mocks.readFile.mockImplementation(async (path: string) => {
      if (path === 'a.md') throw new Error('文件不存在');
      return fileOf(path, '# A');
    });
    mocks.getMeta.mockImplementation(async (path: string) => metaOf(path, 'A 新名'));

    await syncChangedPaths(['a.md', 'a-renamed.md']);
    const s = useStore.getState();
    expect(s.tabs.map((t) => t.path)).toEqual(['a-renamed.md']);
    expect(s.activePath).toBe('a-renamed.md');
    expect(s.meta?.title).toBe('A 新名');
  });
});

describe('TabBar 标签栏', () => {
  const seed = () => {
    useStore.getState().openDoc('a.md', '# A', metaOf('a.md', '文档A'));
    useStore.getState().openDoc('b.md', '# B', metaOf('b.md', '文档B'));
  };

  it('渲染所有标签,当前标签高亮,点击切换', () => {
    seed();
    render(<TabBar />);
    const tabEls = document.querySelectorAll('.doc-tab');
    expect(tabEls).toHaveLength(2);
    expect(tabEls[1]).toHaveClass('active');
    expect(screen.getByText('文档A')).toBeInTheDocument();

    fireEvent.click(screen.getByText('文档A'));
    expect(useStore.getState().activePath).toBe('a.md');
    expect(document.querySelectorAll('.doc-tab')[0]).toHaveClass('active');
  });

  it('有未保存修改的标签显示脏标记', () => {
    seed();
    act(() => useStore.getState().patchActive({ dirty: true }));
    render(<TabBar />);
    expect(document.querySelectorAll('.doc-tab-dirty')).toHaveLength(1);
  });

  it('点 × 关闭无修改标签;中键也能关闭', () => {
    seed();
    render(<TabBar />);
    const first = document.querySelectorAll('.doc-tab')[0] as HTMLElement;
    fireEvent.click(within(first).getByTitle('关闭标签 (Ctrl+W)'));
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['b.md']);

    const last = document.querySelectorAll('.doc-tab')[0] as HTMLElement;
    fireEvent(last, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(useStore.getState().tabs).toHaveLength(0);
  });

  it('关闭脏标签弹出确认框,可选不保存/取消/保存', async () => {
    seed();
    act(() => {
      useStore.getState().patchActive({ editing: true, draft: '# B!', dirty: true });
    });
    render(<TabBar />);
    const tabB = document.querySelectorAll('.doc-tab')[1] as HTMLElement;
    fireEvent.click(within(tabB).getByTitle('关闭标签 (Ctrl+W)'));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('文档B');
    expect(within(dialog).getByText('保存')).toBeInTheDocument();
    expect(within(dialog).getByText('不保存')).toBeInTheDocument();
    expect(within(dialog).getByText('取消')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByText('取消'));
    expect(useStore.getState().tabs).toHaveLength(2);
    expect(useStore.getState().tabDialog).toBeNull();

    fireEvent.click(within(tabB).getByTitle('关闭标签 (Ctrl+W)'));
    const dialog2 = await screen.findByRole('dialog');
    fireEvent.click(within(dialog2).getByText('不保存'));
    await waitFor(() => expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['a.md']));
  });
});
