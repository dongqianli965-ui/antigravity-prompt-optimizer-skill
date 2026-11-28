// 状态诊断与端到端冒烟检测脚本（脱敏输出，支持 --test-optimize）
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  detectPrismInstallation,
  discoverAntigravityDebugPort,
  fetchCdpTargets,
  getPrismAnchorPatches,
  isEligibleAntigravityPage,
  isPidAlive,
  loadOptimizerServices,
  resolvePaths,
} from './core.mjs';

const require = createRequire(import.meta.url);
const testOptimize = process.argv.includes('--test-optimize');

async function main() {
  const paths = resolvePaths();
  const prism = detectPrismInstallation(paths.prismDir);
  const debugPort = discoverAntigravityDebugPort();

  let prismStatus = null;
  let patchStatus = [];
  if (prism.installed) {
    try {
      const installer = require(path.join(paths.prismDir, 'tools', 'install-plugin.cjs'));
      prismStatus = installer.getPluginInstallStatus();
    } catch {}
    patchStatus = getPrismAnchorPatches().map((p) => ({
      file: p.relPath,
      patched: fs.readFileSync(path.join(paths.prismDir, p.relPath), 'utf8').includes(p.marker),
    }));
  }

  let standalonePid = 0;
  let standaloneAlive = false;
  try {
    if (fs.existsSync(paths.standalonePidFile)) {
      const info = JSON.parse(fs.readFileSync(paths.standalonePidFile, 'utf8'));
      standalonePid = Number(info?.pid) || 0;
      standaloneAlive = isPidAlive(standalonePid);
    }
  } catch {}

  let eligiblePages = 0;
  if (debugPort.port) {
    const targets = await fetchCdpTargets(debugPort.port);
    eligiblePages = targets.filter(isEligibleAntigravityPage).length;
  }

  const { mode, translator, suggester } = await loadOptimizerServices();
  const pub = await suggester.getPublicState();

  const out = {
    activeMode: prism.installed ? 'prism' : standaloneAlive ? 'standalone' : mode,
    prismInstalled: prism.installed,
    prismDaemonAlive: Boolean(prismStatus?.daemonAlive),
    prismPatchesOk: prism.installed ? patchStatus.every((p) => p.patched) : false,
    standalonePid,
    standaloneAlive,
    antigravityDebugPort: debugPort.port,
    antigravityPages: eligiblePages,
    optimizerEnabled: pub?.config?.optimizerEnabled !== false,
    optimizerBackendEngine: pub?.backend?.optimizerEngine || 'local-fallback',
    optimizerModel: pub?.backend?.optimizerModel || '',
  };

  if (testOptimize) {
    const seed = '帮我优化一下登录表单校验';
    const r1 = await suggester.handleAction('optimize', { seedText: seed, iteration: 1, lang: 'zh-CN' });
    const r2 = await suggester.handleAction('optimize', {
      seedText: seed,
      iteration: 2,
      previousVariants: [r1?.optimized || ''],
      lang: 'zh-CN',
    });
    out.smokeTest = {
      pass1Ok: Boolean(r1?.ok && r1?.optimized),
      pass1Engine: r1?.engine || '',
      pass2Ok: Boolean(r2?.ok && r2?.optimized),
      pass2Distinct: Boolean(r1?.optimized && r2?.optimized && r1.optimized !== r2.optimized),
    };
  }

  suggester.dispose();
  translator.dispose();
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
