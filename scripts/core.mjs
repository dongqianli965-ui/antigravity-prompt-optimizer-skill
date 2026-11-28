// Antigravity Prompt Optimizer Skill 共享核心模块（路径探测、幂等补丁、备份还原与轻量 CDP 会话）
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const SKILL_ROOT = path.resolve(__dirname, '..');
export const ASSETS_VENDOR_DIR = path.join(SKILL_ROOT, 'assets', 'vendor');

/**
 * 解析本机 ~/.gemini、Obsidian Prism 与独立模式数据目录。
 */
export function resolvePaths(homeDir = os.homedir()) {
  const geminiConfigDir = path.join(homeDir, '.gemini', 'config');
  const prismDir = path.join(geminiConfigDir, 'plugins', 'obsidian-prism');
  const stateDir = path.join(geminiConfigDir, 'antigravity-prompt-optimizer');
  const backupDir = path.join(stateDir, 'prism-backup');
  return {
    homeDir,
    geminiConfigDir,
    prismDir,
    stateDir,
    backupDir,
    standalonePidFile: path.join(stateDir, 'daemon.pid.json'),
    standaloneLogFile: path.join(stateDir, 'daemon.log'),
    suggesterCfgFile: path.join(geminiConfigDir, 'obsidian-prism-suggester.json'),
  };
}

/**
 * 检测本机是否完整安装了 Obsidian Prism 插件。
 */
export function detectPrismInstallation(prismDir) {
  if (!prismDir || !fs.existsSync(prismDir)) {
    return { installed: false, reason: 'dir-missing' };
  }
  const required = [
    'cdp.js',
    'src/daemon/constants.mjs',
    'src/channels/registry.cjs',
    'src/channels/builders-addons.cjs',
    'src/channels/channel-teardowns.cjs',
    'vendor/prompt-suggester/suggester-client.js',
    'vendor/prompt-suggester/suggester-service.mjs',
    'vendor/prompt-suggester/suggester-settings-ui.js',
    'tools/install-plugin.cjs',
  ];
  const missing = required.filter((rel) => !fs.existsSync(path.join(prismDir, rel)));
  return {
    installed: missing.length === 0,
    missing,
  };
}

/**
 * 原子写入文件，避免部分写入破坏 JSON 或源码。
 */
