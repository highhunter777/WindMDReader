/**
 * 编辑态的动作(进入/退出、草稿、预览、保存回写)。
 *
 * 为什么不在 store 里:这些动作只被编辑器与保存器调用,而 store 属于首屏。
 * 把它们留在 store 会把编辑相关的判断逻辑一起打进 entry
 * (实测超红线 3.5KB)。抽出来后,App 只保留一个 `setConflict` 就能分流 watcher。
 *
 * 每个标签独立记忆编辑态、草稿、基准与冲突,切换标签不丢草稿也不互相覆盖。
 * 约定:调用方需确保已进入编辑态;这里不做二次守卫以外的副作用。
 */
import { useStore } from '../store';

/** 进入编辑:以当前正文为草稿起点 */
export function startEditing(): void {
  const s = useStore.getState();
  if (!s.activePath || s.editing) return;
  s.patchActive({
    editing: true,
    draft: s.content,
    previewSource: s.content,
    baseline: s.content,
    lastWritten: null,
    dirty: false,
    saveError: '',
    conflict: null,
  });
  // 编辑时收起焦点行/打字机:它们按正文段落计算,分栏下会误伤预览侧
  useStore.setState({ focusLine: false, typewriter: false });
}

/** 退出编辑(调用前应先 flush;冲突态一并收起) */
export function stopEditing(): void {
  useStore.getState().patchActive({ editing: false, conflict: null });
}

/**
 * 输入:更新草稿与脏标记。
 * 冲突态的处理:用户继续编辑即视为「保留我的内容」,冲突条让路 ——
 * 否则一个已经不可能回滚的歧义提示会一直挂着。
 */
export function setDraft(next: string): void {
  const s = useStore.getState();
  if (!s.editing) return;
  s.patchActive({
    draft: next,
    dirty: next !== s.baseline,
    conflict: s.conflict && next !== s.conflict.incoming ? null : s.conflict,
  });
}

/** 把草稿推给预览(防抖后由 EditorPane 调用;保存成功时也会直接调用) */
export function refreshPreview(source?: string): void {
  const s = useStore.getState();
  s.patchActive({ previewSource: source ?? s.draft });
}

/**
 * 保存成功回写。
 *
 * 同步更新 `content`:退出编辑后阅读态直接用它,不必再读盘一次
 * (少一次 I/O,也避免读盘失败导致「刚保存的内容看不见」)。
 *
 * `path` 允许显式传入:保存进行中用户可能已切到别的标签,
 * 此时回写的应是发起保存的那一篇,而不是当前激活标签。
 */
export function markSaved(snapshot: string, path?: string): void {
  const s = useStore.getState();
  const target = path ?? s.activePath;
  if (!target) return;
  const draft =
    target === s.activePath ? s.draft : (s.tabs.find((t) => t.path === target)?.draft ?? snapshot);
  s.patchTab(target, {
    baseline: snapshot,
    lastWritten: snapshot,
    dirty: draft !== snapshot,
    savedAt: Date.now(),
    saving: false,
    saveError: '',
    previewSource: snapshot,
    content: snapshot,
  });
}
