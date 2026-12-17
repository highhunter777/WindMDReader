/**
 * 正文区顶部的文档标签栏(多标签)。
 *
 * 独立文件 + 独立样式:TabBar 在 App 里懒加载,首屏只保留一个 Suspense 壳,
 * 标签切换条与未保存确认弹窗都不进首屏 entry。
 */
import { useEffect } from 'react';
import { X } from 'lucide-react';
import { useStore } from '../store';
import { answerTabDialog, requestCloseTab } from '../tabs';
import './tabbar.css';

const baseName = (path: string) => path.split('/').pop() ?? path;

export function TabBar() {
  const tabs = useStore((s) => s.tabs);
  const activePath = useStore((s) => s.activePath);
  const zen = useStore((s) => s.zen);
  const dialog = useStore((s) => s.tabDialog);
  const switchTab = useStore((s) => s.switchTab);

  /* 弹窗打开时 Esc 取消(捕获阶段,避免被全局 Esc 快捷键抢走) */
  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      answerTabDialog('cancel');
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [dialog]);

  const names = (dialog?.paths ?? []).map(
    (p) => tabs.find((t) => t.path === p)?.meta?.title ?? baseName(p),
  );

  return (
    <>
      {!zen && tabs.length > 0 && (
        <div className="tabbar" role="tablist" aria-label="打开的文档">
          {tabs.map((tab) => {
            const active = tab.path === activePath;
            return (
              <div
                key={tab.path}
                role="tab"
                aria-selected={active}
                tabIndex={0}
                className={`doc-tab ${active ? 'active' : ''}`}
                title={tab.path}
                onClick={() => switchTab(tab.path)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    switchTab(tab.path);
                  }
                }}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    void requestCloseTab(tab.path);
                  }
                }}
              >
                {tab.dirty && <span className="doc-tab-dirty" title="未保存" />}
                <span className="doc-tab-title">{tab.meta?.title ?? baseName(tab.path)}</span>
                <button
                  className="doc-tab-close"
                  title="关闭标签 (Ctrl+W)"
                  onClick={(e) => {
                    e.stopPropagation();
                    void requestCloseTab(tab.path);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {dialog && (
        <div className="tab-dialog-overlay">
          <div className="tab-dialog" role="dialog" aria-modal="true" aria-label="未保存的标签">
            <h3>{dialog.mode === 'close' ? '关闭未保存的标签？' : '切换库前处理未保存的标签'}</h3>
            <p className="tab-dialog-text">
              {dialog.mode === 'close'
                ? `「${names[0] ?? ''}」有未保存的修改，关闭前要保存吗？`
                : `以下 ${names.length} 个标签有未保存的修改：${names.join('、')}`}
            </p>
            {dialog.error && <p className="tab-dialog-error">{dialog.error}</p>}
            <div className="tab-dialog-actions">
              <button className="primary" onClick={() => answerTabDialog('save')}>
                {dialog.mode === 'vault' ? '全部保存' : '保存'}
              </button>
              <button onClick={() => answerTabDialog('discard')}>
                {dialog.mode === 'vault' ? '全部不保存' : '不保存'}
              </button>
              <button onClick={() => answerTabDialog('cancel')}>取消</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default TabBar;
