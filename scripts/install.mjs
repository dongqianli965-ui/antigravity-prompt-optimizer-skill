// 一键部署与热重载脚本：自动识别 Obsidian Prism 集成模式或无 Prism 独立直连模式
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  ASSETS_VENDOR_DIR,
  SKILL_ROOT,
  atomicWriteFileSync,
  clearPrismBundleCache,
  detectPrismInstallation,
  getPrismAnchorPatches,
  isPidAlive,
  resolvePaths,
} from './core.mjs';

const require = createRequire(import.meta.url);
const args = new Set(process.argv.slice(2));
const forceStandalone = args.has('--standalone');
const jsonMode = args.has('--json');

/**
 * 首次修改前保留原始文件备份，确保支持一键无损卸载还原。
 */
function backupFileOnce(srcPath, backupRoot, relPath) {
  const dst = path.join(backupRoot, relPath);
  if (fs.existsSync(dst) || !fs.existsSync(srcPath)) return;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(srcPath, dst);
}

/**
 * 对 Obsidian Prism 施加幂等锚点补丁。
 */
function applyPrismPatches(prismDir, backupRoot) {
  const patches = getPrismAnchorPatches();
  const applied = [];
  for (const p of patches) {
    const full = path.join(prismDir, p.relPath);
    const content = fs.readFileSync(full, 'utf8');
    if (content.includes(p.marker)) {
      applied.push({ file: p.relPath, status: 'already-patched' });
      continue;
    }
    if (!content.includes(p.target)) {
      throw new Error(`Patch anchor not found in ${p.relPath} (Prism version may differ)`);
    }
    backupFileOnce(full, backupRoot, p.relPath);
    atomicWriteFileSync(full, content.replace(p.target, p.replacement));
    applied.push({ file: p.relPath, status: 'patched' });
  }
  return applied;
}

/**
 * 复制提示词前端/后端/设置 UI 模块到 Obsidian Prism vendor 目录。
 */
function syncVendorFiles(prismDir, backupRoot) {
  const files = [
    'vendor/prompt-suggester/suggester-client.js',
    'vendor/prompt-suggester/suggester-service.mjs',
    'vendor/prompt-suggester/suggester-settings-ui.js',
  ];
  for (const rel of files) {
    const src = path.join(ASSETS_VENDOR_DIR, rel.replace(/^vendor[\\/]/, ''));
    const dst = path.join(prismDir, rel);
    backupFileOnce(dst, backupRoot, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  return files;
}

async function installPrismMode(paths) {
  const syncedFiles = syncVendorFiles(paths.prismDir, paths.backupDir);
  const patchResults = applyPrismPatches(paths.prismDir, paths.backupDir);
  clearPrismBundleCache(paths.prismDir);

  const installer = require(path.join(paths.prismDir, 'tools', 'install-plugin.cjs'));
  const res = await installer.installPlugin({
    startDaemon: true,
    syncShortcuts: false,
    deferRelaunchPrompt: true,
    createLauncher: false,
  });

  return {
    ok: Boolean(res?.ok !== false),
    mode: 'prism',
    syncedFiles,
    patches: patchResults,
    daemonStarted: Boolean(res?.daemon?.started),
    daemonPid: res?.daemon?.pid || 0,
    attachedPages: Array.isArray(res?.live?.attachedPages) ? res.live.attachedPages.length : 0,
  };
}

async function installStandaloneMode(paths) {
  // 若旧的独立守护进程仍在运行，先停止再拉起最新实例
  try {
    if (fs.existsSync(paths.standalonePidFile)) {
      const info = JSON.parse(fs.readFileSync(paths.standalonePidFile, 'utf8'));
      if (isPidAlive(info?.pid)) {
        process.kill(info.pid, 'SIGTERM');
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  } catch {}

  fs.mkdirSync(paths.stateDir, { recursive: true });
  const daemonScript = path.join(SKILL_ROOT, 'scripts', 'standalone-daemon.mjs');
  const child = spawn(process.execPath, [daemonScript], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();

  await new Promise((r) => setTimeout(r, 1200));
  let pid = child.pid;
  try {
    if (fs.existsSync(paths.standalonePidFile)) {
      const info = JSON.parse(fs.readFileSync(paths.standalonePidFile, 'utf8'));
      if (info?.pid) pid = info.pid;
    }
  } catch {}

  return {
    ok: isPidAlive(pid),
    mode: 'standalone',
    daemonPid: pid,
    logFile: paths.standaloneLogFile,
  };
}

async function main() {
  const paths = resolvePaths();
  const prism = detectPrismInstallation(paths.prismDir);
  const result =
    !forceStandalone && prism.installed
      ? await installPrismMode(paths)
      : await installStandaloneMode(paths);

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`安装完成 [模式: ${result.mode}]`);
    console.log(JSON.stringify(result, null, 2));
  }
  if (!result.ok) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
