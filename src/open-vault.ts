/**
 * 「打开库」的统一收尾流程。
 *
 * 入口共用同一套逻辑:启动(复用 remembered 路径、外部文件或弹选择框)、
 * 快捷键 Ctrl+O、文件树「打开库」按钮、欢迎页「打开库」按钮、文件关联唤起。
 * 收尾 = 记住库 → 切到文件页签 → 列近期文件 → 恢复该库上次的标签
 * (首次打开无记忆时回落到最近一篇 / 内置示例;空库保持无文档状态)。
 *
 * 所有切库操作串行执行:启动流程与「运行中双击文档」可能并发,
 * 若交错完成,后开始的会被先开始的覆盖。
 */
import { getBackend } from './ipc';
import { readSavedTabs, useStore, type OpenTabInput } from './store';
import type { VaultInfo } from './types';

/** 内置示例文档:空库时给用户一个可读的东西 */
export const SAMPLE_DOC = '欢迎使用 WindMD.md';

let vaultQueue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = vaultQueue.then(task);
  // 队列自身吞掉失败,避免一次打开失败卡死后续操作;调用方仍能拿到 reject
  vaultQueue = run.catch(() => {});
  return run;
}

/** 路径归一化:统一斜杠、去尾斜杠、忽略大小写(Windows 路径不区分大小写) */
function normalizeDir(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function parentDirOf(abs: string): string {
  const norm = abs.replace(/\\/g, '/').replace(/\/+$/, '');
  const i = norm.lastIndexOf('/');
  return normalizeDir(i > 0 ? norm.slice(0, i) : norm);
}

/** 文件所在目录是否就是当前库根:是则后端不会切库 */
function inCurrentVault(root: string, absPath: string): boolean {
  return normalizeDir(root) === parentDirOf(absPath);
}

/** 批量读盘;已删除/不可读的路径直接跳过(不阻塞其它标签恢复) */
async function readDocs(paths: string[]): Promise<OpenTabInput[]> {
  const b = await getBackend();
  const docs = await Promise.all(
    paths.map(async (path) => {
      try {
        const [f, meta] = await Promise.all([b.readFile(path), b.getMeta(path)]);
        return { path: f.path, content: f.content, meta };
      } catch {
        return null;
      }
    }),
  );
  return docs.filter((d): d is OpenTabInput => d !== null);
}

/**
 * 库就绪后的收尾(选择框由调用方或本模块另一个导出负责)。
 * `switchTab=false` 供启动流程使用:索引/读盘期间用户可能已切到搜索页签,
 * 收尾不应把用户的选择抢回「文件」。
 */
export async function loadVaultContents(
  v: VaultInfo,
  preferredPath?: string,
  switchTab = true,
): Promise<void> {
  const s = useStore.getState();
  const prevRoot = s.vault?.root;
  s.setVault(v);
  // 切库才清空标签;同库内重新走收尾(不应发生在正常入口)保留现有标签
  if (prevRoot !== v.root) s.resetTabs();
  if (switchTab) s.setPanelTab('files');
  const b = await getBackend();
  const recent = await b.recentFiles(10);
  s.setRecent(recent);

  const saved = readSavedTabs(v.root);
  const savedPaths = saved?.paths ?? [];
  const paths = preferredPath && !savedPaths.includes(preferredPath)
    ? [...savedPaths, preferredPath]
    : savedPaths;

  if (paths.length) {
    const docs = await readDocs(paths);
    if (docs.length) {
      const wanted = preferredPath ?? saved?.active ?? null;
      const active = wanted && docs.some((d) => d.path === wanted) ? wanted : docs[0].path;
      useStore.getState().restoreTabs(docs, active);
      return;
    }
    // 指定/保存的标签全部不可读:指定文件按旧行为记一次错误;有记忆则保持无文档
    if (preferredPath) console.error(`无法打开文档:${preferredPath}`);
    if (saved) return;
    if (preferredPath) return;
  }

  // 该库有记忆但列表为空 = 上次用户明确关掉了全部标签 → 保持欢迎页
  if (saved) return;

  // 首次打开该库(无标签记忆):沿用旧行为打开最近一篇或内置示例
  const target = recent[0]?.path ?? SAMPLE_DOC;
  try {
    const f = await b.readFile(target);
    const meta = await b.getMeta(target);
    useStore.getState().openDoc(f.path, f.content, meta);
  } catch (e) {
    // 空库/示例缺失不是错误:保持无文档状态,欢迎页会引导用户新建
    if (recent.length > 0) console.error(e);
  }
}

/** 复用上次的库;路径失效时 reject,由启动流程回退到选择框 */
export function openSavedVault(path: string): Promise<void> {
  return enqueue(async () => {
    const v = await (await getBackend()).openVault(path);
    await loadVaultContents(v, undefined, false);
  });
}

/**
 * 弹系统选择框打开库;用户取消时静默返回(调用方无需区分取消与失败)。
 * 启动流程传 `false`,避免收尾覆盖用户已切换的面板页签。
 * 切库前先处理当前库未保存的标签(保存 / 不保存 / 取消)。
 */
export function openVaultWithPicker(switchTab = true): Promise<void> {
  return enqueue(async () => {
    const { confirmVaultSwitch } = await import('./tabs');
    if (!(await confirmVaultSwitch())) return;
    try {
      const v = await (await getBackend()).openVault();
      await loadVaultContents(v, undefined, switchTab);
    } catch {
      /* 用户取消选择:维持现状(欢迎页/文件树可见) */
    }
  });
}

/** 文件关联/命令行传入的绝对路径:以所在目录为库,并定位到该文件 */
export function openPathFromOS(path: string): Promise<void> {
  return enqueue(async () => {
    const b = await getBackend();
    const before = useStore.getState();
    const sameVault = before.vault ? inCurrentVault(before.vault.root, path) : false;
    if (!sameVault) {
      // 可能要切库:先处理当前库未保存的标签;用户取消则不再打开
      const { confirmVaultSwitch } = await import('./tabs');
      if (!(await confirmVaultSwitch())) return;
    }
    const opened = await b.openPath(path);
    const s = useStore.getState();
    if (s.vault?.root === opened.vault.root) {
      // 同一篇文档已在当前标签:不重复读盘
      if (s.activePath === opened.path) return;
      // 同库里再次双击/外部打开:开新标签(已开则激活)
      const f = await b.readFile(opened.path);
      const meta = await b.getMeta(opened.path);
      s.openDoc(f.path, f.content, meta);
      return;
    }
    await loadVaultContents(opened.vault, opened.path);
  });
}
