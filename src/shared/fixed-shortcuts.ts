import type { MessageKey } from './i18n';
import {
  comboEquals,
  formatComboForDisplay,
  toDisplayPlatform,
  type ShortcutCombo,
} from './shortcuts';

export interface FixedShortcut {
  readonly labelKey: MessageKey;
  readonly keys: readonly string[];
  readonly macKeys?: readonly string[];
  readonly linuxKeys?: readonly string[];
  readonly recordingAliases?: readonly string[];
  readonly hintKey?: MessageKey;
}

// 键位来自原生菜单、应用按键处理和已启用的编辑器键位。Mod 按当前平台显示。
export const FIXED_SHORTCUT_GROUPS = {
  file: [
    // macOS 用 Cmd+Tab 和 Cmd+Shift+Tab 切换应用，InkMark 无法接收默认键位。
    { labelKey: 'shortcut.nextTab', keys: ['Mod+Tab'], macKeys: [] },
    { labelKey: 'shortcut.previousTab', keys: ['Mod+Shift+Tab'], macKeys: [] },
  ],
  edit: [
    { labelKey: 'find.nextAria', keys: ['Enter'], hintKey: 'shortcut.findField' },
    { labelKey: 'find.prevAria', keys: ['Shift+Enter'], hintKey: 'shortcut.findField' },
    { labelKey: 'find.replaceCurrent', keys: ['Enter'], hintKey: 'shortcut.replaceField' },
    { labelKey: 'shortcut.closeFind', keys: ['Esc'] },
    { labelKey: 'menu.undo', keys: ['Mod+Z'] },
    {
      labelKey: 'menu.redo',
      keys: ['Mod+Y'],
      macKeys: ['Mod+Shift+Z'],
      linuxKeys: ['Mod+Shift+Z', 'Mod+Y'],
    },
    {
      labelKey: 'menu.redo',
      keys: ['Mod+Shift+Z'],
      macKeys: ['Mod+Y'],
      linuxKeys: [],
      hintKey: 'shortcut.wysiwyg',
    },
    { labelKey: 'menu.cut', keys: ['Mod+X'] },
    { labelKey: 'menu.copy', keys: ['Mod+C'] },
    { labelKey: 'menu.copyAsMarkdown', keys: ['Mod+Shift+C'] },
    { labelKey: 'menu.paste', keys: ['Mod+V'] },
    { labelKey: 'menu.pasteAsPlainText', keys: ['Mod+Shift+V'] },
    { labelKey: 'menu.selectAll', keys: ['Mod+A'] },
  ],
  view: [
    { labelKey: 'menu.toggleFullScreen', keys: ['F11'], macKeys: ['Ctrl+Cmd+F'] },
    { labelKey: 'menu.zoomIn', keys: ['Mod++'], recordingAliases: ['Mod+Shift+='] },
    { labelKey: 'menu.zoomOut', keys: ['Mod+-'] },
    { labelKey: 'menu.resetZoom', keys: ['Mod+0'] },
  ],
  general: [
    { labelKey: 'shortcut.focusNext', keys: ['Tab'], hintKey: 'shortcut.dialogFocus' },
    { labelKey: 'shortcut.focusPrevious', keys: ['Shift+Tab'], hintKey: 'shortcut.dialogFocus' },
    { labelKey: 'shortcut.dismissDialog', keys: ['Esc'], hintKey: 'shortcut.dialogFocus' },
  ],
  formatting: [
    { labelKey: 'shortcut.paragraph', keys: ['Mod+Alt+0'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.heading4', keys: ['Mod+Alt+4'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.heading5', keys: ['Mod+Alt+5'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.heading6', keys: ['Mod+Alt+6'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.orderedList', keys: ['Mod+Alt+7'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.blockquote', keys: ['Mod+Shift+B'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.newParagraph', keys: ['Enter'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.paragraphBreak', keys: ['Shift+Enter'], hintKey: 'shortcut.wysiwyg' },
    { labelKey: 'shortcut.continueList', keys: ['Enter'], hintKey: 'shortcut.listContext' },
    { labelKey: 'shortcut.indentList', keys: ['Tab', 'Mod+]'], hintKey: 'shortcut.listContext' },
    {
      labelKey: 'shortcut.outdentList',
      keys: ['Shift+Tab', 'Mod+['],
      hintKey: 'shortcut.listContext',
    },
    { labelKey: 'shortcut.exitCodeBlock', keys: ['Mod+Enter'], hintKey: 'shortcut.wysiwyg' },
  ],
  table: [
    { labelKey: 'shortcut.tableCellBreak', keys: ['Shift+Enter'] },
    { labelKey: 'shortcut.tableCellBelow', keys: ['Enter'], hintKey: 'shortcut.tableLastRow' },
    { labelKey: 'shortcut.tableNextCell', keys: ['Tab', 'Mod+]'] },
    { labelKey: 'shortcut.tablePreviousCell', keys: ['Shift+Tab', 'Mod+['] },
    { labelKey: 'shortcut.exitTable', keys: ['Mod+Enter'] },
  ],
  source: [
    { labelKey: 'shortcut.insertNewLine', keys: ['Enter', 'Shift+Enter'] },
    { labelKey: 'shortcut.insertBlankLine', keys: ['Mod+Enter'] },
    { labelKey: 'shortcut.moveLine', keys: ['Alt+↑', 'Alt+↓'] },
    { labelKey: 'shortcut.copyLine', keys: ['Alt+Shift+↑', 'Alt+Shift+↓'] },
    { labelKey: 'shortcut.addCursor', keys: ['Mod+Alt+↑', 'Mod+Alt+↓'] },
    { labelKey: 'shortcut.selectLine', keys: ['Alt+L'], macKeys: ['Ctrl+L'] },
    { labelKey: 'shortcut.indentLine', keys: ['Mod+]'] },
    { labelKey: 'shortcut.outdentLine', keys: ['Mod+['] },
    { labelKey: 'shortcut.autoIndent', keys: ['Mod+Alt+\\'] },
    { labelKey: 'shortcut.moveBySyntax', keys: ['Alt+←', 'Alt+→'], macKeys: ['Ctrl+←', 'Ctrl+→'] },
    {
      labelKey: 'shortcut.selectBySyntax',
      keys: ['Alt+Shift+←', 'Alt+Shift+→'],
      macKeys: ['Ctrl+Shift+←', 'Ctrl+Shift+→'],
    },
    { labelKey: 'shortcut.matchingBracket', keys: ['Mod+Shift+\\'] },
    { labelKey: 'shortcut.toggleLineComment', keys: ['Mod+/'], hintKey: 'shortcut.commentContext' },
    {
      labelKey: 'shortcut.toggleBlockComment',
      keys: ['Alt+Shift+A'],
      hintKey: 'shortcut.commentContext',
    },
    { labelKey: 'shortcut.undoSelection', keys: ['Mod+U'] },
    { labelKey: 'shortcut.redoSelection', keys: ['Alt+U'], macKeys: ['Mod+Shift+U'] },
    { labelKey: 'shortcut.singleSelection', keys: ['Esc'] },
    { labelKey: 'shortcut.tabFocusMode', keys: ['Ctrl+M'], macKeys: ['Alt+Shift+M'] },
  ],
  text: [
    { labelKey: 'shortcut.moveCursor', keys: ['←', '→', '↑', '↓'] },
    { labelKey: 'shortcut.moveByWord', keys: ['Mod+←', 'Mod+→'], macKeys: ['Alt+←', 'Alt+→'] },
    { labelKey: 'shortcut.moveToLineBoundary', keys: ['Home', 'End'], macKeys: ['Cmd+←', 'Cmd+→'] },
    {
      labelKey: 'shortcut.moveToDocumentBoundary',
      keys: ['Mod+Home', 'Mod+End'],
      macKeys: ['Cmd+↑', 'Cmd+↓'],
    },
    { labelKey: 'shortcut.moveByPage', keys: ['Page Up', 'Page Down'] },
    {
      labelKey: 'shortcut.extendSelection',
      keys: ['Shift+←', 'Shift+→', 'Shift+↑', 'Shift+↓'],
      hintKey: 'shortcut.shiftSelection',
    },
    { labelKey: 'shortcut.deleteCharacter', keys: ['Backspace', 'Delete'] },
    {
      labelKey: 'shortcut.deleteWord',
      keys: ['Mod+Backspace', 'Mod+Delete'],
      macKeys: ['Alt+Backspace', 'Alt+Delete'],
    },
  ],
} satisfies Record<string, readonly FixedShortcut[]>;

function resolveMod(key: string, platform: string): string {
  return key.replace(/^Mod\+/, platform === 'darwin' ? 'Cmd+' : 'Ctrl+');
}

export function fixedShortcutKeys(shortcut: FixedShortcut, platform: string): string[] {
  const mac = platform === 'darwin';
  const platformKeys = mac
    ? shortcut.macKeys
    : platform === 'linux'
      ? shortcut.linuxKeys
      : undefined;
  return (platformKeys ?? shortcut.keys).map((key) => resolveMod(key, platform));
}

/** 已保存的组合键继续可用，在新增或改键时检查固定键位冲突。 */
export function findFixedShortcutConflicts(
  combo: ShortcutCombo | undefined,
  savedCombo: ShortcutCombo | undefined,
  platform: string,
): MessageKey[] {
  if (!combo || (savedCombo && comboEquals(combo, savedCombo))) return [];

  const recordedKey = formatComboForDisplay(combo, toDisplayPlatform(platform));
  const fixedShortcuts: readonly FixedShortcut[] = Object.values(FIXED_SHORTCUT_GROUPS).flat();
  const conflicts = fixedShortcuts
    .filter((shortcut) => {
      const keys = fixedShortcutKeys(shortcut, platform);
      const aliases = shortcut.recordingAliases ?? [];
      return (
        keys.includes(recordedKey) ||
        (keys.length > 0 && aliases.some((alias) => resolveMod(alias, platform) === recordedKey))
      );
    })
    .map((shortcut) => shortcut.labelKey);
  return [...new Set(conflicts)];
}
