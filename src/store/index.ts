/**
 * 全局状态(Zustand):文档、主题、导航、UI 面板。
 */
import { create } from 'zustand';
import type { DocumentMeta, VaultInfo } from '../types';
import type { Heading } from '../renderer/markdown';
import { decideExternalChange } from '../editor/external';
import {
  ACTION_ORDER,
  DEFAULT_BINDINGS,
  migrateBindings,
  type ShortcutAction,
} from '../renderer/shortcuts';

export type ThemeName = 'light' | 'dark';
/** 主题偏好:system = 跟随操作系统(prefers-color-scheme) */
export type ThemeMode = ThemeName | 'system';
export type PanelTab = 'files' | 'search' | 'starred';
export type OutlinerTab = 'toc' | 'links' | 'tags';

/** 一个打开标签的完整文档状态(切回标签时原样恢复) */
export interface DocTab {
  path: string;
  content: string;
  meta: DocumentMeta | null;
  headings: Heading[];
  editing: boolean;
  draft: string;
  previewSource: string;
  baseline: string;
  lastWritten: string | null;
  dirty: boolean;
  saving: boolean;
  saveError: string;
  savedAt: number;
  conflict: { incoming: string } | null;
}

/** 标签/当前文档的字段补丁(不含 path,路径变更走 renameTabPath) */
export type TabPatch = Partial<Omit<DocTab, 'path'>>;

/** 关闭或切库前,未保存标签的确认弹窗 */
export interface TabDialogState {
  mode: 'close' | 'vault';
  paths: string[];
  error: string;
}

export interface SavedTabs {
  paths: string[];
  active: string | null;
}

export interface OpenTabInput {
  path: string;
  content: string;
  meta: DocumentMeta | null;
}

interface WindMDState {
  /* --- 库 / 文档 --- */
  vault: VaultInfo | null;
  /** 打开的全部标签(含当前激活标签) */
  tabs: DocTab[];
  /** 关闭/切库时等待用户决定的未保存标签确认 */
  tabDialog: TabDialogState | null;
  /* 以下文档字段是「当前激活标签」的镜像,组件直接读它们 */
  activePath: string | null;
  content: string;
  meta: DocumentMeta | null;
  headings: Heading[];
  recentFiles: DocumentMeta[];

  /* --- UI --- */
  /** 生效主题(UI 与代码高亮都用它);mode 为 system 时随系统联动 */
  theme: ThemeName;
  /** 主题偏好:显式浅色/深色,或跟随系统 */
  themeMode: ThemeMode;
  zen: boolean;
  sidebarOpen: boolean;
  tocVisible: boolean;
  panelTab: PanelTab;
  /** 右侧面板页签:大纲 / 双链 / 标签 */
  outlinerTab: OutlinerTab;
  findOpen: boolean;
  findQuery: string;
  /** 当前查询的命中总数 */
  findTotal: number;
  /** 当前定位的命中下标 */
  findIndex: number;
  renderMs: number;

  /* --- 排版 --- */
  fontSize: number;
  readingWidth: number;
  fontFamily: 'sans' | 'serif';
  /** 焦点行:淡出非当前段落 */
  focusLine: boolean;
  /** 打字机:当前段落始终对齐视口锚点行 */
  typewriter: boolean;

  /* --- 朗读 --- */
  /** 语速,`-10..=10`(系统音色的原生单位) */
  speakRate: number;
  /** 音色名;空串表示用系统默认 */
  speakVoice: string;

  /* --- 划词翻译:在线端点(可选,默认关闭) --- */
  /** 在线翻译开关。默认 false:不配置端点就不发任何网络请求 */
  translateOnlineEnabled: boolean;
  /** OpenAI 兼容端点 base URL,如 https://api.openai.com/v1 */
  translateEndpoint: string;
  /** 模型名 */
  translateModel: string;
  /** API Key(本地/自托管服务通常留空) */
  translateApiKey: string;

  /* --- 快捷键绑定(设置页可改键) --- */
  bindings: Record<ShortcutAction, string>;

