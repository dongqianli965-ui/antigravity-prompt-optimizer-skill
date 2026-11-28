// 一键无损卸载脚本：自动还原 Obsidian Prism 原始文件或停止独立模式 CDP 守护进程并清理页面按钮
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  MinimalCdpClient,
  clearPrismBundleCache,
  detectPrismInstallation,
  discoverAntigravityDebugPort,
  fetchCdpTargets,
  isEligibleAntigravityPage,
  isPidAlive,
  resolvePaths,
} from './core.mjs';

const require = createRequire(import.meta.url);
const jsonMode = process.argv.includes('--json');

const CLEANUP_PAGE_EXPR = `(() => {
  try { document.getElementById?.('ag-prism-optimizer-css')?.remove?.(); } catch {}
  try { document.querySelectorAll?.('[data-testid="prism-prompt-optimize-btn"]')?.forEach?.((n) => n.remove()); } catch {}
  try { document.querySelectorAll?.('[data-ag-prism-optimizing]')?.forEach?.((el) => el.removeAttribute('data-ag-prism-optimizing')); } catch {}
  try { document.documentElement?.removeAttribute?.('data-ag-prism-optimizer'); } catch {}
  return { ok: true };
})()`;

async function cleanupStandalonePages() {
  const { port } = discoverAntigravityDebugPort();
  if (!port) return 0;
  const targets = (await fetchCdpTargets(port)).filter(isEligibleAntigravityPage);
  let count = 0;
  for (const t of targets) {
    try {
      const c = await MinimalCdpClient.connect(t.webSocketDebuggerUrl, 3000);
      await c.evaluate(CLEANUP_PAGE_EXPR, true, 3000);
      c.close();
      count += 1;
    } catch {}
  }
  return count;
}

async function main() {
  const paths = resolvePaths();
  const report = { ok: true, restoredFiles: [], standaloneStopped: false, cleanedPages: 0 };

  // 1. 若独立模式守护进程在运行，先停止并清理页面 DOM
  if (fs.existsSync(paths.standalonePidFile)) {
    try {
      const info = JSON.parse(fs.readFileSync(paths.standalonePidFile, 'utf8'));
      if (isPidAlive(info?.pid)) {
        process.kill(info.pid, 'SIGTERM');
        report.standaloneStopped = true;
      }
      fs.unlinkSync(paths.standalonePidFile);
    } catch {}
    report.cleanedPages = await cleanupStandalonePages();
  }

  // 2. 若存在 Prism 备份文件，无损恢复并重载守护进程
  const prism = detectPrismInstallation(paths.prismDir);
  if (prism.installed && fs.existsSync(paths.backupDir)) {
    const walk = (dir, relBase = '') => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = relBase ? path.join(relBase, ent.name) : ent.name;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walk(full, rel);
        } else {
          const target = path.join(paths.prismDir, rel);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(full, target);
          report.restoredFiles.push(rel.replace(/\\/g, '/'));
        }
      }
    };
    walk(paths.backupDir);
    clearPrismBundleCache(paths.prismDir);
    try {
      const installer = require(path.join(paths.prismDir, 'tools', 'install-plugin.cjs'));
      await installer.installPlugin({
        startDaemon: true,
        syncShortcuts: false,
        deferRelaunchPrompt: true,
        createLauncher: false,
      });
    } catch {}
  }

  if (jsonMode) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log('卸载与还原完成:', JSON.stringify(report, null, 2));
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
