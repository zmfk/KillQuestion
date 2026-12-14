import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// 版本号唯一来源是 package.json：打包时写进前端，页脚与检查更新都用它，
// 不再手写第二处。发版脚本改了 package.json，重新构建就自动跟上。
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// 只做 Web 构建；PWA / Capacitor 属于 M4，不在 v1 范围。
// base 用 './' + HashRouter，保证丢到 GitHub Pages 子路径下也能直接用。
export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    css: false,
  },
});
