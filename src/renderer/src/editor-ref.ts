import type { EditorState } from '@milkdown/kit/prose/state';
import type { TextMatch } from './find-replace';
import type { FindTextSegment } from './find-replace-doc';
import { isLargeMarkdownTab, selectViewMode, useStore, type Tab } from './stores/useStore';

export interface TextReplacement extends TextMatch {
  text: string;
}

export interface EditorHandle {
  getMarkdown: () => string;
  /** 仅返回尚未上报的真实正文编辑；无待同步编辑时保留原始 Markdown。 */
  getPendingMarkdown: () => string | null;
  /** 立即上报当前编辑，后续延迟通知以本次上报的正文为准。 */
  flushPendingChanges: () => void;
  getSelectedMarkdown: () => string;
  setMarkdown: (md: string) => void;
  /** 清空隐藏所见即所得编辑器内容以释放大文档内存，不触发文档变更回调。 */
  clear: () => void;
  /// 以整篇替换的方式写入正文，作为一次可撤销编辑提交（不清空撤销历史）。
  replaceDocumentUndoable: (md: string) => void;
  skipFrontmatterIfSelected: () => void;
  getEditorState: () => EditorState | null;
  setEditorState: (state: EditorState) => void;
  getMarkdownFromState: (state: EditorState) => string;
  scrollToPos: (pos: number) => void;
  getScrollContainer: () => HTMLElement | null;
  getScrollTop: () => number;
  setScrollTop: (top: number) => void;
  undo: () => void;
  redo: () => void;
  toggleBold: () => void;
  toggleItalic: () => void;
  toggleStrike: () => void;
  toggleInlineCode: () => void;
  wrapHeading: (level: number) => void;
  wrapBulletList: () => void;
  wrapOrderedList: () => void;
  wrapTaskList: () => void;
  insertCodeBlock: () => void;
  insertLink: (href: string, title?: string) => void;
  insertTable: () => void;
  /// 在光标处插入纯文本（替换当前选区），不改变所在块结构。
  insertText: (text: string) => void;
  /// 删除光标所在的整行（文本块；列表项内容时删除整个列表项）。表格内不执行。
  deleteLine: () => void;
  /// 在光标所在表格指定方向加行/列。
  addTableLine: (kind: 'row' | 'col', position: 'before' | 'after') => void;
  /// 删除光标所在行/列。
  deleteTableLine: (kind: 'row' | 'col') => void;
  /// 选中光标所在的整个表格。
  selectTable: () => void;
  /// 复制光标所在的整个表格。
  copyTable: () => void;
  findTextMatches: (query: string) => readonly TextMatch[];
  getFindSegments: () => readonly FindTextSegment[];
  getSelection: () => TextMatch;
  showFindScope: (scope: TextMatch | null) => void;
  replaceTextMatches: (replacements: readonly TextReplacement[]) => number;
  showTextMatches: (matches: readonly TextMatch[], activeIndex: number) => void;
  replaceTextMatch: (match: TextMatch, replacement: string) => boolean;
  replaceAllTextMatches: (matches: readonly TextMatch[], replacement: string) => number;
  focus: () => void;
}

export const editorHandle: { current: EditorHandle | null } = { current: null };

/** 读取文件操作所需的最新标签，仅活动的可编辑所见即所得文档需要先上报输入。 */
export function readTabWithPendingEdits(tabId: string): Tab | undefined {
  const state = useStore.getState();
  const tab = state.tabs.find((item) => item.id === tabId);
  if (
    !tab ||
    tab.id !== state.activeTabId ||
    tab.isStartPage ||
    tab.externalUpdatePending ||
    selectViewMode(state) !== 'wysiwyg' ||
    isLargeMarkdownTab(tab)
  )
    return tab;
  editorHandle.current?.flushPendingChanges();
  return useStore.getState().tabs.find((item) => item.id === tabId);
}
