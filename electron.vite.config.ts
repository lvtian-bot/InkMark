import { resolve } from 'path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: {
      // 导出需要内嵌 github-markdown-css 的原始样式文本。
      // remark-frontmatter 随主进程打包，以便 unified 获得插件函数而非 ESM 命名空间。
      externalizeDeps: { exclude: ['github-markdown-css', 'remark-frontmatter'] },
      emptyOutDir: false,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
      },
    },
  },
  preload: {
    build: {
      emptyOutDir: false,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') },
      },
    },
  },
  renderer: {
    root: 'src/renderer',
    build: {
      emptyOutDir: false,
      rolldownOptions: {
        input: { index: resolve(__dirname, 'src/renderer/index.html') },
      },
    },
    plugins: [react()],
  },
});
