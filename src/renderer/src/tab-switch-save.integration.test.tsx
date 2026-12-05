// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { resolveConfirmDialog } from './confirm-dialog';
import { clearDiskBaseline } from './disk-baseline';
import { editorHandle } from './editor-ref';
import { editorStateCache } from './editor-state-cache';
import { useStore } from './stores/useStore';
import type { InkMarkAPI } from './types';

vi.mock('./hooks/useFileTree', () => ({ useFileTree: () => ({ closeRoot: () => undefined }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const initialStore = useStore.getState();
const path = 'D:/notes/original.md';
const original = '原正文\n\n[备用链接]: /notes\n';
let root: Root | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  resolveConfirmDialog(-1);
  for (const tab of useStore.getState().tabs) {
    editorStateCache.dispose(tab.id);
    clearDiskBaseline(tab.id);
  }
  useStore.setState(initialStore);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openTabs(autoSave = false) {
  vi.stubGlobal('requestIdleCallback', () => 1);
  vi.stubGlobal('cancelIdleCallback', () => undefined);
  const saveFile = vi.fn<InkMarkAPI['saveFile']>(async () => ({ status: 'ok', mtime: 2 }));
  const bridge: Partial<InkMarkAPI> = {
    platform: 'win32',
    listRecoveryDrafts: async () => [],
    getFileMtime: async () => ({ status: 'ok', mtime: 1 }),
    saveFile,
  };
  vi.stubGlobal(
    'inkmark',
    new Proxy(bridge, {
      get: (target, key: keyof InkMarkAPI) => target[key] ?? (() => undefined),
    }),
  );
  useStore.setState({ tabs: [], viewMode: 'wysiwyg', language: 'zh-CN', autoSave });
  const otherId = useStore
    .getState()
    .addTab({ filePath: 'D:/notes/other.md', content: '另一份正文\n', fileMtime: 1 });
  const originalId = useStore
    .getState()
    .addTab({ filePath: path, content: original, fileMtime: 1 });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root?.render(<App />);
    await import('./components/SourceEditor');
  });
  await vi.waitFor(() => expect(editorHandle.current).toBeTruthy());
  const editor = editorHandle.current;
  if (!editor) throw new Error('编辑器未就绪');
  const tab = () => useStore.getState().tabs.find((item) => item.id === originalId);
  const switchTab = () =>
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true }),
    );
  return { editor, tab, otherId, switchTab, saveFile };
}

it('刚输入就切换标签，返回关闭时提示保存并写入最新正文', async () => {
  const { editor, tab, otherId, switchTab, saveFile } = await openTabs();
  await act(async () => {
    editor.insertText('刚输入');
    expect(tab()?.isDirty).toBe(false);
    switchTab();
  });
  expect(useStore.getState().activeTabId).toBe(otherId);
  expect(tab()?.isDirty).toBe(true);
  expect(editor.getMarkdown()).toBe('另一份正文\n');
  await act(async () => {
    switchTab();
  });
  await closeOriginalTab();
  const dialog = document.querySelector('[role="alertdialog"]');
  expect(dialog?.textContent).toContain('未保存的更改');
  const saveButton = Array.from(dialog!.querySelectorAll('button')).find(
    (button) => button.textContent === '保存',
  );
  await act(async () => saveButton!.click());
  expect(saveFile).toHaveBeenCalledWith(expect.stringContaining('刚输入'), path, 1);
  expect(tab()).toBeUndefined();
});

it('启用自动保存时，切走会把尚未上报的输入保存到原文件', async () => {
  const { editor, tab, switchTab, saveFile } = await openTabs(true);
  await act(async () => {
    editor.insertText('自动保存的输入');
    switchTab();
  });
  expect(saveFile).toHaveBeenCalledWith(expect.stringContaining('自动保存的输入'), path, 1);
  expect(tab()?.isDirty).toBe(false);
});

it('未编辑就切走不会改写原始 Markdown 或触发自动保存', async () => {
  const { tab, switchTab, saveFile } = await openTabs(true);
  await act(async () => {
    switchTab();
  });
  expect(tab()).toMatchObject({ sourceContent: original, isDirty: false });
  expect(saveFile).not.toHaveBeenCalled();
});

function saveWithShortcut() {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true }));
}

async function closeOriginalTab() {
  await act(async () =>
    document.querySelector<HTMLButtonElement>(`[title="${path}"] .tab-close`)!.click(),
  );
}

it('刚输入就保存，延迟通知后仍为已保存，关闭时直接退出', async () => {
  const { editor, tab, saveFile } = await openTabs(true);
  vi.useFakeTimers();
  await act(async () => {
    editor.insertText('已保存');
    saveWithShortcut();
  });
  expect(saveFile).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('已保存'), path, 1);
  expect(tab()?.isDirty).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(tab()?.isDirty).toBe(false);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3500);
  });
  expect(saveFile).toHaveBeenCalledTimes(1);
  await closeOriginalTab();
  expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  expect(tab()).toBeUndefined();
});

it.each(['继续输入', '立即撤销'])('刚输入就保存后%s，关闭时保护后续改动', async (action) => {
  const { editor, tab, saveFile } = await openTabs();
  vi.useFakeTimers();
  await act(async () => {
    editor.insertText('第一次修改');
    saveWithShortcut();
  });
  expect(saveFile).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('第一次修改'), path, 1);
  await act(async () => {
    if (action === '继续输入') editor.insertText('后续输入');
    else editor.undo();
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(tab()?.sourceContent).toBe(editor.getMarkdown());
  expect(tab()?.isDirty).toBe(true);
  await closeOriginalTab();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('未保存的更改');
  expect(saveFile).toHaveBeenCalledTimes(1);
});

it('保存等待写盘时继续输入，旧保存成功后仍保留新输入的未保存状态', async () => {
  const { editor, tab, saveFile } = await openTabs();
  const writing = Promise.withResolvers<Awaited<ReturnType<InkMarkAPI['saveFile']>>>();
  saveFile.mockReturnValueOnce(writing.promise);
  vi.useFakeTimers();
  await act(async () => {
    editor.insertText('先保存');
    saveWithShortcut();
    editor.insertText('后续文字');
    await vi.advanceTimersByTimeAsync(350);
  });
  expect(saveFile).toHaveBeenCalledExactlyOnceWith(
    expect.not.stringContaining('后续文字'),
    path,
    1,
  );
  await act(async () => writing.resolve({ status: 'ok', mtime: 2 }));
  expect(tab()).toMatchObject({
    sourceContent: expect.stringContaining('后续文字'),
    isDirty: true,
  });
  await closeOriginalTab();
  expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('未保存的更改');
});
