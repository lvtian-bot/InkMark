import { $prose } from '@milkdown/kit/utils';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view';
import { t } from '../i18n';

const taskListCheckboxKey = new PluginKey('inkmark-task-checkbox');

/// 将复选框放在任务项的首段开头，保留 `<li><p>` 结构及既有定位样式。
/// 选区更新时复用同状态的控件，避免按下和松开之间替换点击目标。
export const taskListCheckboxPlugin = $prose(() => {
  return new Plugin({
    key: taskListCheckboxKey,
    props: {
      decorations(state) {
        let decos: Decoration[] | null = null;
        state.doc.descendants((node, pos) => {
          if (node.type.name === 'list_item' && node.attrs.checked != null) {
            decos ??= [];
            const checked = node.attrs.checked === true;
            decos.push(
              Decoration.widget(
                pos + 2,
                (view, getPos) => {
                  const box = document.createElement('span');
                  box.className = 'task-checkbox';
                  box.dataset.checked = String(checked);
                  box.setAttribute('role', 'checkbox');
                  box.setAttribute('aria-checked', String(checked));
                  box.setAttribute('aria-label', t('task.toggleDone'));
                  box.contentEditable = 'false';
                  // 按下复选框时保留正文选区，点击与正文编辑各自处理。
                  box.addEventListener('mousedown', (event) => {
                    if (event.button === 0) event.preventDefault();
                  });
                  box.addEventListener('click', () => {
                    if (!view.editable) return;
                    const widgetPos = getPos();
                    if (widgetPos === undefined) return;

                    const liPos = widgetPos - 2;
                    const item = view.state.doc.nodeAt(liPos);
                    if (item?.type.name !== 'list_item' || item.attrs.checked == null) return;
                    view.dispatch(
                      view.state.tr.setNodeAttribute(liPos, 'checked', !item.attrs.checked),
                    );
                  });
                  return box;
                },
                { side: -1, key: checked ? 'task-checked' : 'task-unchecked' },
              ),
            );
          }
          // 继续遍历子节点，让嵌套的任务项也能拿到自己的 checkbox。
          return true;
        });
        return decos ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
      },
    },
  });
});
