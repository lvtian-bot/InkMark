import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { EditorState as SourceEditorState } from '@codemirror/state';
import { MilkdownProvider } from '@milkdown/react';
import { Editor } from './components/Editor';
import { StatusBar } from './components/StatusBar';
import { Outline } from './components/Outline';
import { FileTree } from './components/FileTree';
import { TabBar } from './components/TabBar';
import { Toolbar } from './components/Toolbar';
import { StartPage } from './components/StartPage';
import { ConfirmDialog } from './components/ConfirmDialog';
import { FindReplaceBar } from './components/FindReplaceBar';
import { ExternalUpdateBanner } from './components/ExternalUpdateBanner';
import { LargeDocumentBanner } from './components/LargeDocumentBanner';
import { ExportProgressDialog } from './components/ExportProgressDialog';
import { useTheme } from './hooks/useTheme';
import { useEditorFont } from './hooks/useEditorFont';
import { useEditorWidth } from './hooks/useEditorWidth';
import { useFile } from './hooks/useFile';
import { useDraftRecovery } from './hooks/useDraftRecovery';
import { useExport } from './hooks/useExport';
import { useFileTree } from './hooks/useFileTree';
import { useResizablePanel } from './hooks/useResizablePanel';
import { useFindReplace } from './hooks/useFindReplace';
import { useOutline } from './hooks/useOutline';
import { useWordCount } from './hooks/useWordCount';
import {
  isLargeMarkdownTab,
  tabDocumentPath,
  resolveTabViewMode,
  selectIsReadOnly,
  selectViewMode,
  useStore,
} from './stores/useStore';
import { I18nProvider, t as tt, useI18n } from './i18n';
import { tabDisplayName } from './tab-name';
import { isThemeId, type Heading } from './types';
import type { WorkspaceEntry } from './types';
import { editorHandle } from './editor-ref';
import { extractReadableMarkdownText } from './large-markdown-chunks';
import { largeReaderHandle, readLargeReaderScrollTop } from './large-reader-ref';
import { readTabScrollTop, scrollPositionUpdate } from './editor-position';
import { sourceEditorHandle } from './source-editor-ref';
import { editorStateCache } from './editor-state-cache';
import { confirmDialog, promptDialog } from './confirm-dialog';
import { isImageUploadInProgress } from './image-upload';
import { followDocumentLinkHref } from './document-link';
import { comboMatchesEvent } from './shortcut-recorder';
import { serializeDoc } from './source-document';
import { EDITOR_BUILTIN_COMBOS, EDITOR_SHORTCUT_ACTIONS } from '../../shared/shortcuts';
import {
  hasOpenableDocumentExtension,
  isLargeMarkdownContent,
  resolveDocumentKind,
} from '../../shared/openable-document';
import { runEditorCommand } from './editor-commands';
import type { MessageKey } from '../../shared/i18n';
import {
  findTabsUnderPath,
  findTabsWithPendingExternalUpdate,
  decideDeleteWarning,
} from './file-tree-actions';
import { parentDirectory } from '../../shared/file-tree-follow';
import {
  completeWorkspaceDocumentName,
  ensureUniqueFileName,
  validateWorkspaceDocumentName,
  type WorkspaceFileNameIssue,
} from '../../shared/workspace-file-name';
import type { WorkspaceFileOpError } from '../../shared/workspace-file-name';

// 源码模式与低频对话框拆成独立 chunk，避免它们的代码（CodeMirror 全家桶等）
// 拖慢启动首帧；首次使用时按需加载。查找替换等高频路径不懒加载。
const SourceEditor = lazy(() =>
  import('./components/SourceEditor').then((m) => ({ default: m.SourceEditor })),
);
const LargeMarkdownReader = lazy(() =>
  import('./components/LargeMarkdownReader').then((m) => ({ default: m.LargeMarkdownReader })),
);
const SettingsDialog = lazy(() =>
  import('./components/SettingsDialog').then((m) => ({ default: m.SettingsDialog })),
);
const UpdateDialog = lazy(() =>
  import('./components/UpdateDialog').then((m) => ({ default: m.UpdateDialog })),
);

// 文件树操作失败原因 → 提示文案键
const FILE_NAME_ISSUE_MESSAGE: Record<WorkspaceFileNameIssue, MessageKey> = {
  empty: 'fileTree.errorNameEmpty',
  'invalid-chars': 'fileTree.errorNameInvalidChars',
  'reserved-name': 'fileTree.errorNameReserved',
  'trailing-dot-or-space': 'fileTree.errorNameTrailing',
  'hidden-name': 'fileTree.errorNameHidden',
  'unsupported-extension': 'fileTree.errorNameExtension',
};

const FILE_OP_ERROR_MESSAGE: Record<WorkspaceFileOpError, MessageKey> = {
  'invalid-name': 'fileTree.errorNameInvalidChars',
  exists: 'fileTree.errorNameExists',
  'parent-missing': 'fileTree.errorOpFailed',
  'source-missing': 'fileTree.errorOpFailed',
  // conflict 在重命名入口有带文件名的专门提示，此处仅为类型完备的兜底
  conflict: 'fileTree.errorOpFailed',
  'io-error': 'fileTree.errorOpFailed',
};