  /* --- 编辑(v1.1) ---
     分栏:左源码右预览。`content` 是**已渲染**的正文来源(打开/刷新时写入),
     `draft` 是编辑中的源码,`previewSource` 是预览实际使用的快照 ——
     两者分离才能做到「输入不打断阅读、预览按防抖更新」。 */
  editing: boolean;
  /** 编辑中的源码;未编辑时与 content 相同 */
  draft: string;
  /** 预览当前渲染所用的源码(防抖后) */
  previewSource: string;
  /** 与磁盘一致的基准内容:用于判断脏、以及区分「自己保存」与「外部修改」 */
  baseline: string;
  /** 最近一次自己写入的内容(watcher 回环抑制) */
  lastWritten: string | null;
  dirty: boolean;
  saving: boolean;
  saveError: string;
  /** 最近一次成功保存的时间戳 */
  savedAt: number;
  /** 外部修改冲突:磁盘有变化而本地有未保存改动 */
  conflict: { incoming: string } | null;
  /** 自动保存开关(默认开) */
  autoSave: boolean;
  /** 分栏比例:源码面板宽度百分比,30~70 */
  splitRatio: number;

  /* --- Actions --- */
  setVault(v: VaultInfo | null): void;
  /** 打开文档:已打开则切到已有标签,否则追加新标签并激活 */
  openDoc(path: string, content: string, meta: DocumentMeta | null): void;
  /** 切换到已打开的标签 */
  switchTab(path: string): void;
  /** 直接关闭标签(不弹确认,确认流程在 tabs.ts) */
  closeTab(path: string): void;
  /** 外部/文件树重命名:同步标签路径 */
  renameTabPath(from: string, to: string, meta?: DocumentMeta | null): void;
  /** 按库恢复标签(启动时用) */
  restoreTabs(docs: OpenTabInput[], active: string | null): void;
  /** 清空全部标签(切库时用) */
  resetTabs(): void;
  /** 更新当前激活标签与镜像字段(编辑动作走这里) */
  patchActive(patch: TabPatch): void;
  /** 更新指定标签(用于后台标签保存/外部同步) */
  patchTab(path: string, patch: TabPatch): void;
  /** 磁盘内容变化:按标签分别判定重载/冲突 */
  applyDiskChange(path: string, content: string): void;
  /** 冲突条「重新加载磁盘版本」:重置当前标签草稿但保持编辑态 */
  reloadActive(content: string): void;
  setTabDialog(d: TabDialogState | null): void;
  setMeta(meta: DocumentMeta | null): void;
  setHeadings(h: Heading[]): void;
  setRecent(arr: DocumentMeta[]): void;
  toggleTheme(): void;
  setTheme(t: ThemeName): void;
  /** 设置主题偏好(三态);system 时立即按当前系统主题解析生效值 */
  setThemeMode(m: ThemeMode): void;
  toggleZen(): void;
  setSidebarOpen(v: boolean): void;
  setTocVisible(v: boolean): void;
  setPanelTab(t: PanelTab): void;
  setOutlinerTab(t: OutlinerTab): void;
  setFindOpen(v: boolean): void;
  setFindQuery(q: string): void;
  /** 由 Viewer 在完成高亮后回写,供查找条显示命中数与当前位置 */
  setFindState(total: number, index: number): void;
  setRenderMs(ms: number): void;
  setFontSize(n: number): void;
  setReadingWidth(n: number): void;
  setFontFamily(f: 'sans' | 'serif'): void;
  setFocusLine(v: boolean): void;
  toggleFocusLine(): void;
  setTypewriter(v: boolean): void;
  toggleTypewriter(): void;
  setSpeakRate(n: number): void;
  setSpeakVoice(v: string): void;
  setTranslateOnlineEnabled(v: boolean): void;
  setTranslateEndpoint(v: string): void;
  setTranslateModel(v: string): void;
  setTranslateApiKey(v: string): void;
  setBinding(action: ShortcutAction, combo: string): void;
  resetBindings(): void;

  /* --- 编辑 ---
     只保留纯 setter:进入/退出编辑、草稿、保存回写这些**有逻辑**的动作
     放在 editor/actions.ts,随编辑器 chunk 按需加载。
     原因很实际:首屏红线只剩 0.2KB,而 App 只需要 setConflict 分流 watcher。 */
  setSaving(v: boolean): void;
  setSaveError(msg: string): void;
  setConflict(c: { incoming: string } | null): void;
  setAutoSave(v: boolean): void;
  setSplitRatio(n: number): void;

}

