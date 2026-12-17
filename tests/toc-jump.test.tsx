/**
 * 大纲点击跳转回归:
 * 正文是 DOMPurify 异步清洗后才挂载的,大纲必须在点击时实时查目标节点,
 * 不能缓存渲染期的 DOM 引用(挂载前为 null、重挂载后失效)。
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Viewer } from '../src/ui/Viewer';
import { Outliner } from '../src/ui/Outliner';
import { useStore } from '../src/store';

const DOC = `# 一级标题

正文第一段。

## 二级标题

正文第二段。

### 三级标题

结尾。
`;

function resetStore() {
  useStore.setState({
    vault: { name: '测试库', root: '/vault', fileCount: 0 },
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
    theme: 'light',
    focusLine: false,
    typewriter: false,
    sidebarOpen: true,
    findOpen: false,
  });
}

function renderDoc() {
  useStore.getState().openDoc('doc.md', DOC, null);
  render(
    <div>
      <main className="main">
        <Viewer />
      </main>
      <Outliner />
    </div>,
  );
}

beforeEach(() => {
  resetStore();
});

describe('大纲点击跳转', () => {
  it('正文异步挂载完成后,点击大纲能滚动到对应标题', async () => {
    renderDoc();

    // 等正文真正挂载(清洗是异步的)
    await waitFor(() => {
      expect(document.querySelector('.main .prose #二级标题')).not.toBeNull();
    });
    const scroller = document.querySelector('.main') as HTMLElement;
    scroller.scrollTo = vi.fn();

    fireEvent.click(screen.getByRole('button', { name: '二级标题' }));
    expect(scroller.scrollTo).toHaveBeenCalledTimes(1);
    expect(scroller.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: -72, behavior: 'smooth' }));
  });

  it('主题切换重建正文 DOM 后,大纲仍指向新节点', async () => {
    renderDoc();
    await waitFor(() => {
      expect(document.querySelector('.main .prose #三级标题')).not.toBeNull();
    });
    const before = document.querySelector('.main .prose #三级标题');

    act(() => useStore.getState().toggleTheme());
    await waitFor(() => {
      const now = document.querySelector('.main .prose #三级标题');
      expect(now).not.toBeNull();
      expect(now).not.toBe(before);
    });

    const scroller = document.querySelector('.main') as HTMLElement;
    scroller.scrollTo = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: '三级标题' }));
    expect(scroller.scrollTo).toHaveBeenCalledTimes(1);
  });

  it('切换标签后大纲展示新文档标题,不再显示旧文档标题', async () => {
    renderDoc();
    await waitFor(() => expect(screen.getByRole('button', { name: '二级标题' })).toBeInTheDocument());

    act(() => useStore.getState().openDoc('other.md', '# 另一篇\n\n内容\n', null));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '另一篇' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '二级标题' })).toBeNull();
  });
});
