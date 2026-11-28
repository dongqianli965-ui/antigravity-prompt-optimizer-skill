// 独立模式轻量 CDP 守护进程：无需安装 Obsidian Prism 即可将提示词优化按钮注入原版 Antigravity
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ASSETS_VENDOR_DIR,
  MinimalCdpClient,
  atomicWriteFileSync,
  discoverAntigravityDebugPort,
  fetchCdpTargets,
  isEligibleAntigravityPage,
  loadOptimizerServices,
  resolvePaths,
} from './core.mjs';

const BINDING_NAME = '__agPrismSuggestCall';
const MAX_PAYLOAD_BYTES = 131072;
const POLL_INTERVAL_MS = 3000;

const paths = resolvePaths();
fs.mkdirSync(paths.stateDir, { recursive: true });

function appendLog(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try {
    fs.appendFileSync(paths.standaloneLogFile, line, 'utf8');
  } catch {}
}

let services = null;
const activePages = new Map(); // pageId -> { client, url }
let clientSource = '';
let stopping = false;

function readClientScript() {
  if (clientSource) return clientSource;
  const fp = path.join(ASSETS_VENDOR_DIR, 'prompt-suggester', 'suggester-client.js');
  clientSource = fs.readFileSync(fp, 'utf8');
  return clientSource;
}

function buildInjectExpr() {
  const code = readClientScript();
  return `(() => {
    try {
      const existing = window.__agPrismSuggester || globalThis.__agPrismSuggester;
      if (existing && !existing.getDebugState?.()?.destroyed) {
        existing.sync?.();
        return { ok: true, reused: true };
      }
      ${code}
      const factory = window.__agPrismSuggesterFactory || globalThis.__agPrismSuggesterFactory;
      if (typeof factory === 'function') {
        const inst = factory({ window, document });
        window.__agPrismSuggester = inst;
        globalThis.__agPrismSuggester = inst;
        inst?.sync?.();
        return { ok: true, status: 'mounted' };
      }
      return { ok: false, reason: 'factory-missing' };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  })()`;
}

async function attachPage(target) {
  const pid = target.id;
  if (!pid || activePages.has(pid)) return;

  let client;
  try {
    client = await MinimalCdpClient.connect(target.webSocketDebuggerUrl, 4000);
  } catch {
    return;
  }

  activePages.set(pid, { client, url: target.url });
  appendLog(`Connected CDP page: ${target.title || pid}`);

  client.onEvent(async (ev) => {
    if (stopping) return;
    if (ev.method !== 'Runtime.bindingCalled' || ev.params?.name !== BINDING_NAME) return;
    const raw = ev.params?.payload;
    if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > MAX_PAYLOAD_BYTES) return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const reqId = Number.isSafeInteger(parsed?.id) ? parsed.id : null;
    if (reqId === null) return;
    const action = String(parsed?.action || '').trim();
    const payload = parsed?.payload && typeof parsed.payload === 'object' ? parsed.payload : {};

    let result;
    try {
      result = await services.suggester.handleAction(action, payload);
    } catch (err) {
      result = { ok: false, error: String(err?.message || err) };
    }
    const resJson = JSON.stringify(result || { ok: false });
    const execCtx = ev.params?.executionContextId;
    const expr = `(() => { try { window.__agPrismSuggesterResolve?.(${reqId}, ${resJson}); } catch {} })()`;
    try {
      await client.send('Runtime.evaluate', {
        expression: expr,
        ...(typeof execCtx === 'number' ? { contextId: execCtx } : {}),
      }, 4000);
    } catch {}
  });

  try {
    await client.send('Runtime.enable', {}, 4000);
    await client.send('Runtime.addBinding', { name: BINDING_NAME }, 4000);
    const res = await client.evaluate(buildInjectExpr(), true, 6000);
    appendLog(`Injected optimizer into [${target.title || pid}]: ${JSON.stringify(res)}`);
  } catch (err) {
    appendLog(`Inject failed [${pid}]: ${err?.message || err}`);
    client.close();
    activePages.delete(pid);
  }
}

async function scanAndAttach() {
  if (stopping) return;
  const { port } = discoverAntigravityDebugPort();
  if (!port) return;

  const targets = await fetchCdpTargets(port);
  const eligible = targets.filter(isEligibleAntigravityPage);
  const aliveIds = new Set(eligible.map((t) => t.id));

  for (const [pid, entry] of activePages.entries()) {
    if (!aliveIds.has(pid) || entry.client._closed) {
      try { entry.client.close(); } catch {}
      activePages.delete(pid);
    }
  }

  for (const t of eligible) {
    if (!activePages.has(t.id)) {
      await attachPage(t);
    }
  }
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const [, entry] of activePages.entries()) {
    try { entry.client.close(); } catch {}
  }
  activePages.clear();
  try { services?.suggester?.dispose?.(); } catch {}
  try { services?.translator?.dispose?.(); } catch {}
  try {
    if (fs.existsSync(paths.standalonePidFile)) fs.unlinkSync(paths.standalonePidFile);
  } catch {}
  appendLog('Standalone optimizer daemon stopped.');
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

async function main() {
  services = await loadOptimizerServices(os.homedir());
  atomicWriteFileSync(
    paths.standalonePidFile,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), mode: 'standalone' }, null, 2) + '\n'
  );
  appendLog(`Standalone optimizer daemon started (pid=${process.pid})`);
  await scanAndAttach();
  setInterval(() => {
    void scanAndAttach();
  }, POLL_INTERVAL_MS);
}

void main().catch((err) => {
  appendLog(`Fatal error: ${err?.stack || err}`);
  process.exit(1);
});