export function atomicWriteFileSync(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

/**
 * 安全加载 suggester-service 与 translator-service（优先复用本机 Prism 服务，缺失时回退 Skill 内置垫片）。
 */
export async function loadOptimizerServices(homeDir = os.homedir()) {
  const { prismDir, geminiConfigDir } = resolvePaths(homeDir);
  const prismCheck = detectPrismInstallation(prismDir);
  const usePrism = prismCheck.installed;

  const trPath = usePrism
    ? path.join(prismDir, 'vendor', 'thought-translator', 'translator-service.mjs')
    : path.join(ASSETS_VENDOR_DIR, 'thought-translator', 'translator-service.mjs');
  const sgPath = usePrism
    ? path.join(prismDir, 'vendor', 'prompt-suggester', 'suggester-service.mjs')
    : path.join(ASSETS_VENDOR_DIR, 'prompt-suggester', 'suggester-service.mjs');

  const trMod = await import(pathToFileURL(trPath).href);
  const sgMod = await import(pathToFileURL(sgPath).href);

  const translator = new trMod.ThoughtTranslatorService({ homeDir, configDir: geminiConfigDir });
  const suggester = sgMod.createPromptSuggesterService({
    configDir: geminiConfigDir,
    translatorService: translator,
  });

  return { mode: usePrism ? 'prism' : 'standalone', translator, suggester };
}

/**
 * 定义对 Obsidian Prism 核心通道文件施加的幂等锚点补丁清单。
 */
export function getPrismAnchorPatches() {
  return [
    {
      relPath: 'src/daemon/constants.mjs',
      marker: "'optimize',",
      target: "  'suggest',\n  'cancel',",
      replacement: "  'suggest',\n  'optimize',\n  'cancel',",
    },
    {
      relPath: 'src/channels/registry.cjs',
      marker: 'budgetBytes: 80 * 1024',
      target: 'tracksSkippedNonHost: true, budgetBytes: 72 * 1024,',
      replacement: 'tracksSkippedNonHost: true, budgetBytes: 80 * 1024,',
    },
    {
      relPath: 'src/channels/builders-addons.cjs',
      marker: 'ag-prism-optimizer-css',
      target:
        "      try { document.getElementById?.('ag-prism-suggester-css')?.remove?.(); } catch {}\n" +
        "      try { document.getElementById?.('ag-prism-model-dd-css')?.remove?.(); } catch {}\n" +
        "      try { document.querySelectorAll?.('[data-testid=\"prism-suggest-trigger\"], [data-testid=\"prism-ghost-overlay\"]')?.forEach?.((n) => n.remove()); } catch {}",
      replacement:
        "      try { document.getElementById?.('ag-prism-suggester-css')?.remove?.(); } catch {}\n" +
        "      try { document.getElementById?.('ag-prism-optimizer-css')?.remove?.(); } catch {}\n" +
        "      try { document.getElementById?.('ag-prism-model-dd-css')?.remove?.(); } catch {}\n" +
        "      try { document.querySelectorAll?.('[data-testid=\"prism-suggest-trigger\"], [data-testid=\"prism-prompt-optimize-btn\"], [data-testid=\"prism-ghost-overlay\"]')?.forEach?.((n) => n.remove()); } catch {}\n" +
        "      try { document.querySelectorAll?.('[data-ag-prism-optimizing]')?.forEach?.((el) => el.removeAttribute('data-ag-prism-optimizing')); } catch {}",
    },
    {
      relPath: 'src/channels/channel-teardowns.cjs',
      marker: 'ag-prism-optimizer-css',
      target:
        "  try { document.getElementById?.('ag-prism-suggester-css')?.remove?.(); } catch {}\n" +
        "  try { document.getElementById?.('ag-prism-model-dd-css')?.remove?.(); } catch {}\n" +
        "  try { document.querySelectorAll?.('[data-testid=\"prism-suggest-trigger\"], [data-testid=\"prism-ghost-overlay\"]')?.forEach?.((n) => n.remove()); } catch {}",
      replacement:
        "  try { document.getElementById?.('ag-prism-suggester-css')?.remove?.(); } catch {}\n" +
        "  try { document.getElementById?.('ag-prism-optimizer-css')?.remove?.(); } catch {}\n" +
        "  try { document.getElementById?.('ag-prism-model-dd-css')?.remove?.(); } catch {}\n" +
        "  try { document.querySelectorAll?.('[data-testid=\"prism-suggest-trigger\"], [data-testid=\"prism-prompt-optimize-btn\"], [data-testid=\"prism-ghost-overlay\"]')?.forEach?.((n) => n.remove()); } catch {}\n" +
        "  try { document.querySelectorAll?.('[data-ag-prism-optimizing]')?.forEach?.((el) => el.removeAttribute('data-ag-prism-optimizing')); } catch {}",
    },
  ];
}

/**
 * 清理 Obsidian Prism 编译磁盘缓存，确保热重载立即编译最新通道源码。
 */
export function clearPrismBundleCache(prismDir) {
  const cacheDir = path.join(prismDir, '.bundle-cache');
  const cacheFile = path.join(prismDir, '.bundle-cache.json');
  if (fs.existsSync(cacheDir)) fs.rmSync(cacheDir, { recursive: true, force: true });
  if (fs.existsSync(cacheFile)) fs.rmSync(cacheFile, { force: true });
}

/**
 * 探测正在运行的 Antigravity DevToolsActivePort 调试端口。
 */
export function discoverAntigravityDebugPort() {
  const candidates = [];
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    candidates.push(path.join(appData, 'Antigravity', 'DevToolsActivePort'));
  } else if (process.platform === 'darwin') {
    candidates.push(path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort'));
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    candidates.push(path.join(xdg, 'Antigravity', 'DevToolsActivePort'));
  }
  for (const fp of candidates) {
    try {
      if (!fs.existsSync(fp)) continue;
      const lines = fs.readFileSync(fp, 'utf8').trim().split(/\r?\n/);
      const port = Number(lines[0]);
      if (Number.isInteger(port) && port > 0 && port < 65536) {
        return { port, portFile: fp };
      }
    } catch {}
  }
  return { port: 0, portFile: '' };
}

/**
 * 通过本地 HTTP 查询 Antigravity 打开的页面目标列表。
 */
export function fetchCdpTargets(port) {
  return new Promise((resolve) => {
    if (!port) return resolve([]);
    const req = http.get({ host: '127.0.0.1', port, path: '/json/list', timeout: 2500 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try {
          const list = JSON.parse(body);
          resolve(Array.isArray(list) ? list : []);
        } catch {
          resolve([]);
        }
      });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      try { req.destroy(); } catch {}
      resolve([]);
    });
  });
}

/**
 * 判断 CDP 页面是否为主 Antigravity 工作区页面。
 */
export function isEligibleAntigravityPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  const u = String(target.url || '');
  if (!u || u.startsWith('devtools://') || u.startsWith('chrome-extension://')) return false;
  return u.startsWith('vscode-file://') || u.startsWith('file://') || /antigravity/i.test(String(target.title || ''));
}

/**
 * 零第三方依赖 RFC6455 WebSocket 轻量 CDP 会话客户端（兼容 Node 18+）。
 */