const saved = {
  fontSize: Number(localStorage.getItem('windmd-fontSize') ?? 17),
  readingWidth: Number(localStorage.getItem('windmd-width') ?? 720),
  fontFamily: (localStorage.getItem('windmd-font') as 'sans' | 'serif' | null) ?? 'sans',
  focusLine: localStorage.getItem('windmd-focus') === '1',
  typewriter: localStorage.getItem('windmd-typewriter') === '1',
  speakRate: clampRate(Number(localStorage.getItem('windmd-speakRate') ?? 0)),
  speakVoice: localStorage.getItem('windmd-speakVoice') ?? '',
  translateOnlineEnabled: localStorage.getItem('windmd-translate-online') === '1',
  translateEndpoint: localStorage.getItem('windmd-translate-endpoint') ?? '',
  translateModel: localStorage.getItem('windmd-translate-model') ?? '',
  translateApiKey: localStorage.getItem('windmd-translate-key') ?? '',
  outlinerTab: (localStorage.getItem('windmd-outliner-tab') as OutlinerTab | null) ?? 'toc',
  autoSave: localStorage.getItem('windmd-autosave') !== '0',
  splitRatio: clampRatio(Number(localStorage.getItem('windmd-split') ?? 50)),
};

/** 系统是否深色(无 matchMedia 的环境按浅色) */
function systemDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

/**
 * 主题偏好:优先读三态键;没有则沿用旧版显式主题键做迁移;
 * 两者都没有(全新用户)默认跟随系统。
 */
function savedThemeMode(): ThemeMode {
  const mode = localStorage.getItem('windmd-theme-mode');
  if (mode === 'light' || mode === 'dark' || mode === 'system') return mode;
  const legacy = localStorage.getItem('windmd-theme');
  if (legacy === 'light' || legacy === 'dark') return legacy;
  return 'system';
}

/** 偏好 → 生效主题 */
function resolveTheme(mode: ThemeMode): ThemeName {
  return mode === 'system' ? (systemDark() ? 'dark' : 'light') : mode;
}

/** 语速限幅:落库的脏值不该拖垮后端 */
function clampRate(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(-10, Math.min(10, Math.round(n)));
}

/** 分栏比例限幅:两侧都不能被拖到看不见 */
export function clampRatio(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(30, Math.min(70, Math.round(n)));
}

/**
 * 读取快捷键绑定:localStorage 覆盖 + 默认合并。
 * 合并而非替换 —— 新增动作自动拿到默认绑定,旧配置不失效;
 * 存了非法值的条目回退默认,脏数据不拖垮匹配。
 */
function loadBindings(): Record<ShortcutAction, string> {
  const out = { ...DEFAULT_BINDINGS };
  try {
    const raw = localStorage.getItem('windmd-keys');
    if (raw) {
      // 先做版本迁移:旧默认 ctrl+e(主题)要换成 ctrl+shift+e,
      // 并把 ctrl+e 交给新增的编辑动作
      const saved = migrateBindings(JSON.parse(raw) as Record<string, unknown>, DEFAULT_BINDINGS);
      for (const a of ACTION_ORDER) {
        const v = saved[a];
        if (typeof v === 'string' && v.trim()) out[a] = v.trim().toLowerCase();
      }
    }
  } catch {
    /* 坏 JSON 用默认 */
  }
  return out;
}

/* ---------------- 标签:纯函数工具 ---------------- */

function createTab(path: string, content: string, meta: DocumentMeta | null): DocTab {
  return {
    path,
    content,
    meta,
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
  };
}

/** 标签 → 顶层镜像字段(activePath = 激活标签路径) */
function mirrorOf(tab: DocTab | null) {
  if (!tab) {
    return {
      activePath: null,
      content: '',
      meta: null,
      headings: [] as Heading[],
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
    };
  }
  return {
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
  };
}

/** 更新当前激活标签 + 顶层镜像;未建标签时(测试种子态)只更新顶层字段 */
function syncActive(s: WindMDState, patch: TabPatch): Partial<WindMDState> {
  if (!s.activePath) return { ...patch };
  const has = s.tabs.some((t) => t.path === s.activePath);
  const tabs = has ? s.tabs.map((t) => (t.path === s.activePath ? { ...t, ...patch } : t)) : s.tabs;
  return { ...patch, tabs };
}

