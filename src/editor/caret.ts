/**
 * 编辑光标/选区/源码滚动位置记忆:按文档路径存,切换标签后原样恢复。
 * 只存在内存(会话内);数量等于打开过的标签数,不随输入增长。
 */
export interface CaretState {
  start: number;
  end: number;
  scrollTop: number;
}

const memory = new Map<string, CaretState>();

export function rememberCaret(path: string, state: CaretState): void {
  memory.set(path, state);
}

export function recallCaret(path: string): CaretState | undefined {
  return memory.get(path);
}

export function forgetCaret(path: string): void {
  memory.delete(path);
}
