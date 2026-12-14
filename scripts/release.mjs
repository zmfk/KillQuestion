#!/usr/bin/env node
/*
 * 发版第一步：把版本号往前推一格，并把 CHANGELOG 的「## 未发布」定成本次版本号。
 *
 * 刻意不碰 git：提交、打 tag、推送这些动作会留下不可逆的痕迹，交给人在看过
 * `npm run verify` 之后执行。脚本只做「改三个文件 + 检查这一节不是空的」。
 *
 * 用法：npm run release:patch（或 release:minor / release:major）
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PKG = join(ROOT, 'package.json');
const LOCK = join(ROOT, 'package-lock.json');
const CHANGELOG = join(ROOT, 'CHANGELOG.md');
const UNRELEASED = '## 未发布';

const bump = (process.argv[2] ?? 'patch').toLowerCase();
if (!['patch', 'minor', 'major'].includes(bump)) {
  console.error(`不认识的版本位：${bump}（只能是 patch / minor / major）`);
  process.exit(1);
}

// 1. 先校验 CHANGELOG：不先写文件，避免「版本号改了、CHANGELOG 没改」的半截状态
const text = readFileSync(CHANGELOG, 'utf8');
const unIdx = text.indexOf(UNRELEASED);
if (unIdx === -1) {
  console.error(`CHANGELOG 里找不到「${UNRELEASED}」小节；先写一条这次改了什么再发版。`);
  process.exit(1);
}
const afterHead = unIdx + UNRELEASED.length;
const tail = text.slice(afterHead);
const nextSection = tail.search(/^## /m);
const body = (nextSection === -1 ? tail : tail.slice(0, nextSection)).trim();
if (!body) {
  console.error(`「${UNRELEASED}」是空的：至少写一条这次改掉的具体问题，再发版。`);
  process.exit(1);
}

// 2. 版本号。自己算而不是调 `npm version`：那边要么拉起子进程（Windows 上必须开
//    shell，Node 会警告参数没转义），要么依赖 npm 装在哪。这里只有三行算术。
const pkg = JSON.parse(readFileSync(PKG, 'utf8'));
const [major, minor, patch] = String(pkg.version).split('.').map((n) => Number.parseInt(n, 10));
if (![major, minor, patch].every(Number.isFinite)) {
  console.error(`package.json 的版本号看不懂：${pkg.version}`);
  process.exit(1);
}
const nextVersion =
  bump === 'major'
    ? `${major + 1}.0.0`
    : bump === 'minor'
      ? `${major}.${minor + 1}.0`
      : `${major}.${minor}.${patch + 1}`;

const writeJson = (path, data) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

pkg.version = nextVersion;
writeJson(PKG, pkg);

// package-lock 里有两处版本号：顶层和 packages[""]，漏一处 npm ci 会报不一致
const lock = JSON.parse(readFileSync(LOCK, 'utf8'));
lock.version = nextVersion;
if (lock.packages && lock.packages['']) lock.packages[''].version = nextVersion;
writeJson(LOCK, lock);

// 3. CHANGELOG：「## 未发布」→「## x.y.z」
writeFileSync(CHANGELOG, `${text.slice(0, unIdx)}## ${nextVersion}${text.slice(afterHead)}`, 'utf8');

console.log('');
console.log(`版本已定到 ${nextVersion}，CHANGELOG 的「未发布」已改名为「## ${nextVersion}」。`);
console.log('接下来（脚本不替你做决定）：');
console.log('  npm run verify');
console.log(`  git add -A && git commit -m "chore(release): ${nextVersion}"`);
console.log(`  git tag -a v${nextVersion} -F <说明文件>`);
console.log(`  git push origin main v${nextVersion}`);