/** 更新指定路径的标签;是当前标签时同步镜像,不是则只动标签数组 */
function syncTab(s: WindMDState, path: string, patch: TabPatch): Partial<WindMDState> {
  const has = s.tabs.some((t) => t.path === path);
  if (!has) {
    return s.activePath === path ? { ...patch } : {};
  }
  const tabs = s.tabs.map((t) => (t.path === path ? { ...t, ...patch } : t));
  return s.activePath === path ? { ...patch, tabs } : { tabs };
}

const tabsStorageKey = (root: string) => `windmd-tabs:${root}`;

/** 把当前标签列表按库记到 localStorage(重启后恢复) */
function persistTabs(tabs: DocTab[], activePath: string | null): void {
  const root = useStore.getState().vault?.root;
  if (!root) return;
  try {
    localStorage.setItem(tabsStorageKey(root), JSON.stringify({ paths: tabs.map((t) => t.path), active: activePath }));
  } catch {
    /* 存储不可用:只影响重启恢复,不影响当前会话 */
  }
}

/** 读取某库上次的标签列表;没有记录返回 null(与「打开了但全部关闭」区分) */
export function readSavedTabs(root: string): SavedTabs | null {
  try {
    const raw = localStorage.getItem(tabsStorageKey(root));
    if (!raw) return null;
    const data = JSON.parse(raw) as { paths?: unknown; active?: unknown };
    if (!Array.isArray(data.paths)) return null;
    const paths = data.paths.filter((p): p is string => typeof p === 'string' && p.length > 0);
    const active = typeof data.active === 'string' ? data.active : null;
    return { paths, active };
  } catch {
    return null;
  }
}

