// 独立运行兼容垫片：当目标环境未安装 Obsidian Prism 时，为 suggester-service.mjs 提供零外部依赖的 HTTP 与凭证适配
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEY_REDACT_RE = /(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})/g;
const URL_KEY_PARAM_RE = /([?&](?:api_?key|key|token|access_token)=)[^&\s]+/gi;
const URL_USERINFO_PASS_RE = /(https?:\/\/[^:/\s@]+:)[^@\s/]+@/gi;

/**
 * 脱敏字符串中的密钥与凭证参数，防止错误输出泄露敏感凭据。
 */
export function redactSecrets(text, explicitKey = '') {
  let out = String(text || '')
    .replace(KEY_REDACT_RE, '***REDACTED***')
    .replace(URL_KEY_PARAM_RE, '$1***REDACTED***')
    .replace(URL_USERINFO_PASS_RE, '$1***REDACTED***@');
  const k = String(explicitKey || '').trim();
  if (k && k.length >= 4) {
    out = out.split(k).join('***REDACTED***');
    try {
      const enc = encodeURIComponent(k);
      if (enc && enc !== k && enc.length >= 4) {
        out = out.split(enc).join('***REDACTED***');
      }
    } catch {}
  }
  return out;
}

/**
 * 判断地址是否为本机或内网免密端点（如 Ollama / LM Studio / vLLM）。
 */
export function isKeylessAllowedEndpoint(rawUrl) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return false;
  const withProto = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw) ? raw : `http://${raw}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:1' ||
      /^127(?:\.\d{1,3}){3}$/.test(host) ||
      /^10(?:\.\d{1,3}){3}$/.test(host) ||
      /^192\.168(?:\.\d{1,3}){2}$/.test(host) ||
      /^172\.(?:1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2}$/.test(host) ||
      /\.(?:local|lan|internal)$/i.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * 为慢思考/推理模型生成关闭或低思考开销的参数，提升提示词优化响应速度。
 */
export function buildNoThinkingParams(model, baseUrl = '') {
  const m = String(model || '').trim().toLowerCase();
  if (!m) return null;
  const isOllama = /:11434(?:\/|$)/.test(String(baseUrl || ''));
  if (/qwen3|qwq|qwen/i.test(m)) {
    const p = { enable_thinking: false, chat_template_kwargs: { enable_thinking: false } };
    if (isOllama) p.reasoning_effort = 'none';
    return p;
  }
  if (/glm|zhipu|deepseek|doubao|kimi|moonshot/i.test(m)) {
    return { thinking: { type: 'disabled' } };
  }
  if (/(?:^|\/)o[134](?:[-_.]|$)|gpt-5|reasoning/i.test(m)) {
    return { reasoning_effort: 'low' };
  }
  return null;
}

/**
 * 轻量兼容性接口，模拟 ThoughtTranslatorService 的配置读取与安全请求能力。
 */
export class ThoughtTranslatorService {
  constructor(opts = {}) {
    const home = opts.homeDir || os.homedir();
    const cfgDir = opts.configDir || path.join(home, '.gemini', 'config');
    this.configFile = opts.configFile || path.join(cfgDir, 'obsidian-prism-thought.json');
    this.fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch;
  }

  loadStore() {
    try {
      if (fs.existsSync(this.configFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.profiles)) {
          return parsed;
        }
      }
    } catch {}
    return { activeProfileId: '', profiles: [] };
  }

  getSanitizedConfig() {
    const store = this.loadStore();
    return {
      activeProfileId: store.activeProfileId || '',
      profiles: (store.profiles || []).map((p) => ({
        id: String(p.id || ''),
        name: String(p.name || p.id || ''),
        baseUrl: String(p.baseUrl || ''),
        model: String(p.model || ''),
        hasApiKey: Boolean(p.apiKey),
        keylessAllowed: isKeylessAllowedEndpoint(p.baseUrl),
        maskedKey: p.apiKey ? '••••' : '',
      })),
    };
  }

  _resolveEffectiveCredentials(input = {}) {
    const store = this.loadStore();
    const prof =
      (store.profiles || []).find((p) => p.id === input.profileId) ||
      (store.profiles || [])[0] ||
      {};
    return {
      baseUrl: String(prof.baseUrl || '').trim().replace(/\/+$/, ''),
      apiKey: String(prof.apiKey || '').trim(),
      model: String(input.model || prof.model || '').trim(),
      baseUrlError: null,
    };
  }

  async _request(url, init = {}) {
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('Global fetch is unavailable in this Node.js runtime');
    }
    return this.fetchImpl(url, { ...init, redirect: 'error' });
  }

  async _readResponseTextBounded(res, maxBytes = 512 * 1024) {
    const txt = await res.text();
    if (Buffer.byteLength(txt, 'utf8') > maxBytes) {
      return txt.slice(0, maxBytes);
    }
    return txt;
  }

  dispose() {}
}
