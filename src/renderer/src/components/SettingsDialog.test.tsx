// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n';
import { useStore } from '../stores/useStore';
import { SettingsDialog } from './SettingsDialog';

const initialStore = useStore.getState();
let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  useStore.setState(initialStore);
  localStorage.clear();
  vi.unstubAllGlobals();
});

function mountSettings(platform = 'win32') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('inkmark', { platform });
  useStore.setState({ language: 'zh-CN' });
  const container = document.createElement('div');
  host = container;
  document.body.appendChild(container);
  const mountedRoot = createRoot(container);
  root = mountedRoot;

  act(() => {
    mountedRoot.render(
      <I18nProvider>
        <SettingsDialog onClose={vi.fn()} />
      </I18nProvider>,
    );
  });
  const shortcutTab = Array.from(container.querySelectorAll('nav button')).find(
    (button) => button.textContent === '快捷键',
  );
  expect(shortcutTab).toBeInstanceOf(HTMLButtonElement);
  if (!(shortcutTab instanceof HTMLButtonElement)) throw new Error('未找到快捷键设置入口');
  act(() => shortcutTab.click());
  return container;
}

function shortcutRow(container: HTMLElement, label: string): HTMLElement {
  const row = Array.from(container.querySelectorAll<HTMLElement>('.settings-shortcut-row')).find(
    (item) => item.querySelector('.settings-shortcut-label')?.textContent === label,
  );
  if (!row) throw new Error(`未找到快捷键：${label}`);
  return row;
}

describe('快捷键设置', () => {
  it('展示表格换行的固定键位，并保留已有自定义命令的录入入口', () => {
    const savedCombo = { mod: true, alt: false, shift: false, key: '-' };
    useStore.setState({
      editorShortcuts: { ...initialStore.editorShortcuts, bulletList: savedCombo },
    });
    const container = mountSettings();

    const tableBreak = shortcutRow(container, '单元格内换行');
    expect(tableBreak.querySelector('kbd')?.textContent).toBe('Shift+Enter');
    expect(tableBreak.querySelector('button')).toBeNull();
    expect(shortcutRow(container, '切换到下一标签页').querySelector('kbd')?.textContent).toBe(
      'Ctrl+Tab',
    );
    const customBulletList = shortcutRow(container, '无序列表');
    expect(customBulletList.querySelector('kbd')?.textContent).toBe('Ctrl+-');
    expect(customBulletList.querySelector('button')?.textContent).toBe('录入');

    const submit = container.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit?.disabled).toBe(false);
    act(() => submit?.click());
    expect(useStore.getState().editorShortcuts.bulletList).toEqual(savedCombo);
  });

  it('macOS 跳过系统占用的标签页组合键，展示原生全屏组合键', () => {
    const container = mountSettings('darwin');

    expect(container.textContent).not.toContain('切换到下一标签页');
    expect(container.textContent).not.toContain('切换到上一标签页');
    expect(shortcutRow(container, '切换全屏').querySelector('kbd')?.textContent).toBe('Ctrl+Cmd+F');
  });

  it('在重录键位时显示与固定命令的冲突并阻止保存', () => {
    const container = mountSettings();
    const bold = shortcutRow(container, '加粗');
    act(() => bold.querySelector('button')?.click());
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'B', ctrlKey: true, shiftKey: true }),
      );
    });

    expect(bold.textContent).toContain('与「插入引用」冲突');
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(
      true,
    );
    act(() => {
      container.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    });
    expect(useStore.getState().editorShortcuts.bold).toEqual(initialStore.editorShortcuts.bold);
  });
});