export const useStore = create<WindMDState>((set, get) => ({
  vault: null,
  tabs: [],
  tabDialog: null,
  activePath: null,
  content: '',
  meta: null,
  headings: [],
  recentFiles: [],

  theme: resolveTheme(savedThemeMode()),
  themeMode: savedThemeMode(),
  zen: false,
  sidebarOpen: true,
  tocVisible: true,
  panelTab: 'files',
  outlinerTab: saved.outlinerTab,
  findOpen: false,
  findQuery: '',
  findTotal: 0,
  findIndex: 0,
  renderMs: 0,

  fontSize: saved.fontSize,
  readingWidth: saved.readingWidth,
  fontFamily: saved.fontFamily,
  focusLine: saved.focusLine,
  typewriter: saved.typewriter,
  speakRate: saved.speakRate,
  speakVoice: saved.speakVoice,
  translateOnlineEnabled: saved.translateOnlineEnabled,
  translateEndpoint: saved.translateEndpoint,
  translateModel: saved.translateModel,
  translateApiKey: saved.translateApiKey,
  bindings: loadBindings(),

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
  autoSave: saved.autoSave,
  splitRatio: saved.splitRatio,

  // 记住上次库路径,重启后免去重新选择(路径失效时由启动流程回退到选择框)
  setVault: (v) => {
    if (v) localStorage.setItem('windmd-vault', v.root);
    set({ vault: v });
  },
  openDoc: (path, content, meta) => {
    if (!path) return;
    set((s) => {
      const existing = s.tabs.find((t) => t.path === path);
      if (existing) return existing.path === s.activePath ? {} : mirrorOf(existing);
      const tab = createTab(path, content, meta);
      return { tabs: [...s.tabs, tab], ...mirrorOf(tab) };
    });
    persistTabs(get().tabs, get().activePath);
  },
  switchTab: (path) => {
    const tab = get().tabs.find((t) => t.path === path);
    if (!tab || get().activePath === path) return;
    set(mirrorOf(tab));
    persistTabs(get().tabs, get().activePath);
  },
  closeTab: (path) => {
    if (!get().tabs.some((t) => t.path === path)) return;
    set((s) => {
      const idx = s.tabs.findIndex((t) => t.path === path);
      const tabs = s.tabs.filter((_, i) => i !== idx);
      if (s.activePath !== path) return { tabs };
      // 关闭当前标签后激活原位置右侧的标签,没有则左侧
      const next = tabs[idx] ?? tabs[idx - 1] ?? null;
      return { tabs, ...mirrorOf(next) };
    });
    persistTabs(get().tabs, get().activePath);
  },
  renameTabPath: (from, to, meta) => {
    if (from === to) return;
    let changed = false;
    set((s) => {
      const idx = s.tabs.findIndex((t) => t.path === from);
      if (idx === -1) return {};
      changed = true;
      const tab = s.tabs[idx];
      const nextMeta = meta ?? (tab.meta ? { ...tab.meta, path: to } : null);
      const nextTab: DocTab = { ...tab, path: to, meta: nextMeta };
      const tabs = s.tabs.map((t, i) => (i === idx ? nextTab : t));
      if (s.activePath === from) return { tabs, ...mirrorOf(nextTab) };
      return { tabs };
    });
    if (changed) persistTabs(get().tabs, get().activePath);
  },
  restoreTabs: (docs, active) => {
    const tabs = docs.map((d) => createTab(d.path, d.content, d.meta));
    const activeTab = tabs.find((t) => t.path === active) ?? tabs[0] ?? null;
    set({ tabs, ...mirrorOf(activeTab) });
    persistTabs(get().tabs, get().activePath);
  },
  resetTabs: () => set({ tabs: [], tabDialog: null, ...mirrorOf(null) }),
  patchActive: (patch) => set((s) => syncActive(s, patch)),
  patchTab: (path, patch) => set((s) => syncTab(s, path, patch)),
  applyDiskChange: (path, content) =>
    set((s) => {
      const tab = s.tabs.find((t) => t.path === path);
      if (!tab) {
        // 兼容未建标签的种子态(测试直接写入顶层字段)
        if (s.activePath !== path) return {};
        if (!s.editing) {
          if (content === s.content) return {};
          return {
            content,
            draft: content,
            previewSource: content,
            baseline: content,
            lastWritten: null,
            dirty: false,
            conflict: null,
            headings: [],
          };
        }
        const verdict = decideExternalChange(
          { draft: s.draft, baseline: s.baseline, lastWritten: s.lastWritten, saving: s.saving },
          content,
        );
        if (verdict === 'reload') {
          return {
            content,
            draft: content,
            previewSource: content,
            baseline: content,
            lastWritten: null,
            dirty: false,
            conflict: null,
            headings: [],
          };
        }
        if (verdict === 'conflict') return { conflict: { incoming: content } };
        return {};
      }
      const reloadPatch: TabPatch = {
        content,
        draft: content,
        previewSource: content,
        baseline: content,
        lastWritten: null,
        dirty: false,
        saving: false,
        saveError: '',
        conflict: null,
        headings: [],
      };
      if (!tab.editing) {
        if (content === tab.content) return {};
        return syncTab(s, path, reloadPatch);
      }
      const verdict = decideExternalChange(
        { draft: tab.draft, baseline: tab.baseline, lastWritten: tab.lastWritten, saving: tab.saving },
        content,
      );
      if (verdict === 'reload') return syncTab(s, path, reloadPatch);
      if (verdict === 'conflict') return syncTab(s, path, { conflict: { incoming: content } });
      return {};
    }),
  reloadActive: (content) =>
    set((s) => {
      if (!s.activePath) return {};
      return syncActive(s, {
        content,
        draft: content,
        previewSource: content,
        baseline: content,
        lastWritten: null,
        dirty: false,
        saving: false,
        saveError: '',
        conflict: null,
      });
    }),
  setTabDialog: (tabDialog) => set({ tabDialog }),
  setMeta: (meta) => set((s) => syncActive(s, { meta })),
  setHeadings: (headings) => set((s) => syncActive(s, { headings })),
  setRecent: (recentFiles) => set({ recentFiles }),
  toggleTheme: () => {
    // 按当前生效主题取反:即便正处于「跟随系统」,点击也落到显式值,
    // 否则用户连点两下看起来毫无变化
    const t: ThemeName = get().theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('windmd-theme-mode', t);
    set({ themeMode: t, theme: t });
  },
  setTheme: (t) => {
    localStorage.setItem('windmd-theme-mode', t);
    set({ themeMode: t, theme: t });
  },
  setThemeMode: (m) => {
    localStorage.setItem('windmd-theme-mode', m);
    set({ themeMode: m, theme: resolveTheme(m) });
  },
  toggleZen: () => set((s) => ({ zen: !s.zen })),
  setSidebarOpen: (v) => set({ sidebarOpen: v }),
  setTocVisible: (v) => set({ tocVisible: v }),
  setPanelTab: (t) => set({ panelTab: t }),
  setOutlinerTab: (t) => {
    localStorage.setItem('windmd-outliner-tab', t);
    set({ outlinerTab: t });
  },
  setFindOpen: (v) => set(v ? { findOpen: true } : { findOpen: false, findQuery: '', findTotal: 0, findIndex: 0 }),
  setFindQuery: (q) => set({ findQuery: q }),
  setFindState: (findTotal, findIndex) => set({ findTotal, findIndex }),
  setRenderMs: (ms) => set({ renderMs: ms }),
  setFontSize: (n) => {
    localStorage.setItem('windmd-fontSize', String(n));
    set({ fontSize: n });
  },
  setReadingWidth: (n) => {
    localStorage.setItem('windmd-width', String(n));
    set({ readingWidth: n });
  },
  setFontFamily: (f) => {
    localStorage.setItem('windmd-font', f);
    set({ fontFamily: f });
  },
  setFocusLine: (v) => {
    localStorage.setItem('windmd-focus', v ? '1' : '0');
    set({ focusLine: v });
  },
  toggleFocusLine: () => {
    const v = !get().focusLine;
    localStorage.setItem('windmd-focus', v ? '1' : '0');
    set({ focusLine: v });
  },
  setTypewriter: (v) => {
    localStorage.setItem('windmd-typewriter', v ? '1' : '0');
    set({ typewriter: v });
  },
  toggleTypewriter: () => {
    const v = !get().typewriter;
    localStorage.setItem('windmd-typewriter', v ? '1' : '0');
    set({ typewriter: v });
  },
  setSpeakRate: (n) => {
    const v = clampRate(n);
    localStorage.setItem('windmd-speakRate', String(v));
    set({ speakRate: v });
  },
  setSpeakVoice: (v) => {
    localStorage.setItem('windmd-speakVoice', v);
    set({ speakVoice: v });
  },
  setTranslateOnlineEnabled: (v) => {
    localStorage.setItem('windmd-translate-online', v ? '1' : '0');
    set({ translateOnlineEnabled: v });
  },
  setTranslateEndpoint: (v) => {
    localStorage.setItem('windmd-translate-endpoint', v);
    set({ translateEndpoint: v });
  },
  setTranslateModel: (v) => {
    localStorage.setItem('windmd-translate-model', v);
    set({ translateModel: v });
  },
  setTranslateApiKey: (v) => {
    localStorage.setItem('windmd-translate-key', v);
    set({ translateApiKey: v });
  },
  setBinding: (action, combo) => {
    const next = { ...get().bindings, [action]: combo };
    localStorage.setItem('windmd-keys', JSON.stringify(next));
    set({ bindings: next });
  },
  resetBindings: () => {
    localStorage.removeItem('windmd-keys');
    set({ bindings: { ...DEFAULT_BINDINGS } });
  },

  /* --- 编辑:纯 setter(同步更新激活标签记录) --- */
  setSaving: (v) => set((s) => syncActive(s, { saving: v })),
  setSaveError: (msg) => set((s) => syncActive(s, { saveError: msg, saving: false })),
  setConflict: (c) => set((s) => syncActive(s, { conflict: c })),
  setAutoSave: (v) => {
    localStorage.setItem('windmd-autosave', v ? '1' : '0');
    set({ autoSave: v });
  },
  setSplitRatio: (n) => {
    const v = clampRatio(n);
    localStorage.setItem('windmd-split', String(v));
    set({ splitRatio: v });
  },
}));

/* --- 跟随系统:偏好为 system 时,系统明暗变化要同步到生效主题 --- */
const darkMql =
  typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
darkMql?.addEventListener?.('change', (e) => {
  if (useStore.getState().themeMode === 'system') {
    useStore.setState({ theme: e.matches ? 'dark' : 'light' });
  }
});