export class MinimalCdpClient {
  constructor(socket) {
    this._socket = socket;
    this._buf = Buffer.alloc(0);
    this._seq = 0;
    this._pending = new Map();
    this._eventListeners = new Set();
    this._closed = false;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._cleanup());
    socket.on('error', () => this._cleanup());
  }

  static connect(wsUrl, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      let parsed;
      try {
        parsed = new URL(wsUrl);
      } catch (err) {
        return reject(err);
      }
      const host = parsed.hostname || '127.0.0.1';
      const port = Number(parsed.port) || 80;
      const key = crypto.randomBytes(16).toString('base64');
      const socket = net.createConnection({ host, port });

      const timer = setTimeout(() => {
        try { socket.destroy(); } catch {}
        reject(new Error('CDP handshake timeout'));
      }, timeoutMs);

      let headBuf = Buffer.alloc(0);
      const onHandshake = (chunk) => {
        headBuf = Buffer.concat([headBuf, chunk]);
        const idx = headBuf.indexOf('\r\n\r\n');
        if (idx === -1) return;
        socket.off('data', onHandshake);
        clearTimeout(timer);
        const headerText = headBuf.subarray(0, idx).toString('utf8');
        if (!/^HTTP\/1\.1\s+101\b/i.test(headerText)) {
          try { socket.destroy(); } catch {}
          return reject(new Error('CDP WebSocket upgrade failed'));
        }
        const client = new MinimalCdpClient(socket);
        const rest = headBuf.subarray(idx + 4);
        if (rest.length > 0) client._onData(rest);
        resolve(client);
      };

      socket.on('data', onHandshake);
      socket.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      socket.once('connect', () => {
        const reqPath = `${parsed.pathname}${parsed.search || ''}`;
        socket.write(
          `GET ${reqPath} HTTP/1.1\r\n` +
            `Host: ${host}:${port}\r\n` +
            `Upgrade: websocket\r\n` +
            `Connection: Upgrade\r\n` +
            `Sec-WebSocket-Key: ${key}\r\n` +
            `Sec-WebSocket-Version: 13\r\n\r\n`
        );
      });
    });
  }

  _cleanup() {
    if (this._closed) return;
    this._closed = true;
    for (const [, p] of this._pending) {
      clearTimeout(p.timer);
      p.reject(new Error('CDP connection closed'));
    }
    this._pending.clear();
    this._eventListeners.clear();
  }

  _sendFrame(opcode, payloadBuf) {
    if (this._closed) return;
    const len = payloadBuf.length;
    const mask = crypto.randomBytes(4);
    let head;
    if (len < 126) {
      head = Buffer.alloc(2);
      head[0] = 0x80 | opcode;
      head[1] = 0x80 | len;
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | opcode;
      head[1] = 0x80 | 126;
      head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | opcode;
      head[1] = 0x80 | 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i++) {
      masked[i] = payloadBuf[i] ^ mask[i & 3];
    }
    this._socket.write(Buffer.concat([head, mask, masked]));
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const opcode = b0 & 0x0f;
      const isMasked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;
      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        payloadLen = Number(this._buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = isMasked ? 4 : 0;
      if (this._buf.length < offset + maskLen + payloadLen) return;
      let payload = this._buf.subarray(offset + maskLen, offset + maskLen + payloadLen);
      if (isMasked) {
        const m = this._buf.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ m[i & 3];
        payload = unmasked;
      }
      this._buf = this._buf.subarray(offset + maskLen + payloadLen);

      if (opcode === 0x08) {
        try { this._sendFrame(0x08, Buffer.alloc(0)); } catch {}
        this.close();
        return;
      }
      if (opcode === 0x09) {
        this._sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x01 || opcode === 0x00) {
        try {
          const msg = JSON.parse(payload.toString('utf8'));
          if (typeof msg.id === 'number') {
            const p = this._pending.get(msg.id);
            if (p) {
              this._pending.delete(msg.id);
              clearTimeout(p.timer);
              if (msg.error) p.reject(new Error(msg.error.message || 'CDP error'));
              else p.resolve(msg.result);
            }
          } else if (msg.method) {
            for (const fn of this._eventListeners) {
              try { fn(msg); } catch {}
            }
          }
        } catch {}
      }
    }
  }

  onEvent(fn) {
    this._eventListeners.add(fn);
    return () => this._eventListeners.delete(fn);
  }

  send(method, params = {}, timeoutMs = 8000) {
    if (this._closed) return Promise.reject(new Error('CDP closed'));
    const id = ++this._seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      this._sendFrame(0x01, Buffer.from(JSON.stringify({ id, method, params }), 'utf8'));
    });
  }

  async evaluate(expression, returnByValue = true, timeoutMs = 8000) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue,
      awaitPromise: true,
    }, timeoutMs);
    return res?.result?.value;
  }

  close() {
    this._cleanup();
    try { this._socket.destroy(); } catch {}
  }
}

/**
 * 检查指定 PID 进程是否仍在运行。
 */
export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