function AppContent() {
  const { themeId, setThemeId } = useTheme();
  const { t } = useI18n();
  useEditorFont();
  useEditorWidth();
  const { updateOutline, updateSourceOutline } = useOutline();
  const { updateWordCount, updateSourceWordCount, updateRawWordCount } = useWordCount();
  const setOutline = useStore((s) => s.setOutline);

  const activeTabId = useStore((s) => s.activeTabId);
  const isDirty = useStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.isDirty ?? false);
  const isStartPage = useStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.isStartPage ?? false,
  );
  const outlineWidth = useStore((s) => s.outlineWidth);
  const toolbarVisible = useStore((s) => s.toolbarVisible);
  const toolbarWidth = useStore((s) => s.toolbarWidth);
  const outlineVisible = useStore((s) => s.outlineVisible);
  const fileTreeVisible = useStore((s) => s.fileTreeVisible);
  const panelLayout = useStore((s) => s.panelLayout);
  const fileTreeWidth = useStore((s) => s.fileTreeWidth);
  const shortcuts = useStore((s) => s.shortcuts);
  const editorShortcuts = useStore((s) => s.editorShortcuts);
  const setFileTreeVisible = useStore((s) => s.setFileTreeVisible);
  const setFileTreeWidth = useStore((s) => s.setFileTreeWidth);
  // 单一布局字段派生两侧位置:outline-left → 大纲左/文件树右;outline-right 反之。
  // 两侧天然互斥,不会出现同侧并列。
  const outlineSide = panelLayout === 'outline-left' ? 'left' : 'right';
  const fileTreeSide = panelLayout === 'outline-left' ? 'right' : 'left';
  const activeFilePath = useStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.filePath ?? null,
  );
  const externalUpdatePending = useStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.externalUpdatePending ?? false,
  );
  const activeTabIsLargeMarkdown = useStore((s) =>
    isLargeMarkdownTab(s.tabs.find((t) => t.id === s.activeTabId)),
  );
  const viewMode = useStore(selectViewMode);
  const isLargeReaderActive = !isStartPage && viewMode === 'wysiwyg' && activeTabIsLargeMarkdown;
  const activeTabSourceContent = useStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.sourceContent ?? '',
  );
  const activeTabDocPath = useStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    return tab ? tabDocumentPath(tab) : null;
  });
  const activeTabWysiwygScrollTop = useStore(
    (s) => s.tabs.find((t) => t.id === s.activeTabId)?.wysiwygScrollTop ?? 0,
  );
  const activeTabIsText = useStore((s) => {
    const tab = s.tabs.find((item) => item.id === s.activeTabId);
    return !!tab && resolveDocumentKind(tabDocumentPath(tab)) === 'text';
  });
  const setOutlineWidth = useStore((s) => s.setOutlineWidth);
  const toggleViewMode = useStore((s) => s.toggleViewMode);
  const setActiveTab = useStore((s) => s.setActiveTab);
  const updateTab = useStore((s) => s.updateTab);
  const setSourceContent = useStore((s) => s.setSourceContent);
  const setStartPage = useStore((s) => s.setStartPage);
  const [isUpdateOpen, setIsUpdateOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [largeDocHighlightNonce, setLargeDocHighlightNonce] = useState(0);
  // 文件树重命名/删除改动主进程最近记录后递增,通知挂载中的开始页重拉列表
  const [recentRefreshKey, setRecentRefreshKey] = useState(0);
  const pendingFindReplaceRef = useRef<'find' | 'replace' | null>(null);

  const switchingRef = useRef(false);
  const prevTabIdRef = useRef(activeTabId);
  const viewModeRef = useRef(viewMode);
  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);
  // 当前标签实际展示用的模式。切换标签时新旧标签的展示模式可能不同
  // （纯文本标签强制源码），捕获旧标签状态必须按它展示过的模式取编辑器。
  const displayedModeRef = useRef(viewMode);
  // 标签切换引起的有效模式翻转已由标签切换 effect 完成编辑器同步，
  // 模式切换 effect 对新标签是冗余且会拿错内容，置位跳过一次。
  const suppressModeEffectRef = useRef(false);

  useEffect(() => {
    // 首帧后空闲时预取源码模式 chunk：与上面的 lazy() 同一 import 说明符，
    // 模块已缓存后用户首次切换源码模式无需等待加载。
    const idleId = window.requestIdleCallback(() => {
      void import('./components/SourceEditor');
    });
    return () => window.cancelIdleCallback(idleId);
  }, []);

  const triggerLargeDocEditHint = useCallback(() => {
    setLargeDocHighlightNonce((n) => n + 1);
  }, []);

  const setMarkdown = useCallback((md: string) => {
    if (!editorHandle.current) return false;
    editorHandle.current.setMarkdown(md);
    return selectViewMode(useStore.getState()) === 'wysiwyg' && !switchingRef.current;
  }, []);

  const refreshSourceMetadata = useCallback(
    (state: SourceEditorState) => {
      updateSourceOutline(state);
      updateSourceWordCount(state, true);
    },
    [updateSourceOutline, updateSourceWordCount],
  );
  const fileOps = useFile(setMarkdown, viewMode, refreshSourceMetadata);
  useDraftRecovery();
  const { exportDocument: runExport } = useExport();
  const fileTree = useFileTree(activeFilePath);

  // 文档内链接跳转：以链接所在文档的磁盘路径为基准解析相对地址；
  // 文件读取、同文件去重激活与丢失提示复用 openFilePath 全套流程。
  const handleFollowLink = useCallback(
    (href: string) => {
      const state = useStore.getState();
      const sourceTab = state.tabs.find((tab) => tab.id === state.activeTabId);
      const sourceFilePath = sourceTab ? tabDocumentPath(sourceTab) : null;
      void followDocumentLinkHref(href, sourceFilePath, {
        resolveDocumentLink: (request) => window.inkmark.resolveDocumentLink(request),
        openFilePath: async (path) => {
          await fileOps.openFilePath(path);
        },
        openExternalUrl: (url) => {
          window.inkmark.openExternalUrl(url);
        },
      });
    },
    [fileOps],
  );

  // 文件树基础操作：名称输入与删除确认在此编排，目录刷新由 useFileTree
  // 的操作方法负责；操作成功后同步已打开标签并打开新建的文档。
  const handleFileTreeCreateDocument = useCallback(
    async (dirPath: string): Promise<void> => {
      const folderName = dirPath.split(/[/\\]/).pop() ?? dirPath;
      const siblingNames = (fileTree.dirCache.get(dirPath) ?? []).map((entry) => entry.name);
      const defaultName = ensureUniqueFileName(
        `${t('fileTree.newDocumentDefaultName')}.md`,
        siblingNames,
      ).slice(0, -3);
      const inputName = await promptDialog(
        t('fileTree.createDocumentTitle'),
        t('fileTree.createDocumentPrompt', { folder: folderName }),
        { defaultValue: defaultName, confirmLabel: t('fileTree.createAction') },
      );
      if (inputName === null) return;
      // 对话框打开期间用户可能已切换到其他文件夹(跟随换根),在已看不见的
      // 目录里创建还会把用户拽回去;静默中止
      if (!fileTree.isPathInCurrentRoot(dirPath)) return;
      const name = completeWorkspaceDocumentName(inputName);
      const issue = validateWorkspaceDocumentName(name);
      if (issue) {
        await confirmDialog(t('fileTree.createDocumentTitle'), t(FILE_NAME_ISSUE_MESSAGE[issue]), [
          t('common.ok'),
        ]);
        return;
      }
      const result = await fileTree.createDocumentInDir(dirPath, name);
      if ('error' in result) {
        await confirmDialog(
          t('fileTree.createDocumentTitle'),
          t(FILE_OP_ERROR_MESSAGE[result.error]),
          [t('common.ok')],
        );
        return;
      }
      await fileOps.openFilePath(result.path);
    },
    [fileTree, fileOps, t],
  );

  const handleFileTreeRenameFile = useCallback(
    async (entry: WorkspaceEntry): Promise<void> => {
      // 图片上传已捕获当前文档路径,重命名会让附件写入旧位置,须等待完成
      if (isImageUploadInProgress()) {
        await confirmDialog(t('confirm.imageSaving'), t('confirm.imageSavingFileOps'), [
          t('common.ok'),
        ]);
        return;
      }
      const affectedTabs = findTabsUnderPath(useStore.getState().tabs, entry.absolutePath);
      if (findTabsWithPendingExternalUpdate(affectedTabs).length > 0) {
        await confirmDialog(
          t('fileTree.renameTitle'),
          t('fileTree.pendingExternalUpdate', { name: entry.name }),
          [t('common.ok')],
        );
        return;
      }
      const newName = await promptDialog(
        t('fileTree.renameTitle'),
        t('fileTree.renamePrompt', { name: entry.name }),
        { defaultValue: entry.name, confirmLabel: t('fileTree.renameAction') },
      );
      if (newName === null || newName === entry.name) return;
      // 对话框打开期间用户可能已切换到其他文件夹(跟随换根),目标就此从树中
      // 消失;静默中止,不再作用于不可见目标
      if (!fileTree.isPathInCurrentRoot(entry.absolutePath)) return;
      // 对话框打开期间磁盘可能已被外部改动,执行前以最新标签状态复核,
      // 避免重命名沿用旧基线后静默覆盖未见过的外部版本。
      const liveAffected = findTabsUnderPath(useStore.getState().tabs, entry.absolutePath);
      if (findTabsWithPendingExternalUpdate(liveAffected).length > 0) {
        await confirmDialog(
          t('fileTree.renameTitle'),
          t('fileTree.pendingExternalUpdate', { name: entry.name }),
          [t('common.ok')],
        );
        return;
      }
      const issue = validateWorkspaceDocumentName(newName);
      if (issue) {
        await confirmDialog(t('fileTree.renameTitle'), t(FILE_NAME_ISSUE_MESSAGE[issue]), [
          t('common.ok'),
        ]);
        return;
      }
      const parentDir = parentDirectory(entry.absolutePath);
      if (!parentDir) return;
      // 带上打开标签的磁盘基线：编辑过的标签会清掉外部更新标志但故意保留
      // 旧基线（让下次保存冲突），只有主进程核对磁盘修改时间一致才放行，
      // 否则存在未处理的外部版本，重命名会把基线洗掉导致静默覆盖
      const baselineTab = liveAffected.find((tab) => tab.fileMtime != null);
      const renameTabIds = liveAffected.map((tab) => tab.id);
      // 重命名会改变文档类型并触发模式翻转：先把可见编辑器里尚未上报的
      // 最新内容刷进标签正文，避免类型翻转后迟到通知被拒而丢失键入。
      const state0 = useStore.getState();
      const activeTab0 = state0.tabs.find((tab) => tab.id === state0.activeTabId);
      if (
        activeTab0 &&
        renameTabIds.includes(activeTab0.id) &&
        selectViewMode(state0) === 'wysiwyg' &&
        !isLargeMarkdownTab(activeTab0)
      ) {
        // 刷新的正文可能包含 Milkdown 尚未上报的键入：类型翻转后迟到通知
        // 会被拒绝，因此刷新后必须标记未保存并交给自动保存，否则关闭时
        // 静默丢失。内容与已存正文一致（干净文档重命名）时不标脏。
        const flushed = editorHandle.current?.getMarkdown() ?? activeTab0.sourceContent;
        updateTab(activeTab0.id, {
          sourceContent: flushed,
          isDirty: flushed !== activeTab0.sourceContent ? true : activeTab0.isDirty,
        });
      }
      // 重命名执行期间抑制自动保存:主进程已移动文件而标签路径尚未更新时,
      // 待存定时器若触发会把内容写回旧路径、重新创建旧文件
      fileOps.suppressAutoSaveForTabs(renameTabIds);
      const result = await fileTree.renameEntry(
        entry.absolutePath,
        parentDir,
        newName,
        baselineTab?.fileMtime ?? null,
      );
      if ('error' in result) {
        // 未发生重命名,恢复排期继续按原路径自动保存
        fileOps.restoreAutoSaveForTabs(renameTabIds);
        if (result.error === 'conflict') {
          await confirmDialog(
            t('fileTree.renameTitle'),
            t('fileTree.pendingExternalUpdate', { name: entry.name }),
            [t('common.ok')],
          );
          return;
        }
        await confirmDialog(t('fileTree.renameTitle'), t(FILE_OP_ERROR_MESSAGE[result.error]), [
          t('common.ok'),
        ]);
        return;
      }
      fileOps.renameTabFile(entry.absolutePath, result.path, result.mtime);
      // 标签已指向新路径,解除抑制——仍脏的标签恢复排期后按新路径自动保存
      fileOps.restoreAutoSaveForTabs(renameTabIds);
      // 主进程最近记录已迁移,挂载中的开始页重拉列表
      setRecentRefreshKey((key) => key + 1);
    },
    [fileTree, fileOps, t, updateTab],
  );

  const handleFileTreeDeleteEntry = useCallback(
    async (entry: WorkspaceEntry): Promise<void> => {
      // 图片上传依赖目录中的旧路径,删除会中断写入甚至留下空目录,须等待完成
      if (isImageUploadInProgress()) {
        await confirmDialog(t('confirm.imageSaving'), t('confirm.imageSavingFileOps'), [
          t('common.ok'),
        ]);
        return;
      }
      const warning = decideDeleteWarning(useStore.getState().tabs, entry.absolutePath);
      if (warning === 'external-pending') {
        await confirmDialog(
          t('fileTree.deleteTitle'),
          t('fileTree.pendingExternalUpdate', { name: entry.name }),
          [t('common.ok')],
        );
        return;
      }
      const body =
        warning === 'dirty-open'
          ? t('fileTree.deleteDirtyConfirm', { name: entry.name })
          : t('fileTree.deleteConfirm', { name: entry.name });
      // 危险操作默认聚焦取消，确认键统一放在第二位
      const choice = await confirmDialog(
        t('fileTree.deleteTitle'),
        body,
        [
          t('common.cancel'),
          warning === 'dirty-open' ? t('fileTree.deleteAnyway') : t('fileTree.deleteAction'),
        ],
        { defaultId: 0, cancelId: 0 },
      );
      if (choice !== 1) return;
      // 确认框打开期间状态可能已变化，执行删除前以最新标签状态复核:
      // 外部改动到达时终止;刚输入的编辑延迟上报把标签变为未保存时,
      // 原确认没有警示内容丢失，必须补一次强确认
      const liveWarning = decideDeleteWarning(useStore.getState().tabs, entry.absolutePath);
      if (liveWarning === 'external-pending') {
        await confirmDialog(
          t('fileTree.deleteTitle'),
          t('fileTree.pendingExternalUpdate', { name: entry.name }),
          [t('common.ok')],
        );
        return;
      }
      if (liveWarning === 'dirty-open' && warning !== 'dirty-open') {
        const reconfirm = await confirmDialog(
          t('fileTree.deleteTitle'),
          t('fileTree.deleteDirtyConfirm', { name: entry.name }),
          [t('common.cancel'), t('fileTree.deleteAnyway')],
          { defaultId: 0, cancelId: 0 },
        );
        if (reconfirm !== 1) return;
      }
      // 切根核验放在全部确认框之后、执行之前:任一对话框打开期间用户都可
      // 能经 Ctrl+Tab 切换活动文档使跟随换根,目标就此从树中消失,静默中止
      if (!fileTree.isPathInCurrentRoot(entry.absolutePath)) return;
      const parentDir = parentDirectory(entry.absolutePath);
      if (!parentDir) return;
      const affectedTabs = findTabsUnderPath(useStore.getState().tabs, entry.absolutePath);
      const affectedIds = affectedTabs.map((tab) => tab.id);
      // 暂停受影响标签的自动保存(取消既有定时器且期间不再排期):移入回收站
      // 期间(网络盘可能数秒)的编辑保持未保存状态,保留的标签才能经「另存为」救回
      fileOps.suppressAutoSaveForTabs(affectedIds);
      // 记录此刻受影响标签的正文快照:期间正文发生变化的部分未经过警示,
      // 删除完成后保留不关
      const contentBefore = new Map(
        affectedTabs.map((tab) => [tab.id, tab.sourceContent] as const),
      );
      // 携带全部受影响打开文档的磁盘基线(目录删除时其内文档同样受保护):
      // 任一存在未处理的外部版本即拒绝,不让"只警示了用户自己修改"的确认
      // 连带丢弃未见过的外部内容
      const baselines = affectedTabs
        .filter((tab) => tab.filePath !== null && tab.fileMtime !== null)
        .map((tab) => ({ path: tab.filePath!, mtime: tab.fileMtime! }));
      const outcome = await fileTree.trashEntry(entry.absolutePath, parentDir, baselines);
      if (outcome !== 'ok') {
        // 删除未发生,恢复自动保存并为仍脏的标签重新排期
        fileOps.restoreAutoSaveForTabs(affectedIds);
        if (outcome === 'conflict') {
          await confirmDialog(
            t('fileTree.deleteTitle'),
            t('fileTree.pendingExternalUpdate', { name: entry.name }),
            [t('common.ok')],
          );
        } else {
          await confirmDialog(t('fileTree.deleteTitle'), t('fileTree.errorOpFailed'), [
            t('common.ok'),
          ]);
        }
        return;
      }
      const keptTabs = fileOps.forceCloseTabsUnderPath(entry.absolutePath, contentBefore);
      if (keptTabs.length > 0) {
        await confirmDialog(t('fileTree.deleteTitle'), t('fileTree.deleteKeptDirty'), [
          t('common.ok'),
        ]);
      }
      // 主进程最近记录已清理,挂载中的开始页重拉列表
      setRecentRefreshKey((key) => key + 1);
    },
    [fileTree, fileOps, t],
  );

  const { closeRoot: closeFileTreeRoot } = fileTree;
  const findReplace = useFindReplace({
    activeTabId,
    viewMode,
    isLargeReader: isLargeReaderActive,
  });
  const {
    close: closeFindReplace,
    isOpen: isFindReplaceOpen,
    notifyContentChanged: notifyFindContentChanged,
    open: openFindReplace,
  } = findReplace;

  const requestFindReplace = useCallback(
    (withReplace: boolean) => {
      const state = useStore.getState();
      const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
      if (
        activeTab &&
        !activeTab.isStartPage &&
        selectViewMode(state) === 'wysiwyg' &&
        isLargeMarkdownTab(activeTab)
      ) {
        pendingFindReplaceRef.current = withReplace ? 'replace' : 'find';
        state.setViewMode('source');
        return;
      }
      openFindReplace(withReplace);
    },
    [openFindReplace],
  );

  const handleLargeReaderInit = useCallback(
    (headings: Heading[], content: string) => {
      notifyFindContentChanged();
      setOutline(headings);
      updateRawWordCount(extractReadableMarkdownText(content), true);
    },
    [notifyFindContentChanged, setOutline, updateRawWordCount],
  );

  const handleDocChange = useCallback(
    (doc: unknown, markdown: string) => {
      const state = useStore.getState();
      const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
      // 所见即所得编辑器隐藏或大文档只读阅读期间，拒绝迟到或误触发的编辑通知覆盖源码真源。
      if (
        selectViewMode(state) !== 'wysiwyg' ||
        selectIsReadOnly(state) ||
        isLargeMarkdownTab(activeTab)
      )
        return;
      notifyFindContentChanged();
      if (switchingRef.current) return;
      if (activeTab && markdown !== activeTab.sourceContent) {
        setSourceContent(markdown);
        fileOps.markDirty();
      }
      updateOutline(doc);
      updateWordCount(doc);
    },
    [fileOps, notifyFindContentChanged, setSourceContent, updateOutline, updateWordCount],
  );

  const handleDocInit = useCallback(
    (doc: unknown) => {
      const state = useStore.getState();
      const activeTab = state.tabs.find((t) => t.id === state.activeTabId);
      if (isLargeMarkdownTab(activeTab)) return;
      notifyFindContentChanged();
      updateOutline(doc);
      updateWordCount(doc, true);
    },
    [notifyFindContentChanged, updateOutline, updateWordCount],
  );

  const handleSourceChange = useCallback(
    (state: SourceEditorState) => {
      if (selectIsReadOnly(useStore.getState())) return;
      setSourceContent(serializeDoc(state));
      fileOps.markDirty();
      notifyFindContentChanged();
      updateSourceOutline(state);
      updateSourceWordCount(state);
    },
    [
      fileOps,
      notifyFindContentChanged,
      setSourceContent,
      updateSourceOutline,
      updateSourceWordCount,
    ],
  );

  useLayoutEffect(() => {
    if (prevTabIdRef.current === activeTabId) return;
    if (isImageUploadInProgress()) {
      setActiveTab(prevTabIdRef.current);
      void confirmDialog(tt('confirm.imageSaving'), tt('confirm.imageSavingSwitchTab'), [
        tt('common.ok'),
      ]);
      return;
    }
    const oldTabId = prevTabIdRef.current;
    const newTabId = activeTabId;
    const newTab = useStore.getState().tabs.find((t) => t.id === newTabId);
    if (!newTab) {
      prevTabIdRef.current = newTabId;
      return;
    }

    // 目标模式按目标标签同步推导：布局 effect 早于 viewModeRef 的被动更新，
    // 直接读 ref 会拿到旧模式，把受限标签内容先装进所见即所得再经序列化搬运。
    const targetMode = resolveTabViewMode(newTab, useStore.getState().viewMode);
    const oldTab = useStore.getState().tabs.find((item) => item.id === oldTabId);
    const oldTabUsesLargeReader = isLargeMarkdownTab(oldTab);
    const newTabUsesLargeReader = isLargeMarkdownTab(newTab);
    // 旧标签此前展示用的模式：切到纯文本会强制源码，两个模式可能不同，
    // 此时两个编辑器的内容分属新旧两个标签，捕获必须按展示模式取。
    const captureMode = displayedModeRef.current;
    if (targetMode === 'wysiwyg' && !newTabUsesLargeReader && !editorHandle.current) {
      prevTabIdRef.current = activeTabId;
      return;
    }

    let oldTabWasLarge = false;
    if (oldTab) {
      const oldTabSkippedWysiwyg =
        oldTab.isStartPage ||
        resolveDocumentKind(tabDocumentPath(oldTab)) === 'text' ||
        oldTabUsesLargeReader;
      const scrollTop =
        captureMode === 'source'
          ? (sourceEditorHandle.current?.getScrollTop() ?? 0)
          : oldTabUsesLargeReader
            ? (readLargeReaderScrollTop(oldTabId) ?? oldTab.wysiwygScrollTop)
            : (editorHandle.current?.getScrollTop() ?? 0);
      // 切走时编辑器仍展示旧标签。只读取尚未上报的输入，未编辑时保留原始 Markdown。
      const pendingMarkdown =
        captureMode === 'wysiwyg' && !oldTabSkippedWysiwyg && !oldTab.externalUpdatePending
          ? editorHandle.current?.getPendingMarkdown()
          : null;
      const sourceContent =
        captureMode === 'source'
          ? (sourceEditorHandle.current?.getValue() ?? oldTab.sourceContent)
          : (pendingMarkdown ?? oldTab.sourceContent);
      oldTabWasLarge = oldTabUsesLargeReader || isLargeMarkdownContent(sourceContent);
      if (captureMode === 'source') {
        const state = sourceEditorHandle.current?.getEditorState();
        if (state) editorStateCache.capture(oldTabId, 'source', sourceContent, state);
      } else {
        const state = editorHandle.current?.getEditorState();
        // 文本/大文档只读旧标签不同步所见即所得编辑器缓存。
        if (state && !oldTabSkippedWysiwyg && !oldTabWasLarge) {
          editorStateCache.capture(oldTabId, 'wysiwyg', sourceContent, state);
        }
      }
      updateTab(oldTabId, {
        sourceContent,
        isDirty:
          oldTab.isDirty || (pendingMarkdown != null && pendingMarkdown !== oldTab.sourceContent),
        ...scrollPositionUpdate(captureMode, scrollTop),
      });
    }

    switchingRef.current = true;

    // 仅在目标标签使用 Milkdown 所见即所得编辑时才装载它；
    // 源码模式、开始页与超过 1 MB 的只读预览标签均跳过 Milkdown。
    if (targetMode === 'wysiwyg' && !newTab.isStartPage && !newTabUsesLargeReader) {
      const savedState = editorStateCache.restore(newTabId, 'wysiwyg', newTab.sourceContent);
      if (savedState) {
        editorHandle.current?.setEditorState(savedState);
      } else {
        editorHandle.current?.setMarkdown(newTab.sourceContent);
      }
      editorHandle.current?.skipFrontmatterIfSelected();
    } else if (
      newTab.isStartPage ||
      (captureMode === 'wysiwyg' &&
        !oldTabUsesLargeReader &&
        (oldTabWasLarge || newTabUsesLargeReader))
    ) {
      editorHandle.current?.clear();
    }

    if (targetMode === 'source') {
      const savedSourceState = editorStateCache.restore(newTabId, 'source', newTab.sourceContent);
      if (savedSourceState) {
        sourceEditorHandle.current?.setEditorState(savedSourceState);
      } else {
        sourceEditorHandle.current?.setValue(newTab.sourceContent, {
          preserveLineSeparator: resolveDocumentKind(tabDocumentPath(newTab)) === 'text',
          plainText: resolveDocumentKind(tabDocumentPath(newTab)) === 'text',
        });
      }
    }

    switchingRef.current = false;

    if (targetMode === 'source') {
      const sourceState = sourceEditorHandle.current?.getEditorState();
      if (sourceState) {
        updateSourceOutline(sourceState);
        updateSourceWordCount(sourceState, true);
      }
    } else if (!newTab.isStartPage && !newTabUsesLargeReader) {
      const doc = editorHandle.current?.getEditorState()?.doc;
      if (doc) {
        updateOutline(doc);
        updateWordCount(doc, true);
      }
    }

    requestAnimationFrame(() => {
      if (viewModeRef.current !== targetMode) return;
      const scrollTop = readTabScrollTop(newTab, targetMode);
      if (targetMode === 'source') {
        sourceEditorHandle.current?.setScrollTop(scrollTop);
      } else if (newTabUsesLargeReader) {
        largeReaderHandle.current?.setScrollTop(scrollTop);
      } else {
        editorHandle.current?.setScrollTop(scrollTop);
      }
    });

    displayedModeRef.current = targetMode;
    if (captureMode !== targetMode) suppressModeEffectRef.current = true;

    prevTabIdRef.current = newTabId;
  }, [
    activeTabId,
    setActiveTab,
    updateTab,
    updateOutline,
    updateSourceOutline,
    updateSourceWordCount,
    updateWordCount,
  ]);

  const prevModeRef = useRef(viewMode);
  useEffect(() => {
    const prev = prevModeRef.current;
    // 有效模式因标签切换而翻转时，编辑器同步已由标签切换 effect 完成；
    // 此时源码编辑器还持有上一个标签的内容，再跑一遍会把它的正文写进新标签。
    if (suppressModeEffectRef.current) {
      suppressModeEffectRef.current = false;
      prevModeRef.current = viewMode;
      displayedModeRef.current = viewMode;
      return;
    }
    if (prev === viewMode) return;
    prevModeRef.current = viewMode;
    const tabId = useStore.getState().activeTabId;
    const currentTab = useStore.getState().tabs.find((item) => item.id === tabId);
    const currentTabIsLarge = isLargeMarkdownTab(currentTab);
    const scrollTop =
      prev === 'source'
        ? (sourceEditorHandle.current?.getScrollTop() ?? 0)
        : currentTabIsLarge
          ? (readLargeReaderScrollTop(tabId) ?? currentTab?.wysiwygScrollTop ?? 0)
          : (editorHandle.current?.getScrollTop() ?? 0);
    updateTab(tabId, scrollPositionUpdate(prev, scrollTop));
    switchingRef.current = true;
    if (viewMode === 'source') {
      const tab = useStore.getState().tabs.find((item) => item.id === tabId);
      const tabIsText = !!tab && resolveDocumentKind(tabDocumentPath(tab)) === 'text';
      const tabSkippedWysiwyg = !!tab && (tabIsText || isLargeMarkdownTab(tab));
      const md = tabSkippedWysiwyg
        ? tab.sourceContent
        : (editorHandle.current?.getMarkdown() ?? '');
      const state = editorHandle.current?.getEditorState();
      const largeContent = isLargeMarkdownContent(md);
      if (state && !tabSkippedWysiwyg && !largeContent) {
        editorStateCache.capture(tabId, 'wysiwyg', md, state);
      }
      if (largeContent && !tabSkippedWysiwyg) {
        editorHandle.current?.clear();
      }
      setSourceContent(md);
      const sourceState = editorStateCache.restore(tabId, 'source', md);
      if (sourceState) {
        sourceEditorHandle.current?.setEditorState(sourceState);
      } else {
        sourceEditorHandle.current?.setValue(md, {
          preserveLineSeparator: tabIsText,
          plainText: tabIsText,
        });
      }
    } else {
      const tab = useStore.getState().tabs.find((item) => item.id === tabId);
      const tabIsText = !!tab && resolveDocumentKind(tabDocumentPath(tab)) === 'text';
      const md = sourceEditorHandle.current?.getValue() ?? tab?.sourceContent ?? '';
      const state = sourceEditorHandle.current?.getEditorState();
      if (state) editorStateCache.capture(tabId, 'source', md, state);
      setSourceContent(md);
      if (!tabIsText && isLargeMarkdownContent(md)) {
        // 超过 1 MB 的文档切回所见即所得时走分块只读预览，并清空可能残留的旧 Milkdown 状态。
        editorHandle.current?.clear();
      } else {
        const wysiwygState = editorStateCache.restore(tabId, 'wysiwyg', md);
        if (wysiwygState) {
          editorHandle.current?.setEditorState(wysiwygState);
        } else {
          editorHandle.current?.setMarkdown(md);
        }
      }
    }
    switchingRef.current = false;
    if (viewMode === 'source') {
      const state = sourceEditorHandle.current?.getEditorState();
      if (state) {
        updateSourceOutline(state);
        updateSourceWordCount(state, true);
      }
    } else {
      const latestTab = useStore.getState().tabs.find((item) => item.id === tabId);
      if (!isLargeMarkdownTab(latestTab)) {
        const doc = editorHandle.current?.getEditorState()?.doc;
        if (doc) {
          updateOutline(doc);
          updateWordCount(doc, true);
        }
      }
    }

    const activeTab = useStore.getState().tabs.find((tab) => tab.id === tabId);
    const targetScrollTop = activeTab ? readTabScrollTop(activeTab, viewMode) : 0;
    requestAnimationFrame(() => {
      if (viewModeRef.current !== viewMode) return;
      if (viewMode === 'source') {
        sourceEditorHandle.current?.setScrollTop(targetScrollTop);
      } else if (isLargeMarkdownTab(activeTab)) {
        largeReaderHandle.current?.setScrollTop(targetScrollTop);
      } else {
        editorHandle.current?.setScrollTop(targetScrollTop);
      }
    });
    displayedModeRef.current = viewMode;
  }, [
    setSourceContent,
    updateTab,
    updateOutline,
    updateSourceOutline,
    updateSourceWordCount,
    updateWordCount,
    viewMode,
  ]);

  useEffect(() => {
    if (viewMode === 'source' && pendingFindReplaceRef.current !== null) {
      const pending = pendingFindReplaceRef.current;
      pendingFindReplaceRef.current = null;
      openFindReplace(pending === 'replace');
    }
  }, [openFindReplace, viewMode]);

  useEffect(() => {
    if (window.inkmark.syncSourceMode) {
      window.inkmark.syncSourceMode(viewMode === 'source');
    }
  }, [viewMode]);

  useEffect(() => {
    if (window.inkmark.syncDocumentKind) {
      window.inkmark.syncDocumentKind(activeTabIsText);
    }
  }, [activeTabIsText]);

  // 源码偏好下重命名导致文档类型变化时，生效模式不变、各同步 effect 都不
  // 运行：此处重建源码编辑器状态（扩展随类型更换），并清掉旧类型的缓存。
  const prevKindRef = useRef<{ tabId: string; isText: boolean } | null>(null);
  useEffect(() => {
    const state = useStore.getState();
    const tab = state.tabs.find((item) => item.id === state.activeTabId);
    if (!tab) return;
    const isText = resolveDocumentKind(tabDocumentPath(tab)) === 'text';
    const prev = prevKindRef.current;
    prevKindRef.current = { tabId: tab.id, isText };
    // 仅同一标签的类型变化（重命名）需要重建：跨标签切换由标签切换
    // effect 完成装载，此处不再处理，避免清掉目标标签的撤销历史。
    if (!prev || prev.tabId !== tab.id || prev.isText === isText) return;
    // 类型变化先无条件作废该标签的编辑器状态缓存：缓存快照不含类型维度，
    // 无论当前生效模式是哪个，残留都会在之后装载源码时恢复成旧类型的配置
    // （Markdown 文件丢高亮/大纲，文本文件丢 CRLF 分隔符）。先前的作废放在
    // 模式判断之后，所见即所得偏好的「文本→Markdown」方向会漏掉。
    editorStateCache.dispose(tab.id);
    if (selectViewMode(useStore.getState()) !== 'source') return;
    sourceEditorHandle.current?.setValue(tab.sourceContent, {
      preserveLineSeparator: isText,
      plainText: isText,
    });
    const loaded = sourceEditorHandle.current?.getEditorState();
    if (loaded) refreshSourceMetadata(loaded);
    // 依赖纳入活动标签：同类型标签切换也要更新记录，否则后续重命名
    // 会被误判为跨标签切换而跳过重建。
  }, [activeTabId, activeTabIsText, refreshSourceMetadata]);

  useEffect(() => {
    if (window.inkmark.syncOutlineVisible) {
      window.inkmark.syncOutlineVisible(outlineVisible);
    }
  }, [outlineVisible]);

  useEffect(() => {
    if (window.inkmark.syncFileTreeVisible) {
      window.inkmark.syncFileTreeVisible(fileTreeVisible);
    }
  }, [fileTreeVisible]);

  useEffect(() => {
    if (window.inkmark.syncToolbarVisible) {
      window.inkmark.syncToolbarVisible(toolbarVisible);
    }
  }, [toolbarVisible]);

  useEffect(() => {
    window.inkmark.onMenuNew(() => {
      void fileOps.newFile();
    });
    if (window.inkmark.onMenuNewBlankDoc) {
      window.inkmark.onMenuNewBlankDoc(() => {
        void fileOps.newBlankDoc();
      });
    }
    window.inkmark.onMenuOpen(() => {
      void fileOps.openFile();
    });
    window.inkmark.onMenuSave(() => {
      void fileOps.save();
    });
    window.inkmark.onMenuSaveAs(() => {
      void fileOps.saveAs();
    });
    if (window.inkmark.onMenuExportHtml) {
      window.inkmark.onMenuExportHtml(() => {
        void runExport('html');
      });
    }
    if (window.inkmark.onMenuExportPdf) {
      window.inkmark.onMenuExportPdf(() => {
        void runExport('pdf');
      });
    }
    window.inkmark.onMenuSettings(() => {
      closeFindReplace();
      setIsSettingsOpen(true);
    });
    if (window.inkmark.onMenuSetTheme) {
      window.inkmark.onMenuSetTheme((id) => {
        if (isThemeId(id)) setThemeId(id);
      });
    }
    if (window.inkmark.onMenuFind) {
      window.inkmark.onMenuFind(() => {
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        if (activeTab?.isStartPage) return;
        requestFindReplace(false);
      });
    }
    if (window.inkmark.onMenuReplace) {
      window.inkmark.onMenuReplace(() => {
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        if (activeTab?.isStartPage) return;
        requestFindReplace(true);
      });
    }
    if (window.inkmark.onMenuToggleSource) {
      window.inkmark.onMenuToggleSource(() => toggleViewMode());
    }
    if (window.inkmark.onMenuToggleOutline) {
      window.inkmark.onMenuToggleOutline(() => {
        const s = useStore.getState();
        s.setOutlineVisible(!s.outlineVisible);
      });
    }
    if (window.inkmark.onMenuOpenFolder) {
      window.inkmark.onMenuOpenFolder(() => {
        void fileTree.openFolderDialog().then((ok) => {
          if (ok) setFileTreeVisible(true);
        });
      });
    }
    if (window.inkmark.onMenuToggleFileTree) {
      window.inkmark.onMenuToggleFileTree(() => {
        const s = useStore.getState();
        s.setFileTreeVisible(!s.fileTreeVisible);
      });
    }
    if (window.inkmark.onMenuToggleToolbar) {
      window.inkmark.onMenuToggleToolbar(() => {
        const s = useStore.getState();
        s.setToolbarVisible(!s.toolbarVisible);
      });
    }
    if (window.inkmark.onMenuCloseTab) {
      window.inkmark.onMenuCloseTab(() => {
        void fileOps.closeTab();
      });
    }
    window.inkmark.onMenuClose(() => {
      void fileOps.closeWindow();
    });
    window.inkmark.onMenuCheckForUpdates(() => {
      closeFindReplace();
      setIsSettingsOpen(false);
      setIsUpdateOpen(true);
    });
    if (window.inkmark.onMenuRevealInFolder) {
      window.inkmark.onMenuRevealInFolder(() => {
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        if (activeTab?.filePath) {
          void window.inkmark.revealInFolder(activeTab.filePath);
        }
      });
    }
    if (window.inkmark.onMenuCopyAsMarkdown) {
      window.inkmark.onMenuCopyAsMarkdown(() => {
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        if (!activeTab || activeTab.isStartPage) return;
        const text =
          viewModeRef.current === 'source'
            ? (sourceEditorHandle.current?.getSelectedText() ?? '')
            : isLargeMarkdownTab(activeTab)
              ? (largeReaderHandle.current?.getSelectedText() ??
                window.getSelection()?.toString() ??
                '')
              : (editorHandle.current?.getSelectedMarkdown() ?? '');
        if (text) {
          void navigator.clipboard.writeText(text);
        }
      });
    }
    if (window.inkmark.onOpenFolderPath) {
      window.inkmark.onOpenFolderPath((path: string) => {
        void fileTree.openRoot(path).then((ok) => {
          if (ok) setFileTreeVisible(true);
        });
      });
    }
    window.inkmark.onOpenFilePath((path: string) => {
      void fileOps.openFilePath(path);
    });
  }, [
    closeFindReplace,
    fileOps,
    fileTree,
    requestFindReplace,
    runExport,
    setFileTreeVisible,
    setThemeId,
    toggleViewMode,
  ]);

  useEffect(() => {
    // 全局功能快捷键：用捕获阶段监听，确保在 CodeMirror / ProseMirror 等编辑器 keymap
    // 之前拦截，避免按键被编辑器消费或与编辑器内置按键冲突。
    const handleGlobalShortcuts = (event: KeyboardEvent): void => {
      if (event.target instanceof Element && event.target.closest('.image-preview-dialog')) return;
      const platform = window.inkmark.platform;

      // 打开设置快捷键（在设置弹窗未打开时生效）
      if (!isSettingsOpen && comboMatchesEvent(event, shortcuts.settings, platform)) {
        event.preventDefault();
        event.stopPropagation();
        closeFindReplace();
        setIsSettingsOpen(true);
        return;
      }

      // 弹窗处于打开状态时，不触发下层编辑区快捷键
      if (isSettingsOpen) return;

      // 1. 新建标签页
      if (comboMatchesEvent(event, shortcuts.newFile, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.newFile();
        return;
      }

      // 2. 新建空白文档
      if (comboMatchesEvent(event, shortcuts.newBlankDoc, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.newBlankDoc();
        return;
      }

      // 3. 打开文件
      if (comboMatchesEvent(event, shortcuts.openFile, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.openFile();
        return;
      }

      // 4. 打开文件夹
      if (comboMatchesEvent(event, shortcuts.openFolder, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileTree.openFolderDialog().then((ok) => {
          if (ok) setFileTreeVisible(true);
        });
        return;
      }

      // 5. 关闭标签页
      if (comboMatchesEvent(event, shortcuts.closeTab, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.closeTab();
        return;
      }

      // 6. 保存文档（非欢迎页）
      if (!isStartPage && comboMatchesEvent(event, shortcuts.save, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.save();
        return;
      }

      // 7. 另存为（非欢迎页）
      if (!isStartPage && comboMatchesEvent(event, shortcuts.saveAs, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.saveAs();
        return;
      }

      // 8. 切换源码模式
      if (comboMatchesEvent(event, shortcuts.toggleSource, platform)) {
        event.preventDefault();
        event.stopPropagation();
        if (isStartPage) {
          void fileOps.newBlankDoc();
          useStore.getState().setViewMode('source');
        } else {
          toggleViewMode();
        }
        return;
      }

      // 9. 查找
      if (!isStartPage && comboMatchesEvent(event, shortcuts.find, platform)) {
        event.preventDefault();
        event.stopPropagation();
        requestFindReplace(false);
        return;
      }

      // 10. 替换
      if (!isStartPage && comboMatchesEvent(event, shortcuts.replace, platform)) {
        event.preventDefault();
        event.stopPropagation();
        requestFindReplace(true);
        return;
      }

      // 11. 切换大纲
      if (comboMatchesEvent(event, shortcuts.toggleOutline, platform)) {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        s.setOutlineVisible(!s.outlineVisible);
        return;
      }

      // 12. 切换文件树
      if (comboMatchesEvent(event, shortcuts.toggleFileTree, platform)) {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        s.setFileTreeVisible(!s.fileTreeVisible);
        return;
      }

      // 13. 切换工具栏
      if (comboMatchesEvent(event, shortcuts.toggleToolbar, platform)) {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        s.setToolbarVisible(!s.toolbarVisible);
        return;
      }

      // 14. 打开文件位置
      if (comboMatchesEvent(event, shortcuts.revealInFolder, platform)) {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        if (activeTab?.filePath) {
          void window.inkmark.revealInFolder(activeTab.filePath);
        }
        return;
      }

      // 15. 保持窗口在最前端 (置顶)
      if (comboMatchesEvent(event, shortcuts.toggleAlwaysOnTop, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void window.inkmark.toggleAlwaysOnTop?.();
        return;
      }

      // 16. 退出应用
      if (comboMatchesEvent(event, shortcuts.exit, platform)) {
        event.preventDefault();
        event.stopPropagation();
        void fileOps.closeWindow();
        return;
      }

      // 17. 工具栏格式快捷键（与工具栏按钮同一实现，双模式生效；大文档只读预览下提示切到源码）
      if (!isStartPage) {
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        const inLargeReader = selectViewMode(s) === 'wysiwyg' && isLargeMarkdownTab(activeTab);
        for (const action of EDITOR_SHORTCUT_ACTIONS) {
          // HMR 下 store 可能仍是新增字段前的旧状态，缺 editorShortcuts，兜底跳过
          const combo = editorShortcuts?.[action];
          if (combo && comboMatchesEvent(event, combo, platform)) {
            event.preventDefault();
            event.stopPropagation();
            if (inLargeReader) {
              triggerLargeDocEditHint();
            } else {
              runEditorCommand(action);
            }
            return;
          }
        }
        // 被接管的编辑器内置格式键（如默认的加粗 Mod-B）：用户改键或清除后，
        // 旧键位不再命中任何已设置快捷键，这里拦截吞掉，避免落回编辑器内置 keymap
        // 造成「改了键但旧键仍生效」的残留。
        if (EDITOR_BUILTIN_COMBOS.some((combo) => comboMatchesEvent(event, combo, platform))) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }

      // 18. 多标签页循环切换 (Ctrl+Tab / Ctrl+Shift+Tab)
      const isMod = platform === 'darwin' ? event.metaKey : event.ctrlKey;
      if (isMod && !event.altKey && event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        if (s.tabs.length > 1) {
          const currentIndex = s.tabs.findIndex((t) => t.id === s.activeTabId);
          if (currentIndex !== -1) {
            const delta = event.shiftKey ? -1 : 1;
            const nextIndex = (currentIndex + delta + s.tabs.length) % s.tabs.length;
            s.setActiveTab(s.tabs[nextIndex].id);
          }
        }
        return;
      }

      // 14. 复制为 Markdown (CmdOrCtrl+Shift+C)
      if (
        !isStartPage &&
        isMod &&
        event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'c'
      ) {
        event.preventDefault();
        event.stopPropagation();
        const s = useStore.getState();
        const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
        const text =
          viewModeRef.current === 'source'
            ? (sourceEditorHandle.current?.getSelectedText() ?? '')
            : isLargeMarkdownTab(activeTab)
              ? (largeReaderHandle.current?.getSelectedText() ??
                window.getSelection()?.toString() ??
                '')
              : (editorHandle.current?.getSelectedMarkdown() ?? '');
        if (text) {
          void navigator.clipboard.writeText(text);
        }
        return;
      }

      if (event.key === 'Escape' && isFindReplaceOpen) {
        event.preventDefault();
        closeFindReplace();
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts, true);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts, true);
  }, [
    closeFindReplace,
    editorShortcuts,
    fileOps,
    fileTree,
    isFindReplaceOpen,
    isSettingsOpen,
    isStartPage,
    requestFindReplace,
    setFileTreeVisible,
    shortcuts,
    toggleViewMode,
    triggerLargeDocEditHint,
  ]);

  useEffect(() => {
    if ((isStartPage || isLargeReaderActive) && isFindReplaceOpen) closeFindReplace();
  }, [closeFindReplace, isFindReplaceOpen, isLargeReaderActive, isStartPage]);

  useEffect(() => {
    if (window.inkmark.syncThemeId) {
      window.inkmark.syncThemeId(themeId);
    }
  }, [themeId]);

  useEffect(() => {
    if (window.inkmark.syncShortcuts) {
      window.inkmark.syncShortcuts(shortcuts);
    }
  }, [shortcuts]);

  const language = useStore((s) => s.language);
  useEffect(() => {
    if (window.inkmark.syncLanguage) {
      // 连同 navigator.language 一起上报：主进程「跟随系统」时以此为系统语言依据，
      // 与界面语言同源，避免主进程自身解析（app.getLocale）与界面不一致。
      window.inkmark.syncLanguage(language, navigator.language);
    }
  }, [language]);

  useEffect(() => {
    const handleDrop = async (e: DragEvent): Promise<void> => {
      e.preventDefault();
      // SVG 等内容编辑器会作为图片插入：上传进行中时窗口级打开处理
      // 不再重复接管，否则会新建标签并打断插入。
      if (isImageUploadInProgress()) return;
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        const path = (file as File & { path?: string }).path;
        if (path && hasOpenableDocumentExtension(path)) {
          await fileOps.openFilePath(path);
        }
      }
    };
    const handleDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };
    window.addEventListener('drop', handleDrop);
    window.addEventListener('dragover', handleDragOver);
    return () => {
      window.removeEventListener('drop', handleDrop);
      window.removeEventListener('dragover', handleDragOver);
    };
  }, [fileOps]);

  useEffect(() => {
    const onFocus = () => void fileOps.checkExternalChanges();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void fileOps.checkExternalChanges();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fileOps]);

  // 活动标签的文件身份字段单独订阅:文件树重命名只改 fileName/filePath,
  // 不触碰 activeTabId/isDirty,标题 effect 必须依赖这些字段才能同步原生标题栏
  const activeTabFilePath = useStore(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.filePath ?? null,
  );
  const activeTabFileName = useStore(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.fileName ?? '',
  );
  const activeTabIsStartPage = useStore(
    (s) => s.tabs.find((tab) => tab.id === s.activeTabId)?.isStartPage ?? false,
  );

  useEffect(() => {
    const activeTab = useStore
      .getState()
      .tabs.find((tab) => tab.id === useStore.getState().activeTabId);
    const displayName = activeTab ? tabDisplayName(activeTab, t) : t('tabBar.unnamed');
    const mark = isDirty ? '\u2022 ' : '';
    window.inkmark.setWindowTitle(`${mark}${displayName} - InkMark`);
  }, [activeTabId, isDirty, t, activeTabFilePath, activeTabFileName, activeTabIsStartPage]);

  const prevStartPageRef = useRef(isStartPage);

  useEffect(() => {
    // 仅在从起始页切出（isStartPage: true → false）时聚焦，避免切换视图模式时抢焦点
    if (!prevStartPageRef.current || isStartPage) {
      prevStartPageRef.current = isStartPage;
      return;
    }
    prevStartPageRef.current = isStartPage;
    // 打开已有文档不抢焦点;新建文档(filePath 为空)才聚焦,便于立即输入。
    const current = useStore.getState();
    const switchedTab = current.tabs.find((t) => t.id === current.activeTabId);
    if (switchedTab?.filePath) return;
    const raf = requestAnimationFrame(() => {
      if (viewModeRef.current === 'source') {
        sourceEditorHandle.current?.focus();
      } else {
        editorHandle.current?.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [isStartPage]);

  // 回到欢迎页(最后一个文档标签关闭)时清空文件树内容,让面板回到"未打开文件夹"引导态。
  // 面板可见性仍由设置控制,这里只清空内部记录的根目录与展开状态。
  const prevHadDocRef = useRef(!isStartPage);
  useEffect(() => {
    const hadDoc = prevHadDocRef.current;
    prevHadDocRef.current = !isStartPage;
    if (hadDoc && isStartPage) {
      closeFileTreeRoot();
    }
  }, [isStartPage, closeFileTreeRoot]);

  const handleCreateBlankFromStartPage = useCallback(() => {
    setStartPage(false);
    if (selectViewMode(useStore.getState()) === 'wysiwyg') {
      editorHandle.current?.setMarkdown('');
    } else {
      sourceEditorHandle.current?.setValue('');
      const loaded = sourceEditorHandle.current?.getEditorState();
      if (loaded) refreshSourceMetadata(loaded);
    }
  }, [refreshSourceMetadata, setStartPage]);

  const outlinePanel = useResizablePanel({
    width: outlineWidth,
    onWidthChange: setOutlineWidth,
    side: outlineSide,
  });
  const fileTreePanel = useResizablePanel({
    width: fileTreeWidth,
    onWidthChange: setFileTreeWidth,
    side: fileTreeSide,
  });
  const isResizing = outlinePanel.isResizing || fileTreePanel.isResizing;

  return (
    <div className={`app ${isResizing ? 'resizing' : ''}`}>
      <TabBar
        onSelectTab={setActiveTab}
        onCloseTab={(id) => {
          void fileOps.closeTab(id);
        }}
        onNewTab={() => fileOps.newFile()}
      />
      <div className="app-body">
        {fileTreeVisible && fileTreeSide === 'left' && (
          <>
            <div style={{ width: fileTreeWidth, minWidth: fileTreeWidth }}>
              <FileTree
                state={fileTree}
                side="left"
                activeFilePath={activeFilePath}
                onOpenFile={(path) => void fileOps.openFilePath(path)}
                onCreateDocument={(dirPath) => void handleFileTreeCreateDocument(dirPath)}
                onRenameFile={(entry) => void handleFileTreeRenameFile(entry)}
                onDeleteEntry={(entry) => void handleFileTreeDeleteEntry(entry)}
              />
            </div>
            <div
              className={`resize-handle ${fileTreePanel.isResizing ? 'is-active' : ''}`}
              onMouseDown={fileTreePanel.handleResizeStart}
            />
          </>
        )}
        {outlineVisible && outlineSide === 'left' && (
          <>
            <div style={{ width: outlineWidth, minWidth: outlineWidth }}>
              <Outline side="left" />
            </div>
            <div
              className={`resize-handle ${outlinePanel.isResizing ? 'is-active' : ''}`}
              onMouseDown={outlinePanel.handleResizeStart}
            />
          </>
        )}
        {/* toolbar-width 档位类同时供工具栏与查找面板使用：面板按同一几何与工具栏右对齐 */}
        <main className={`editor-main toolbar-width-${toolbarWidth}`}>
          {isStartPage && (
            <StartPage
              onCreateBlank={handleCreateBlankFromStartPage}
              onOpenFile={() => void fileOps.openFile()}
              onOpenFolder={(path) => {
                if (path == null) return fileTree.openFolderDialog();
                return fileTree.openRoot(path).then((ok) => {
                  if (ok) setFileTreeVisible(true);
                  return ok;
                });
              }}
              onOpenPath={(path) => fileOps.openFilePath(path)}
              recentRefreshKey={recentRefreshKey}
            />
          )}
          {!isStartPage && toolbarVisible && !isLargeReaderActive && (
            <Toolbar onSave={() => void fileOps.save()} />
          )}
          {!isStartPage && externalUpdatePending && (
            <ExternalUpdateBanner
              mode={isDirty ? 'conflict' : 'reload'}
              onReload={fileOps.reloadActiveTab}
              onSaveAs={fileOps.saveAs}
              onResolveConflict={fileOps.resolveActiveConflict}
            />
          )}
          {isLargeReaderActive && (
            <LargeDocumentBanner
              onSwitchToSource={() => useStore.getState().setViewMode('source')}
              highlightNonce={largeDocHighlightNonce}
            />
          )}
          {!isStartPage && isFindReplaceOpen && <FindReplaceBar controller={findReplace} />}
          <div
            className={`editor-view ${viewMode === 'wysiwyg' && !isStartPage && !activeTabIsLargeMarkdown ? '' : 'is-hidden'}`}
          >
            <Editor
              onDocChange={handleDocChange}
              onDocInit={handleDocInit}
              onFollowLink={handleFollowLink}
            />
          </div>
          {isLargeReaderActive && (
            <div className="large-reader-view">
              <Suspense fallback={null}>
                <LargeMarkdownReader
                  tabId={activeTabId}
                  content={activeTabSourceContent}
                  filePath={activeTabDocPath}
                  initialScrollTop={activeTabWysiwygScrollTop}
                  onDocInit={handleLargeReaderInit}
                  onFollowLink={handleFollowLink}
                  onEditAttempt={triggerLargeDocEditHint}
                />
              </Suspense>
            </div>
          )}
          <div
            className={`source-view ${viewMode === 'source' && !isStartPage ? '' : 'is-hidden'}`}
          >
            <Suspense fallback={null}>
              <SourceEditor
                onChange={handleSourceChange}
                onInit={refreshSourceMetadata}
                onFollowLink={handleFollowLink}
              />
            </Suspense>
          </div>
          <StatusBar onOpenSettings={() => setIsSettingsOpen(true)} />
        </main>
        {outlineVisible && outlineSide === 'right' && (
          <>
            <div
              className={`resize-handle ${outlinePanel.isResizing ? 'is-active' : ''}`}
              onMouseDown={outlinePanel.handleResizeStart}
            />
            <div style={{ width: outlineWidth, minWidth: outlineWidth }}>
              <Outline side="right" />
            </div>
          </>
        )}
        {fileTreeVisible && fileTreeSide === 'right' && (
          <>
            <div
              className={`resize-handle ${fileTreePanel.isResizing ? 'is-active' : ''}`}
              onMouseDown={fileTreePanel.handleResizeStart}
            />
            <div style={{ width: fileTreeWidth, minWidth: fileTreeWidth }}>
              <FileTree
                state={fileTree}
                side="right"
                activeFilePath={activeFilePath}
                onOpenFile={(path) => void fileOps.openFilePath(path)}
                onCreateDocument={(dirPath) => void handleFileTreeCreateDocument(dirPath)}
                onRenameFile={(entry) => void handleFileTreeRenameFile(entry)}
                onDeleteEntry={(entry) => void handleFileTreeDeleteEntry(entry)}
              />
            </div>
          </>
        )}
      </div>
      <ConfirmDialog />
      <ExportProgressDialog />
      {isSettingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog onClose={() => setIsSettingsOpen(false)} />
        </Suspense>
      )}
      {isUpdateOpen && (
        <Suspense fallback={null}>
          <UpdateDialog
            onClose={() => setIsUpdateOpen(false)}
            prepareToClose={fileOps.prepareToClose}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <MilkdownProvider>
      <I18nProvider>
        <AppContent />
      </I18nProvider>
    </MilkdownProvider>
  );
}
