/**
 * App 骨架:布局 + 全局快捷键 + 启动流程。
 */
import { Suspense, lazy, useEffect, useState } from 'react';
import { useStore } from './store';
import { getBackend } from './ipc';
import { scrollContainer } from './renderer/scroll';
import { openPathFromOS, openSavedVault, openVaultWithPicker } from './open-vault';
import {
  ACTION_ORDER,
  SEQUENCE_WINDOW_MS,
  actionForCombo,
  comboOf,
  hasModifier,
  type ShortcutAction,
} from './renderer/shortcuts';
import { Toolbar } from './ui/Toolbar';
import { FindBar } from './ui/FindBar';

import { Viewer } from './ui/Viewer';
import { Outliner } from './ui/Outliner';
import { StatusBar } from './ui/StatusBar';
import { ErrorBoundary } from './ui/ErrorBoundary';

/** 标签栏懒加载:标签条与弹窗样式随 chunk 分发,不占首屏红线 */
const TabBar = lazy(() => import('./ui/TabBar'));
/** 侧栏懒加载:文件树/搜索/收藏体量不小,与标签页改动一起腾出首屏余量 */
const Sidebar = lazy(() => import('./ui/Sidebar').then((m) => ({ default: m.Sidebar })));

/**
 * 灯箱按需挂载:
 * 它只在「点开一张图片」时才出现,属于典型的用户主动触发能力。
 * 但不能纯粹 `lazy` —— 不挂载就没人监听 `windmd:lightbox-open`,
 * 点击事件会丢。所以这里先只挂一个极轻的监听器,收到事件才把组件拉进来。
 */
function LazyLightbox() {
  // 有组件实例即代表「已开始挂载」,无需再单独记一个 armed 标志
  const [Comp, setComp] = useState<null | React.ComponentType>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      void import('./ui/Lightbox').then((m) => {
        // 首击的 detail 先存起来:组件挂载后再消费(见 Lightbox.stashPendingOpen)
        m.stashPendingOpen((e as CustomEvent<{ src: string; alt: string }>).detail);
        setComp(() => m.Lightbox);
      });
    };
    document.addEventListener('windmd:lightbox-open', onOpen, { once: true });
    return () => document.removeEventListener('windmd:lightbox-open', onOpen);
  }, []);

  return Comp ? <Comp /> : null;
}

/** 设置页懒加载:用户主动触发才用,不进首屏 */
const SettingsPage = lazy(() => import('./ui/SettingsPage'));

/**
 * 切换编辑态。三条约束:
 * ① 进编辑要求有文档;
 * ② 退编辑必须先把草稿落盘(保存失败就留在编辑态,不静默丢内容);
 * ③ 切换是懒加载的:编辑器 chunk 只在第一次进入编辑时下载。
 */
async function toggleEditing(): Promise<void> {
  const s = useStore.getState();
  if (!s.activePath) return;
  if (!s.editing) {
    // 进入编辑的处理随编辑器 chunk 加载(首屏不含)
    const m = await import('./editor/actions');
    m.startEditing();
    return;
  }
  const { exitEditing } = await import('./ui/EditorPane');
  await exitEditing();
}

