/**
 * 文件监视事件 → 标签同步(懒加载模块,只在磁盘变化时载入)。
 *
 * 逐个已打开标签读盘并交给 store 判定(重载 / 冲突);读取失败的标签
 * 尝试在同批事件的新路径里按内容匹配出「外部改名」,匹配不到则按删除关闭。
 */
import { getBackend } from './ipc';
import { useStore } from './store';
import type { DocumentMeta } from './types';

const isMarkdown = (p: string) => /\.(md|markdown|mdown|txt)$/i.test(p);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 保存瞬间文件可能短暂被占用/替换:失败后稍等再试一次,避免误判删除 */
async function readWithRetry(b: Awaited<ReturnType<typeof getBackend>>, path: string) {
  try {
    return await b.readFile(path);
  } catch {
    await sleep(120);
    return b.readFile(path);
  }
}

export async function syncChangedPaths(paths: string[]): Promise<void> {
  const state = useStore.getState();
  const changed = new Set(paths);

  // 没有标签(测试种子态):沿用旧的单文档处理
  if (!state.tabs.length) {
    const active = state.activePath;
    if (!active || !changed.has(active)) return;
    try {
      const b = await getBackend();
      const f = await b.readFile(active);
      useStore.getState().applyDiskChange(active, f.content);
    } catch {
      /* 读取失败(删除/改名):忽略 */
    }
    return;
  }

  const targets = state.tabs.filter((t) => changed.has(t.path)).map((t) => t.path);
  if (!targets.length) return;

  const b = await getBackend();
  const missing: string[] = [];
  await Promise.all(
    targets.map(async (path) => {
      try {
        const f = await readWithRetry(b, path);
        useStore.getState().applyDiskChange(path, f.content);
      } catch {
        missing.push(path);
      }
    }),
  );
  if (!missing.length) return;

  // 候选新路径:同批事件里未打开过的文档
  const candidates = paths.filter(
    (p) => isMarkdown(p) && !state.tabs.some((t) => t.path === p),
  );
  const candidateContents = new Map<string, string>();
  for (const cand of candidates) {
    try {
      const f = await b.readFile(cand);
      candidateContents.set(cand, f.content);
    } catch {
      /* 候选已再次变化:跳过 */
    }
  }

  for (const oldPath of missing) {
    const tab = useStore.getState().tabs.find((t) => t.path === oldPath);
    if (!tab) continue;
    let matched: string | null = null;
    for (const [cand, content] of candidateContents) {
      if (content === tab.baseline || content === tab.draft || content === tab.content) {
        matched = cand;
        break;
      }
    }
    if (matched) {
      candidateContents.delete(matched);
      let meta: DocumentMeta | null = null;
      try {
        meta = await b.getMeta(matched);
      } catch {
        /* 索引还没跟上:保留标签旧 meta 并改路径即可 */
      }
      useStore.getState().renameTabPath(oldPath, matched, meta);
    } else {
      useStore.getState().closeTab(oldPath);
    }
  }
}
