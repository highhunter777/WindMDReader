/**
 * 标签运行时动作:关闭未保存标签的确认、按标签保存、切库前处理未保存草稿。
 *
 * 确认弹窗是受控的:这里把请求写进 store.tabDialog,并返回一个 Promise;
 * UI 组件渲染弹窗,用户点选后调用 answerTabDialog 回传结果。
 */
import { getBackend } from './ipc';
import { errMsg } from './ipc/errors';
import { useStore, type DocTab } from './store';

export type TabDialogChoice = 'save' | 'discard' | 'cancel';

let resolver: ((choice: TabDialogChoice) => void) | null = null;

/** UI 弹窗按钮回调:Escape 视为取消 */
export function answerTabDialog(choice: TabDialogChoice): void {
  const r = resolver;
  resolver = null;
  useStore.getState().setTabDialog(null);
  r?.(choice);
}

function ask(mode: 'close' | 'vault', paths: string[], error = ''): Promise<TabDialogChoice> {
  return new Promise((resolve) => {
    resolver = resolve;
    useStore.getState().setTabDialog({ mode, paths, error });
  });
}

function isDirty(tab: Pick<DocTab, 'dirty' | 'draft' | 'baseline'>): boolean {
  return tab.dirty || tab.draft !== tab.baseline;
}

/** 逐篇保存指定标签;失败时把错误落到对应标签并返回第一个错误 */
async function saveTabs(paths: string[]): Promise<{ ok: boolean; error: string }> {
  for (const path of paths) {
    const tab = useStore.getState().tabs.find((t) => t.path === path);
    if (!tab || !isDirty(tab)) continue;
    const snapshot = tab.draft;
    useStore.getState().patchTab(path, { saving: true, saveError: '' });
    try {
      const b = await getBackend();
      await b.writeFile(path, snapshot);
      const cur = useStore.getState().tabs.find((t) => t.path === path);
      useStore.getState().patchTab(path, {
        content: snapshot,
        baseline: snapshot,
        previewSource: snapshot,
        lastWritten: snapshot,
        dirty: (cur?.draft ?? snapshot) !== snapshot,
        saving: false,
        saveError: '',
        savedAt: Date.now(),
        conflict: null,
      });
    } catch (e) {
      const msg = errMsg(e);
      useStore.getState().patchTab(path, { saving: false, saveError: msg });
      return { ok: false, error: msg };
    }
  }
  return { ok: true, error: '' };
}

/** 关闭标签:无未保存修改直接关;有则弹窗确认保存 / 不保存 / 取消 */
export async function requestCloseTab(path: string): Promise<void> {
  const tab = useStore.getState().tabs.find((t) => t.path === path);
  if (!tab) return;
  if (!isDirty(tab)) {
    useStore.getState().closeTab(path);
    return;
  }
  let choice = await ask('close', [path]);
  while (choice === 'save') {
    const res = await saveTabs([path]);
    if (res.ok) break;
    choice = await ask('close', [path], `保存失败:${res.error}`);
  }
  if (choice === 'cancel') return;
  useStore.getState().closeTab(path);
}

/**
 * 切换库前处理未保存标签:返回 true 表示可以继续切库,
 * false 表示用户取消或保存失败(留在当前库)。
 */
export async function confirmVaultSwitch(): Promise<boolean> {
  const dirty = useStore
    .getState()
    .tabs.filter(isDirty)
    .map((t) => t.path);
  if (!dirty.length) return true;
  let choice = await ask('vault', dirty);
  while (choice === 'save') {
    const res = await saveTabs(dirty);
    if (res.ok) return true;
    choice = await ask('vault', dirty, `保存失败:${res.error}`);
  }
  return choice === 'discard';
}
