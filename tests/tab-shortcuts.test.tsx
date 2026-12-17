/**
 * 标签页快捷键与 App 接线:Ctrl+Tab / Ctrl+Shift+Tab 切换,Ctrl+W 关闭。
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { useStore, type DocTab } from '../src/store';
import { DEFAULT_BINDINGS } from '../src/renderer/shortcuts';

vi.mock('../src/ipc', () => {
  const backend = {
    mode: 'mock' as const,
    speech: {
      ready: async () => false,
      voices: async () => [],
      say: async () => 'cancelled' as const,
      pause: async () => false,
      resume: async () => false,
      cancel: async () => {},
      supportsPause: async () => false,
    },
    openVault: async () => {
      throw { code: 'CANCELLED', message: '用户取消' };
    },
    openPath: async () => {
      throw new Error('unsupported');
    },
    takeOpenFile: async () => null,
    onOpenFile: () => () => {},
    onFileChanged: () => () => {},
    listFiles: async () => [],
    readFile: async (path: string) => ({ path, content: '# 文件', mtime: 0, size: 4 }),
    writeFile: async () => {},
    createFile: async () => {},
    deleteFile: async () => {},
    renameFile: async () => {},
    search: async () => ({ total: 0, hits: [], tookMs: 0 }),
    getMeta: async () => null,
    setMeta: async () => {},
    recentFiles: async () => [],
    starredFiles: async () => [],
    getLinks: async () => ({ outgoing: [], backlinks: [] }),
    listTags: async () => [],
    docsByTag: async () => [],
  };
  return { getBackend: async () => backend };
});

function makeTab(path: string, content: string, patch: Partial<DocTab> = {}): DocTab {
  return {
    path,
    content,
    meta: null,
    headings: [],
    editing: false,
    draft: content,
    previewSource: content,
    baseline: content,
    lastWritten: null,
    dirty: false,
    saving: false,
    saveError: '',
    savedAt: 0,
    conflict: null,
    ...patch,
  };
}

function seed(tabs: DocTab[], active: string) {
  const tab = tabs.find((t) => t.path === active)!;
  useStore.setState({
    vault: null,
    tabs,
    tabDialog: null,
    activePath: tab.path,
    content: tab.content,
    meta: tab.meta,
    headings: tab.headings,
    editing: tab.editing,
    draft: tab.draft,
    previewSource: tab.previewSource,
    baseline: tab.baseline,
    lastWritten: tab.lastWritten,
    dirty: tab.dirty,
    saving: tab.saving,
    saveError: tab.saveError,
    savedAt: tab.savedAt,
    conflict: tab.conflict,
    bindings: { ...DEFAULT_BINDINGS },
    zen: false,
    sidebarOpen: true,
    tocVisible: true,
    findOpen: false,
  });
}

beforeEach(() => {
  seed([makeTab('a.md', '# A')], 'a.md');
});

afterEach(() => {
  cleanup();
});

describe('标签快捷键', () => {
  it('Ctrl+Tab 切到下一个标签,Ctrl+Shift+Tab 切回上一个(循环)', async () => {
    seed(
      [makeTab('a.md', '# A'), makeTab('b.md', '# B'), makeTab('c.md', '# C')],
      'a.md',
    );
    render(<App />);
    await waitFor(() => expect(document.querySelector('.toolbar')).not.toBeNull());

    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(useStore.getState().activePath).toBe('b.md');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(useStore.getState().activePath).toBe('c.md');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(useStore.getState().activePath).toBe('a.md');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(useStore.getState().activePath).toBe('c.md');
  });

  it('Ctrl+W 关闭当前无修改标签并激活相邻标签', async () => {
    seed([makeTab('a.md', '# A'), makeTab('b.md', '# B')], 'b.md');
    render(<App />);
    await waitFor(() => expect(document.querySelector('.toolbar')).not.toBeNull());

    fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
    await waitFor(() => {
      expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['a.md']);
    });
    expect(useStore.getState().activePath).toBe('a.md');
  });

  it('Ctrl+W 关闭有未保存修改的标签会弹确认框,取消则保留', async () => {
    seed(
      [
        makeTab('a.md', '# A'),
        makeTab('b.md', '# B', { editing: true, draft: '# B 改过', dirty: true }),
      ],
      'b.md',
    );
    render(<App />);
    await waitFor(() => expect(document.querySelector('.toolbar')).not.toBeNull());

    fireEvent.keyDown(window, { key: 'w', ctrlKey: true });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('有未保存的修改');
    fireEvent.click(screen.getByText('取消'));
    await waitFor(() => expect(useStore.getState().tabDialog).toBeNull());
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
  });
});