export default function App() {
  const theme = useStore((s) => s.theme);
  const activePath = useStore((s) => s.activePath);
  const zen = useStore((s) => s.zen);
  const editing = useStore((s) => s.editing);
  const [settingsOpen, setSettingsOpen] = useState(false);

  /* --- 主题属性 --- */
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  /* --- 启动:打开默认库并加载最近文件 --- */
  useEffect(() => {
    void (async () => {
      // 整体 try 包裹:启动链任何一步失败都不该变成未捕获的
      // Promise rejection(会在控制台刷错误、测试里变成 unhandled error)
      try {
        const b = await getBackend();
        // 文件关联/命令行唤起:优先于上次的库
        try {
          const external = await b.takeOpenFile();
          if (external) {
            await openPathFromOS(external);
            return;
          }
        } catch (e) {
          console.error('打开关联文件失败', e);
        }
        // 复用上次的库;路径已失效(库被移动/删除)时回退到系统选择框
        const saved = localStorage.getItem('windmd-vault');
        let opened = false;
        if (saved) {
          try {
            await openSavedVault(saved);
            opened = true;
          } catch {
            /* 路径失效:走选择框 */
          }
        }
        if (!opened) await openVaultWithPicker(false);

        // 启动/索引期间第二个实例送来的文件可能早于事件监听注册:
        // 路径一直留在后端,这里补取一次
        try {
          const late = await b.takeOpenFile();
          if (late) await openPathFromOS(late);
        } catch (e) {
          console.error('打开关联文件失败', e);
        }
      } catch (e) {
        console.error(e);
      }
    })();
  }, []);

  /* --- 运行中再次双击关联文档 --- */
  useEffect(() => {
    let unlistener: (() => void) | undefined;
    void getBackend().then((b) => {
      unlistener = b.onOpenFile((path) => {
        void openPathFromOS(path).catch((e) => console.error('打开关联文件失败', e));
      });
    });
    return () => unlistener?.();
  }, []);

  /* --- 文件监视:覆盖所有已打开标签(重载/冲突/改名/删除) --- */
  useEffect(() => {
    let unlistener: (() => void) | undefined;
    void getBackend().then((b) => {
      unlistener = b.onFileChanged((paths) => {
        // 同步逻辑含多标签读盘与改名匹配,按需加载不进首屏
        void import('./tabs-sync')
          .then((m) => m.syncChangedPaths(paths))
          .catch((e) => console.error('文件变更同步失败', e));
      });
    });
    return () => unlistener?.();
  }, []);

  /* --- 全局快捷键(绑定可在设置页改键) --- */
  useEffect(() => {
    /* 序列键第一段(如 `g g` / `z z`) */
    let seqFirst = '';
    let seqAt = 0;

    const run = (s: ReturnType<typeof useStore.getState>, a: ShortcutAction) => {
      // 滚动容器是 `.main`(窗口本身不滚动),window 的滚动 API 在此是空操作
      const sc = scrollContainer();
      switch (a) {
        case 'open-vault':
          void openVaultWithPicker();
          break;
        case 'find':
          s.setFindOpen(!s.findOpen);
          break;
        case 'global-search':
          // 侧栏可能处于收起状态:只切页签的话侧栏根本不渲染,必须一并展开
          s.setSidebarOpen(true);
          s.setPanelTab('search');
          break;
        case 'toggle-sidebar':
          s.setSidebarOpen(!s.sidebarOpen);
          break;
        case 'toggle-toc':
          s.setTocVisible(!s.tocVisible);
          break;
        case 'toggle-theme':
          s.toggleTheme();
          break;
        case 'zoom-in':
          s.setFontSize(Math.min(22, s.fontSize + 1));
          break;
        case 'zoom-out':
          s.setFontSize(Math.max(14, s.fontSize - 1));
          break;
        case 'zoom-reset':
          s.setFontSize(17);
          break;
        case 'export-menu':
          document.dispatchEvent(new CustomEvent('windmd:open-export'));
          break;
        case 'open-settings':
          setSettingsOpen(true);
          break;
        case 'close-tab': {
          const path = s.activePath;
          if (path) void import('./tabs').then((m) => m.requestCloseTab(path));
          break;
        }
        case 'next-tab':
        case 'prev-tab': {
          const tabs = s.tabs;
          if (tabs.length < 2) break;
          const found = tabs.findIndex((t) => t.path === s.activePath);
          const idx = found < 0 ? 0 : found;
          const step = a === 'next-tab' ? 1 : -1;
          const next = (idx + step + tabs.length) % tabs.length;
          s.switchTab(tabs[next].path);
          break;
        }
        case 'toggle-edit':
          void toggleEditing();
          break;
        case 'scroll-down':
          sc?.scrollBy({ top: 48, behavior: 'smooth' });
          break;
        case 'scroll-up':
          sc?.scrollBy({ top: -48, behavior: 'smooth' });
          break;
        case 'scroll-top':
          if (sc) sc.scrollTo({ top: 0, behavior: 'smooth' });
          break;
        case 'scroll-bottom':
          if (sc) sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' });
          break;
        case 'prev-heading':
        case 'next-heading': {
          const dir = a === 'next-heading' ? 1 : -1;
          const headings = s.headings;
          if (!headings.length || !sc) break;
          const current = headings.find((h) => {
            const el = document.getElementById(h.id);
            return el && el.getBoundingClientRect().top > 72;
          });
          let target = headings[0];
          if (current) {
            const idx = headings.indexOf(current);
            target = headings[Math.max(0, Math.min(headings.length - 1, idx + dir))];
          } else if (dir === -1) {
            target = headings[headings.length - 1];
          }
          const el = document.getElementById(target.id);
          if (el) {
            const y = el.getBoundingClientRect().top + sc.scrollTop - 72;
            sc.scrollTo({ top: y, behavior: 'smooth' });
          }
          break;
        }
        case 'zen':
          s.toggleZen();
          break;
        case 'focus-line':
          s.toggleFocusLine();
          break;
        case 'typewriter':
          s.toggleTypewriter();
          break;
        case 'speak':
          // 动态引入以免把朗读器(及其 DOM 高亮逻辑)压进首屏
          void import('./renderer/reader').then((m) => m.getReader().toggle());
          break;
      }
    };

    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      // 未保存确认弹窗打开时,只允许弹窗自己处理按键(Esc 取消)
      if (s.tabDialog) return;

      // Esc 始终生效(不参与改键):退出专注/关查找与搜索
      if (e.key === 'Escape') {
        if (s.zen) s.toggleZen();
        s.setFindOpen(false);
        // 编辑态 Esc:先落盘再退出(内容不丢);冲突条也一并收起
        if (s.editing) {
          void toggleEditing();
          return;
        }
        return;
      }

      const target = e.target as HTMLElement;
      const inInput = /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
      // 编辑器的按键由 EditorPane 自己处理并 stopPropagation;走到这里说明是未拦截的键,
      // 但纯键仍不能触发阅读快捷键(否则打字时 j/k 会滚动预览)

      const bindings = s.bindings;
      const combo = comboOf(e);
      if (!combo) return;

      // 序列绑定第二段(窗口期内)
      if (seqFirst && Date.now() - seqAt < SEQUENCE_WINDOW_MS) {
        const seqAction = actionForCombo(bindings, `${seqFirst} ${combo}`);
        if (seqAction) {
          e.preventDefault();
          seqFirst = '';
          run(s, seqAction);
          return;
        }
      }

      const single = actionForCombo(bindings, combo);
      if (single) {
        // 纯键绑定只在非输入态生效,避免与键入抢键
        if (inInput && !hasModifier(combo)) return;
        e.preventDefault();
        seqFirst = '';
        run(s, single);
        return;
      }

      // 记录可能的序列第一段(纯键、非输入态)
      seqFirst =
        !inInput && !e.ctrlKey && !e.metaKey && !e.altKey && ACTION_ORDER.some((a) => bindings[a].startsWith(`${combo} `))
          ? combo
          : '';
      seqAt = Date.now();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* --- 工具栏「更多」→ 打开设置 --- */
  useEffect(() => {
    const onOpen = () => setSettingsOpen(true);
    document.addEventListener('windmd:open-settings', onOpen);
    return () => document.removeEventListener('windmd:open-settings', onOpen);
  }, []);

  return (
    <div className={`app ${zen ? 'app-zen' : ''} ${editing ? 'app-editing' : ''}`}>
      <Toolbar />
      <FindBar />
      <div className="app-body">
        {/* 三个区域各自兜底:一侧崩溃不会把整个应用拖成白屏 */}
        <ErrorBoundary title="文件树加载出错">
          <Suspense fallback={null}>
            <Sidebar />
          </Suspense>
        </ErrorBoundary>
        <div className="main-col">
          <Suspense fallback={null}>
            <TabBar />
          </Suspense>
          <main className="main">
            {/* resetKey = 当前文档:渲染管线异常后,切到另一篇即自愈 */}
            <ErrorBoundary resetKey={activePath ?? ''} title="文档加载出错">
              <Viewer />
            </ErrorBoundary>
          </main>
        </div>
        <ErrorBoundary title="面板加载出错">
          <Outliner />
        </ErrorBoundary>
      </div>
      <StatusBar />
      <LazyLightbox />
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsPage onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
