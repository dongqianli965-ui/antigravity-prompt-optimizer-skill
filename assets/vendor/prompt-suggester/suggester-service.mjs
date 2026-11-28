// Obsidian Prism — Channel 11 Prompt Suggester Service (Beta)

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  buildNoThinkingParams,
  isKeylessAllowedEndpoint,
  redactSecrets,
} from '../thought-translator/translator-service.mjs';

export const ALLOWED_SUGGESTER_ACTIONS = new Set([
  'get-config',
  'save-config',
  'fetch-models',
  'test-connection',
  'suggest',
  'optimize',
  'cancel',
  'clear-cache',
]);

export const DEFAULT_SUGGESTER_CONFIG = Object.freeze({
  version: 1,
  enabled: false,
  optimizerEnabled: true,
  ttlMinutes: 15,
  activeProfileId: '',
  modelsByProfile: Object.freeze({}),
});

const MAX_TURNS = 6;
const MAX_TURN_CHARS = 2200;
const MAX_TOTAL_CONTEXT_CHARS = 7200;
const MAX_CACHE_ENTRIES = 32;

const SYCOPHANTIC_PREFIX_RE =
  /^(?:(?:太厉害了|太棒了|太好了|太强了|非常好|非常棒|很棒|好棒|真棒|牛啊|完美|好的|明白|收到|谢谢(?:你)?|非常感谢|辛苦了|Awesome|Great(?:\s+job|\s+work)?|Nice(?:\s+work)?|Looks\s+good|Perfect|Amazing|Got\s+it|Okay|Thanks(?:\s+a\s+lot)?|Thank\s+you|素晴らしい|すごい|完璧です|了解です|わかりました|ありがとう(?:ございます)?)[!！,，。.\s]+)+/i;

const BRACKET_PLACEHOLDER_RE =
  /\[[^\]\n]{1,24}(?:数据|结果|输出|日志|内容|路径|代码|data|result|output|log|path|here)[^\]\n]*\]/i;

// 拦截用户自言自语式独白（例如“我先去看看”），仅保留面向 AI 的明确指令
const SELF_NARRATION_RE =
  /^(?:我(?:先|去|先去|现在去|去打开|去看看|去看下|去试下|去试试|自己去)|让我(?:先)?(?:去|自己去)|(?:let\s+me|i\s+will|i'll)\s+go\s+(?:check|look|test|try|open)\b)/i;

// 严格互斥的简/繁高频特征字集合（不含简繁共用字）
const SIMP_ONLY_RE = /[这们个说请让给对发会时过还开关验证设档实际显处点线与为么仅没记认种现动页选闭体国语]/g;
const TRAD_ONLY_RE = /[這們個說請讓給對發會時過還開關驗證設檔實際顯處點線與為麼僅沒記認種現動頁選閉體國語]/g;

// 西/法/德拉丁语系特征字符与常用词，避免西/法/德对话被误判覆写为英文
const DE_DIACRITIC_RE = /[äöüßÄÖÜ]/g;
const DE_WORD_RE =
  /\b(?:der|die|das|und|oder|nicht|bitte|für|mit|von|den|dem|ein|eine|einen|ist|sind|wir|ich|kann|prüfe|prüfen|führe|ausführen|behebe|beheben|fehler|datei|änderungen|weiter)\b/gi;
const FR_DIACRITIC_RE = /[çœæàâèêëîïôùûüÇŒÆÀÂÈÊËÎÏÔÙÛÜ]/g;
const FR_WORD_RE =
  /\b(?:le|la|les|des|du|une|pour|avec|dans|sur|pas|est|sont|nous|vous|merci|vérifie|vérifier|exécute|exécuter|corrige|corriger|fichier|erreur|cette|ceci|continue|continuer)\b/gi;
const ES_DIACRITIC_RE = /[¿¡ñÑáéíóúÁÉÍÓÚ]/g;
const ES_WORD_RE =
  /\b(?:el|la|los|las|del|una|para|por|con|sin|pero|que|qué|cómo|esto|esta|este|favor|ejecuta|ejecutar|revisa|revisar|corrige|corregir|archivo|pruebas|prueba|código|errores|continúa|continuar)\b/gi;

// 过滤非对话专用模型（嵌入、语音、图像/视频生成、审核等），并优先排序低延迟轻量对话模型
const NON_CHAT_MODEL_RE = new RegExp(
  [
    '(?:^|[-_/:.])(?:embedding|embeddings|rerank|moderation|whisper|tts|transcribe|imagen|dall-e|veo|sora|lyria|aqa)(?:$|[-_/:.\\d])',
    '(?:^|[-_/:.])(?:native-audio|computer-use|deep-research|robotics|customtools|live-translate|nano-banana)(?:$|[-_/:.\\d])',
    '-image(?:-|$)',
    '-live(?:-|$)',
    '-realtime(?:-|$)',
    '^antigravity-preview(?:-|$)',
    '^gemini-decision(?:-|$)',
    '^genie-(?:\\d|$)',
    '^(?:babbage|davinci)-002$',
  ].join('|'),
  'i'
);
const FAST_CHAT_MODEL_RE = /(?:^|[-_/:.])(?:flash|mini|nano|haiku|deepseek-chat|turbo|lite)(?:$|[-_/:.\d])/i;

// 规范 9 语语言码（zh-CN/zh-TW/en/ja/ko/es/fr/de/tr）
function normalizeSuggesterLang(raw, defaultLang = 'en') {
  const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s || s === 'auto') return defaultLang;
  if (s === 'yue' || s.startsWith('yue-') || s === 'zh-yue' || s.includes('cantonese')) return 'zh-CN';
  if (/^zh-(tw|hk|mo|hant)/.test(s) || s === 'tw' || s === 'hant') return 'zh-TW';
  if (/^zh(?:\b|-)/.test(s)) return 'zh-CN';
  if (/^(ja|jp)(?:\b|-)/.test(s) || s === 'japanese') return 'ja';
  if (/^(ko|kr)(?:\b|-)/.test(s) || s === 'korean') return 'ko';
  if (/^es(?:\b|-)/.test(s) || s === 'spanish') return 'es';
  if (/^fr(?:\b|-)/.test(s) || s === 'french') return 'fr';
  if (/^de(?:\b|-)/.test(s) || s === 'german') return 'de';
  if (/^tr(?:\b|-)/.test(s) || s === 'turkish' || s === 'türkçe') return 'tr';
  if (/^en(?:\b|-)/.test(s) || s === 'english') return 'en';
  return defaultLang;
}

export function curateChatModelList(rawModels = []) {
  if (!Array.isArray(rawModels) || rawModels.length === 0) return [];
  const unique = Array.from(
    new Set(rawModels.map((m) => String(m || '').trim()).filter(Boolean))
  );
  const chatCapable = unique.filter((id) => !NON_CHAT_MODEL_RE.test(id));
  const pool = chatCapable.length > 0 ? chatCapable : unique;
  return pool.sort((a, b) => {
    const aFast = FAST_CHAT_MODEL_RE.test(a) ? 0 : 1;
    const bFast = FAST_CHAT_MODEL_RE.test(b) ? 0 : 1;
    if (aFast !== bFast) return aFast - bFast;
    return a.localeCompare(b);
  });
}

function assertNoSymlinkSync(targetPath, label = 'path') {
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link for ${label}`);
    }
    return st;
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

// 使用随机临时文件与 Windows 锁冲突退避重试实现原子写盘（对齐 translator-service.mjs）
function atomicWriteJsonSync(filePath, dataObj) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  assertNoSymlinkSync(dir, 'config directory');
  assertNoSymlinkSync(filePath, 'config file');
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const raw = JSON.stringify(dataObj, null, 2) + '\n';
  try {
    fs.writeFileSync(tmpPath, raw, { encoding: 'utf8', mode: 0o600 });
    for (let attempt = 0; ; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        break;
      } catch (err) {
        if (
          process.platform !== 'win32' ||
          attempt >= 3 ||
          !['EBUSY', 'EPERM', 'EACCES', 'EEXIST'].includes(err?.code)
        ) {
          throw err;
        }
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
        } catch {}
      }
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function sameUrlOrigin(u1, u2) {
  try {
    return new URL(String(u1 || '').trim()).origin === new URL(String(u2 || '').trim()).origin;
  } catch {
    return false;
  }
}

// 联合脱敏所有已知密钥与内置凭据正则，避免任意已保存渠道的 API Key 外泄
function redactWithKeys(text, keys = []) {
  const list = Array.isArray(keys)
    ? Array.from(new Set(keys.map((k) => String(k || '').trim()).filter(Boolean)))
    : typeof keys === 'string' && keys.trim()
    ? [keys.trim()]
    : [];
  let out = redactSecrets(text, list[0] || '');
  for (let i = 1; i < list.length; i++) {
    out = redactSecrets(out, list[i]);
  }
  return out;
}

export function sanitizeSuggesterConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  // Beta 功能严格 Fail-Closed：缺失 enabled 字段时一律默认为 false，杜绝残缺配置静默耗配额
  const enabled = Boolean(src.enabled);
  // 提示词框内置优化按钮仅在用户主动点击时触发（0 后台自动调用），默认开启
  const optimizerEnabled = src.optimizerEnabled === undefined ? true : Boolean(src.optimizerEnabled);
  const rawTtl = Number(src.ttlMinutes);
  const ttlMinutes = Number.isFinite(rawTtl)
    ? Math.max(1, Math.min(120, Math.round(rawTtl)))
    : 15;
  const rawProf =
    typeof src.activeProfileId === 'string'
      ? src.activeProfileId
      : typeof src.profileId === 'string'
      ? src.profileId
      : '';
  const activeProfileId = rawProf.trim().slice(0, 80);

  const modelsByProfile = {};
  if (src.modelsByProfile && typeof src.modelsByProfile === 'object' && !Array.isArray(src.modelsByProfile)) {
    for (const [k, v] of Object.entries(src.modelsByProfile)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const pid = String(k || '').trim().slice(0, 80);
      const mid = typeof v === 'string' ? v.trim().slice(0, 140) : '';
      if (pid && mid) modelsByProfile[pid] = mid;
    }
  }

  return {
    version: 1,
    enabled,
    optimizerEnabled,
    ttlMinutes,
    activeProfileId,
    modelsByProfile,
  };
}

export function detectConversationLang(turns = [], fallbackLang = 'en') {
  const normFallback = normalizeSuggesterLang(fallbackLang, 'en');
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (!t || t.role !== 'user') continue;
    const s = String(t.text || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/`[^`\n]+`/g, ' ')
      .replace(/https?:\/\/\S+/g, ' ')
      .trim();
    if (!s) continue;

    // 1) 日文假名检测
    const kana = (s.match(/[\u3040-\u30ff]/g) || []).length;
    if (kana >= 2) return 'ja';

    // 2) 韩文谚文检测
    const hangul = (s.match(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g) || []).length;
    if (hangul >= 2) return 'ko';

    // 3) 汉字简繁检测（不返回 yue）
    const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
    if (cjk >= 2) {
      const simpHits = (s.match(SIMP_ONLY_RE) || []).length;
      const tradHits = (s.match(TRAD_ONLY_RE) || []).length;
      if (tradHits >= 2 && tradHits > simpHits * 2) return 'zh-TW';
      if (simpHits >= 1) return 'zh-CN';
      if (normFallback === 'zh-TW') return 'zh-TW';
      return 'zh-CN';
    }

    // 4) 拉丁语系检测：识别西/法/德特征，并避免把 es/fr/de 兜底强行覆写为 en
    const latinWords = (s.match(/[A-Za-z\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u00ff]{2,}/g) || []).length;
    if (latinWords >= 2) {
      const deScore = (s.match(DE_DIACRITIC_RE) || []).length * 2 + (s.match(DE_WORD_RE) || []).length;
      const frScore = (s.match(FR_DIACRITIC_RE) || []).length * 2 + (s.match(FR_WORD_RE) || []).length;
      const esScore = (s.match(ES_DIACRITIC_RE) || []).length * 2 + (s.match(ES_WORD_RE) || []).length;
      const scores = [
        ['de', deScore],
        ['fr', frScore],
        ['es', esScore],
      ].sort((a, b) => b[1] - a[1]);
      if (scores[0][1] >= 2) {
        if (scores[0][1] > scores[1][1]) return scores[0][0];
        if (normFallback === scores[0][0] || normFallback === scores[1][0]) return normFallback;
        return scores[0][0];
      }
      if (normFallback === 'es' || normFallback === 'fr' || normFallback === 'de') {
        return normFallback;
      }
      return 'en';
    }
  }
  return normFallback;
}

export function sanitizeConversationTurns(rawTurns = [], explicitKeys = '') {
  if (!Array.isArray(rawTurns)) return [];
  const cleaned = [];
  for (const item of rawTurns) {
    if (!item || typeof item !== 'object') continue;
    const role = item.role === 'assistant' ? 'assistant' : item.role === 'user' ? 'user' : '';
    if (!role) continue;
    let text = String(item.text || '')
      .replace(/\r\n/g, '\n')
      .replace(/<\/?(?:conversation_turn|conversation_context|thought_source|system_instruction)\b[^>]*>/gi, '')
      .replace(/^(?:Agent working|Running\s*[^\n]*)\s*$/gim, '')
      .replace(/```[\w-]*\n([\s\S]*?)```/g, (full, code) => {
        const trimmedCode = String(code || '').trim();
        if (trimmedCode.length <= 450) return full;
        return `\`\`\`\n${trimmedCode.slice(0, 300)}\n... [truncated]\n\`\`\``;
      });
    text = redactWithKeys(text, explicitKeys)
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text) continue;
    if (role === 'assistant' && /^(?:Agent working|Thinking|Running\b)/i.test(text) && text.length < 140) {
      continue;
    }
    if (text.length > MAX_TURN_CHARS) {
      text =
        role === 'assistant'
          ? `${text.slice(0, 700)}\n...\n${text.slice(-1400)}`
          : text.slice(-MAX_TURN_CHARS);
    }
    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === role) {
      prev.text = `${prev.text}\n\n${text}`.slice(-MAX_TURN_CHARS);
    } else {
      cleaned.push({ role, text });
    }
  }

  const recent = cleaned.slice(-MAX_TURNS);
  let total = 0;
  const bounded = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const t = recent[i];
    if (total + t.text.length > MAX_TOTAL_CONTEXT_CHARS && bounded.length >= 2) {
      const remain = MAX_TOTAL_CONTEXT_CHARS - total;
      if (remain > 200) {
        bounded.unshift({ role: t.role, text: t.text.slice(-remain) });
      }
      break;
    }
    total += t.text.length;
    bounded.unshift(t);
  }
  return bounded;
}

export function parseSingleSuggestion(rawText = '') {
  const text = String(rawText || '')
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\w-]*|```/g, '')
    .trim();
  if (!text) return '';

  const cleanOne = (s) =>
    String(s || '')
      .replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '')
      .replace(/^["'「『“”]+|["'」』“”]+$/g, '')
      .replace(SYCOPHANTIC_PREFIX_RE, '')
      .replace(/\s+/g, ' ')
      .replace(/[。.]+$/, '')
      .trim();

  const isAcceptable = (s) => {
    if (!s || s.length < 2 || s.length > 120) return false;
    if (/^(?:suggestion|output|none|null|nothing|n\/a|empty|silence|无|暂无)\s*:?\.?$/i.test(s)) return false;
    if (s.startsWith('{') || s.startsWith('[')) return false;
    if (BRACKET_PLACEHOLDER_RE.test(s)) return false;
    if (SELF_NARRATION_RE.test(s)) return false;
    return true;
  };

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      const cand =
        typeof parsed?.suggestion === 'string'
          ? parsed.suggestion
          : Array.isArray(parsed?.suggestions)
          ? parsed.suggestions[0]
          : Array.isArray(parsed)
          ? parsed[0]
          : '';
      const cleaned = cleanOne(cand);
      if (isAcceptable(cleaned)) return cleaned;
    } catch {}
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const cleaned = cleanOne(rawLine);
    if (isAcceptable(cleaned)) return cleaned;
  }
  return '';
}

function buildSamplingInstruction(lang = 'en') {
  const langLabelMap = {
    'zh-CN': 'Simplified Chinese (简体中文 — strictly Simplified characters, NEVER Traditional Chinese)',
    'zh-TW': 'Traditional Chinese (繁體中文)',
    en: 'English',
    ja: 'Japanese (日本語)',
    ko: 'Korean (한국어)',
    es: 'Spanish (Español)',
    fr: 'French (Français)',
    de: 'German (Deutsch)',
    tr: 'Turkish (Türkçe)',
  };
  const normLang = normalizeSuggesterLang(lang, 'en');
  const langLabel = langLabelMap[normLang] || langLabelMap.en;

  return [
    '[SUGGESTION MODE: Predict what the user might naturally type next into the coding agent.]',
    'FIRST: Look at the user\'s recent messages and original goal. Your job is to help the user save time and phrase their next prompt cleanly ALONG THEIR EXISTING DIRECTION — NEVER invent new tasks or change their direction.',
    'THE TEST: Would the user see it and think "I was just about to type that"?',
    '',
    'WHEN TO SUGGEST (be specific, crisp, and natural):',
    '- Assistant asked a confirmation/choice question at the end -> phrase the natural decision aligned with the user\'s prior intent (e.g., "按这个方案改", "好，把这部分补齐").',
    '- User asked for a multi-step goal and an earlier step just finished -> prompt the remaining step they already asked for (e.g., user asked "fix bug and run tests", bug is fixed -> "跑一下测试验证"; diagnosis finished -> "按这个原因修复").',
    '- Code was just written/modified but not yet verified or committed -> suggest the immediate verification or commit only if clearly expected in this workflow.',
    '',
    'WHEN TO STAY SILENT (reply with NOTHING):',
    '- The task is already implemented, tested, and deployed/verified with NO open question or unfinished step -> reply NOTHING.',
    '- After an ambiguous error or open-ended design trade-off where the user needs to think or inspect -> reply NOTHING.',
    '',
    'NEVER SUGGEST:',
    '- New feature ideas, extra audits, or tangential checks the user never asked about (e.g., do NOT invent "检查不同分辨率适配" or "优化性能").',
    '- Self-action monologues ("我去设置里看下", "我先试试", "Let me check").',
    '- Evaluative/flattery filler ("太棒了", "好的谢谢", "looks good", "thanks").',
    '- Assistant-voice ("我来...", "Let me...", "I\'ll...") or multiple sentences.',
    '',
    `Format: ONE short, direct phrase in ${langLabel} (4-22 CJK characters or 2-12 Latin words), matching the user's concise tone, with no quotes and no trailing period. Or reply with NOTHING.`,
  ].join('\n');
}

function buildLowEffortParams(model, baseUrl = '') {
  const base = buildNoThinkingParams(model, baseUrl);
  if (base) return base;
  const m = String(model || '').trim().toLowerCase();
  if (/^gemini-(?:2\.5|3)/i.test(m)) {
    return { reasoning_effort: 'low' };
  }
  return null;
}

// 缓存暂时欠费/鉴权失败 (401/402/403) 的环境变量渠道，避免重复卡顿等待
const _envCooldownUntil = new Map();

// 解析本机环境变量中显式配置的公开大模型凭据列表（支持多路自动故障转移）
function resolveEnvModelCandidates(env = process.env) {
  if (!env || typeof env !== 'object') return [];
  const now = Date.now();
  const list = [];
  const pushIf = (provider, profileName, rawKey, baseUrl, model) => {
    const key = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!key) return;
    const until = _envCooldownUntil.get(provider) || 0;
    if (until > now) return;
    list.push({
      provider,
      profileName,
      baseUrl: String(baseUrl || '').trim().replace(/\/+$/, ''),
      apiKey: key,
      model: String(model || '').trim(),
    });
  };
  pushIf('openai-env', 'OpenAI (Env)', env.OPENAI_API_KEY, env.OPENAI_BASE_URL || 'https://api.openai.com/v1', env.OPENAI_MODEL || 'gpt-4o-mini');
  pushIf('gemini-env', 'Gemini (Env)', env.GEMINI_API_KEY, 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash');
  pushIf('apimart-env', 'APIMart (Env)', env.APIMART_API_KEY, env.APIMART_BASE_URL || 'https://api.apimart.ai/v1', env.APIMART_MODEL || 'gpt-4o-mini');
  pushIf('deepseek-env', 'DeepSeek (Env)', env.DEEPSEEK_API_KEY, env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com/v1', env.DEEPSEEK_MODEL || 'deepseek-chat');
  return list;
}

// 净化模型返回的优化后提示词（剥离思考标签、外层误包代码块、元说明标题与成对引号，并守护 @文件引用）
export function parseOptimizedPrompt(rawText = '', seedText = '') {
  let text = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!text) return '';

  // 仅当整体被单一外层 ```markdown/prompt/text 围栏完整包裹时剥离外层围栏，保留内部嵌有代码块的正常结构
  const outerFenceMatch = text.match(/^```(?:markdown|md|prompt|text|plaintext)?\s*\n([\s\S]*?)\n```\s*$/i);
  if (outerFenceMatch && !outerFenceMatch[1].includes('```')) {
    text = outerFenceMatch[1].trim();
  }

  // 剥离模型常见的元前言引导行
  text = text
    .replace(
      /^(?:(?:优化后的提示词|重塑后的提示词|专业化提示词|提示词优化结果|改写后的提示词|以下(?:是|为)(?:优化|重塑)后的提示词|Optimized\s+Prompt|Refined\s+Prompt|Reshaped\s+Prompt|Here\s+is\s+the\s+(?:optimized|refined|reshaped)\s+prompt)\s*[:：]\s*\n*)/i,
      ''
    )
    .trim();

  // 剥离整段首尾包裹引号
  if (
    (text.startsWith('"') && text.endsWith('"') && text.slice(1, -1).indexOf('"') === -1) ||
    (text.startsWith('“') && text.endsWith('”') && text.slice(1, -1).indexOf('”') === -1) ||
    (text.startsWith('「') && text.endsWith('」') && text.slice(1, -1).indexOf('」') === -1)
  ) {
    text = text.slice(1, -1).trim();
  }

  // 守护原始输入中的 @路径 引用与前导 /斜杠指令不丢失
  const seed = String(seedText || '');
  const mentions = Array.from(new Set(seed.match(/(?:^|\s)(@[\w./\\-]+)(?=\s|$)/g) || []))
    .map((m) => m.trim())
    .filter((m) => m.length > 1 && !text.includes(m));
  if (mentions.length > 0) {
    text = `${mentions.join(' ')} ${text}`;
  }

  return text.replace(/\n{3,}/g, '\n\n').trim();
}

// 构建面向初稿精炼与多轮重复重塑的工业级系统指令
function buildOptimizeSystemInstruction(lang = 'zh-CN', iteration = 1, previousVariants = []) {
  const langLabelMap = {
    'zh-CN': 'Simplified Chinese (规范、地道、专业的简体中文)',
    'zh-TW': 'Traditional Chinese (專業繁體中文)',
    en: 'clear, idiomatic professional English',
    ja: 'natural, professional Japanese (日本語)',
    ko: 'natural, professional Korean (한국어)',
    es: 'clear, professional Spanish (Español)',
    fr: 'clear, professional French (Français)',
    de: 'clear, professional German (Deutsch)',
    tr: 'clear, professional Turkish (Türkçe)',
  };
  const normLang = normalizeSuggesterLang(lang, 'zh-CN');
  const langLabel = langLabelMap[normLang] || langLabelMap['zh-CN'];
  const step = Math.max(1, Number(iteration) || 1);

  let lensDirective = '';
  if (step === 1) {
    lensDirective = [
      'CURRENT LENS (Pass #1 — Clear & Structured Specification):',
      '- Transform the user\'s raw draft into a crystal-clear, specific, professional prompt.',
      '- Articulate the exact objective, concrete functional/visual/technical details implied by the user\'s intent, and expected quality.',
      '- If the request has multiple facets, use clean numbered or bulleted requirements (2-4 concise points) after a crisp opening goal statement; if ultra-simple, use 1-2 sharp sentences.',
    ].join('\n');
  } else if ((step - 2) % 3 === 0) {
    lensDirective = [
      `CURRENT LENS (Pass #${step} — Reshape: Compact High-Signal Single-Paragraph Directive):`,
      '- The user clicked Reshape! Output a COMPLETELY DIFFERENT structural format from Pass #1.',
      '- Write ONE dense, punchy, authoritative paragraph (NO bullet lists) that packs maximum engineering/creative precision, edge-case awareness, and quality standards into fluid prose.',
    ].join('\n');
  } else if ((step - 2) % 3 === 1) {
    lensDirective = [
      `CURRENT LENS (Pass #${step} — Reshape: Senior Architect & Edge-Case Contract):`,
      '- The user clicked Reshape again! Frame the prompt using three crisp labeled dimensions (translated into the target language, e.g., 【核心目标】/【实现约束】/【验收标准】 or [Objective] / [Constraints] / [Acceptance]).',
      '- Highlight architectural cleanliness, state/error boundaries, non-regression, and concrete verification.',
    ].join('\n');
  } else {
    lensDirective = [
      `CURRENT LENS (Pass #${step} — Reshape: Actionable Stepwise Execution Blueprint):`,
      '- The user clicked Reshape again! Organize the prompt as a clear, step-by-step execution sequence (Step 1 -> Step 2 -> Step 3) tailored to an autonomous AI agent, phrased freshly.',
    ].join('\n');
  }

  const prevBlock =
    Array.isArray(previousVariants) && previousVariants.length > 0
      ? [
          '',
          'PREVIOUS VERSIONS TO AVOID REPEATING (produce a genuinely fresh phrasing and structure while staying 100% faithful to the seed intent):',
          ...previousVariants
            .slice(-3)
            .map((v, idx) => `--- Previous #${idx + 1} ---\n${String(v || '').slice(0, 900)}`),
        ].join('\n')
      : '';

  return [
    'You are an elite Prompt Engineer embedded directly inside an AI IDE composer.',
    'Your ONLY job is to rewrite and elevate the user\'s draft prompt into a clear, specific, professional prompt ready to send to an AI coding/research assistant.',
    '',
    lensDirective,
    '',
    'STRICT RULES:',
    '1. DO NOT answer the prompt, DO NOT write the requested code/article, and DO NOT act as the assistant. Output ONLY the rewritten user prompt itself.',
    '2. Preserve 100% of the user\'s true intent, @file_mentions, /slash_commands, file paths, variable/function names, URLs, error logs, and explicit numbers.',
    '3. NEVER hallucinate unrelated features, fake file names, or arbitrary tech stacks the user did not ask for.',
    '4. NEVER use generic cliché roleplay openings like "You are an expert with 20 years of experience...". Start directly with clear, authoritative instructions.',
    `5. Output strictly in ${langLabel}. Output raw prompt text ONLY — no introductory commentary, no outer quotes, and no outer markdown code fences.`,
    prevBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

// 离线/无上游凭据时的 8 领域识别 × 5 范式专家级提示词瞬时重塑引擎
export function buildLocalFallbackOptimization(seedText = '', iteration = 1, lang = 'zh-CN') {
  const raw = String(seedText || '').replace(/\s+\n/g, '\n').trim();
  if (!raw) return '';
  const isZh = normalizeSuggesterLang(lang, 'zh-CN').startsWith('zh') || /[\u4e00-\u9fff]/.test(raw);
  const step = Math.max(1, Number(iteration) || 1);

  if (isZh) {
    // 剥离口语开场赘词，提炼干净利落的核心意图描述，同时保留全部技术/引用细节
    const core = raw
      .replace(/^(?:请问|麻烦你?|能不能|可以帮我|请你?帮我|帮我|我想让你?|我希望你?|我想|需要你?)\s*/, '')
      .replace(/[。！!？?]+$/, '')
      .trim() || raw;

    const isBug = /报错|错误|修复|不生效|失效|异常|卡死|崩溃|白屏|闪退|为什么|失败|bug|fix|error|issue|fail|broken/i.test(raw);
    const isUi = /界面|按钮|样式|视觉|好看|美观|布局|动画|交互|页面|组件|弹窗|卡片|导航|配色|css|ui|ux|design|button|layout|style/i.test(raw);
    const isRefactor = /重构|优化性能|提速|精简|清理|解耦|瘦身|内存|卡顿|refactor|optimize|performance/i.test(raw);
    const isAnalysis = /分析|调研|对比|规划|架构|方案|评估|总结|报告|拆解|解释/i.test(raw);
    const isWriting = /写一篇|文案|公众号|小红书|脚本|分镜|故事|润色|改写|文章|推文/i.test(raw);

    const styleIdx = (step - 1) % 5;

    if (styleIdx === 0) {
      if (isBug) {
        return `请深入排查并彻底修复以下问题：${core}。\n\n执行标准：\n1. 根因定位：结合相关代码链路定位真实触发原因，避免仅做表层症状掩盖；\n2. 稳健修复：采用最小侵入式修改处理主路径及边界异常，确保不破坏既有功能；\n3. 闭环验证：修复后运行针对性检查或复现验证，确认问题完全消除。`;
      }
      if (isUi) {
        return `请按高水准视觉与交互规范设计并实现：${core}。\n\n实现细则：\n1. 视觉融合：对齐项目现有的色彩体系、圆角间距与字体层级，保证界面克制精致、无突兀感；\n2. 状态完备：覆盖默认态、悬停/激活态、空状态、加载态等完整交互反馈，杜绝布局抖动；\n3. 验证交付：完成后核验 DOM 结构、样式隔离与交互闭环流畅可用。`;
      }
      if (isRefactor) {
        return `请在保持外部行为与接口 100% 兼容的前提下重构优化：${core}。\n\n优化准则：\n1. 消除冗余逻辑与性能瓶颈，提升代码可读性、模块内聚度与运行效率；\n2. 严守零功能回退（Zero-Regression）红线，妥善保留边界防护；\n3. 完成后执行语法与回归验证并简述关键优化收益。`;
      }
      if (isAnalysis) {
        return `请围绕「${core}」输出一份结构严谨、结论明确的专业分析方案：\n1. 核心结论先行，直击问题本质与关键权衡维度；\n2. 结合具体依据或技术事实分点论证，指出潜在风险与边界条件；\n3. 给出可直接落地的分步行动建议。`;
      }
      if (isWriting) {
        return `请围绕以下主题创作高质量内容：${core}。\n\n创作要求：\n1. 受众明确、开篇抓人，行文逻辑递进自然，去除空洞套话与生硬 AI 腔；\n2. 结构层次分明，细节论据扎实有张力；\n3. 直接输出可直接使用的成稿正文。`;
      }
      return `请清晰、稳健地实现以下目标：${core}。\n\n交付要求：\n1. 准确拆解核心诉求与上下文约束，遵循项目既有架构规范与最佳实践；\n2. 兼顾关键边缘情况与错误处理，保持实现简洁高可维护；\n3. 完成后执行必要的验证检查，确保功能准确可用。`;
    }

    if (styleIdx === 1) {
      // 范式 2：高密度极简专家指令（单段直击要害）
      if (isUi) {
        return `实现「${core}」：严格复用现有设计变量与排版节奏，补齐空态/悬停/加载/完成全链路微交互反馈，确保零弹窗打扰、零布局偏移，并在完成后实测验证渲染与事件响应。`;
      }
      if (isBug) {
        return `定位并修复「${core}」：先追查底层根因而非打表层补丁，以最小改动修复核心链路与异常边界，完成后通过实测校验零回归。`;
      }
      return `围绕「${core}」直接交付生产级结果：遵循既有工程规范，聚焦核心诉求、剔除过度设计，完整覆盖边界异常并在收尾时验证可用性。`;
    }

    if (styleIdx === 2) {
      // 范式 3：分步闭环工作流蓝图
      return `目标任务：${core}\n\n请按以下三步闭环推进：\n- 第一步（上下文梳理）：快速确认涉及的模块边界、既有约定与潜在冲突点；\n- 第二步（精准实施）：高质量完成核心实现，妥善处理空输入、并发/重复触发及异常降级等细节；\n- 第三步（自检交付）：运行针对性校验，确认功能、视觉与边界表现全部达标。`;
    }

    if (styleIdx === 3) {
      // 范式 4：契约式清晰边界规范
      return `【核心诉求】${core}\n【质量约束】保持结构清晰内聚、交互自然无感，严格遵循现有代码与命名规范，不引入无关改动或冗余依赖。\n【验收标准】逻辑自洽、边缘状态稳健且经实际检查验证通过。`;
    }

    // 范式 5：资深专家精炼指令
    return `请针对「${core}」给出干净利落的专业实现：准确把握核心意图，优先采用最简洁稳固的技术路径，兼顾用户体验细节与异常容错，完成后验证闭环。`;
  }

  const enCore = raw.replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+|help\s+me\s+|i\s+want\s+you\s+to\s+)/i, '').trim() || raw;
  const enMode = (step - 1) % 4;
  if (enMode === 0) {
    return `Implement or resolve the following with production-grade precision:\n${enCore}\n\nRequirements:\n1. Follow existing architectural patterns, styling tokens, and conventions cleanly;\n2. Handle relevant edge cases, state transitions, and error states without bloat;\n3. Run targeted verification to confirm everything works seamlessly.`;
  }
  if (enMode === 1) {
    return `${enCore} — Execute concisely with high signal-to-noise ratio: respect existing conventions, cover edge cases, avoid over-engineering, and verify the final result.`;
  }
  if (enMode === 2) {
    return `Objective: ${enCore}\n\nWorkflow:\n- Inspect relevant context and constraints first;\n- Deliver a clean, minimal-intrusion implementation with complete state/error handling;\n- Verify correctness before concluding.`;
  }
  return `[Goal] ${enCore}\n[Constraints] Maintain strict compatibility, clean structure, and seamless UX with zero regressions.\n[Acceptance] Verified end-to-end and ready for use.`;
}

export class PromptSuggesterService {
  constructor(options = {}) {
    const configDir = options.configDir || path.join(os.homedir(), '.gemini', 'config');
    this.configFile = options.configFile || path.join(configDir, 'obsidian-prism-suggester.json');
    this._translatorService = options.translatorService || null;
    this._getTranslatorService =
      typeof options.getTranslatorService === 'function' ? options.getTranslatorService : null;
    this._configCache = null;
    this._memCache = new Map();
    this._inflight = new Map();
  }

  loadConfig() {
    if (this._configCache) {
      return {
        ...this._configCache,
        modelsByProfile: { ...(this._configCache.modelsByProfile || {}) },
      };
    }
    try {
      const st = assertNoSymlinkSync(this.configFile, 'suggester config');
      if (st && st.isFile()) {
        const raw = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
        this._configCache = sanitizeSuggesterConfig(raw);
        return {
          ...this._configCache,
          modelsByProfile: { ...this._configCache.modelsByProfile },
        };
      }
    } catch {}
    this._configCache = sanitizeSuggesterConfig(DEFAULT_SUGGESTER_CONFIG);
    return {
      ...this._configCache,
      modelsByProfile: { ...this._configCache.modelsByProfile },
    };
  }

  getConfigSync() {
    return this.loadConfig();
  }

  saveConfig(patch = {}) {
    const cur = this.loadConfig();
    const nextModelsByProfile =
      patch && patch.modelsByProfile && typeof patch.modelsByProfile === 'object'
        ? patch.modelsByProfile
        : cur.modelsByProfile;
    const merged = sanitizeSuggesterConfig({
      ...cur,
      ...(patch && typeof patch === 'object' ? patch : {}),
      modelsByProfile: nextModelsByProfile,
    });
    atomicWriteJsonSync(this.configFile, merged);
    this._configCache = merged;
    return {
      ...merged,
      modelsByProfile: { ...merged.modelsByProfile },
    };
  }

  async _resolveTranslator() {
    if (this._translatorService) return this._translatorService;
    if (this._getTranslatorService) {
      try {
        return await this._getTranslatorService();
      } catch {
        return null;
      }
    }
    return null;
  }

  _resolveSuggesterModelForProfile(profileObj, cfg) {
    if (!profileObj) return '';
    const ownModel = cfg?.modelsByProfile?.[profileObj.id];
    if (typeof ownModel === 'string' && ownModel.trim()) {
      return ownModel.trim();
    }
    return String(profileObj.model || '').trim();
  }

  async _inspectAiBackend() {
    const cfg = this.loadConfig();
    const tr = await this._resolveTranslator();
    if (!tr || typeof tr._resolveEffectiveCredentials !== 'function') {
      return {
        ready: false,
        tr: null,
        selectedProfileId: '',
        profileName: '',
        model: '',
        profiles: [],
        baseUrl: '',
        apiKey: '',
        allApiKeys: [],
      };
    }
    try {
      const sanitized =
        typeof tr.getSanitizedConfig === 'function' ? tr.getSanitizedConfig() : null;
      const store = typeof tr.loadStore === 'function' ? tr.loadStore() : {};
      const rawProfiles = Array.isArray(store?.profiles) ? store.profiles.filter(Boolean) : [];
      const baseSanitizedProfiles = Array.isArray(sanitized?.profiles)
        ? sanitized.profiles
        : rawProfiles.map((p) => ({
            id: String(p.id || ''),
            name: String(p.name || p.id || ''),
            baseUrl: String(p.baseUrl || ''),
            model: String(p.model || ''),
            hasApiKey: Boolean(p.apiKey),
            keylessAllowed: isKeylessAllowedEndpoint(p.baseUrl),
            maskedKey: '',
          }));

      // 覆盖叠加提示词建议自身按渠道独立的模型选择（凭据共享，模型 ID 相互独立）
      const suggesterProfiles = baseSanitizedProfiles.map((p) => ({
        ...p,
        model: this._resolveSuggesterModelForProfile(p, cfg),
      }));

      const checkCreds = (profileObj = null) => {
        if (!profileObj) {
          return { ok: false, creds: { baseUrl: '', apiKey: '' }, model: '', profile: null };
        }
        const effectiveModel = this._resolveSuggesterModelForProfile(profileObj, cfg);
        const c = tr._resolveEffectiveCredentials({
          profileId: profileObj.id,
          model: effectiveModel,
        });
        const ok = Boolean(
          !c.baseUrlError &&
            c.baseUrl &&
            effectiveModel &&
            (c.apiKey || isKeylessAllowedEndpoint(c.baseUrl))
        );
        return { ok, creds: c, model: effectiveModel, profile: profileObj };
      };

      let targetProfile = cfg.activeProfileId
        ? rawProfiles.find((p) => p.id === cfg.activeProfileId) || null
        : null;

      if (!targetProfile && rawProfiles.length > 0) {
        const thoughtActive = rawProfiles.find((p) => p.id === store?.activeProfileId) || null;
        if (thoughtActive && checkCreds(thoughtActive).ok) {
          targetProfile = thoughtActive;
        } else {
          targetProfile =
            rawProfiles.find((p) => checkCreds(p).ok) || thoughtActive || rawProfiles[0];
        }
      }

      const chosen = checkCreds(targetProfile);
      const selectedProfileId = String(
        targetProfile?.id || cfg.activeProfileId || store?.activeProfileId || ''
      ).trim();

      // 汇总全部已保存渠道的非空 API Key，用于统一脱敏对话与错误文本
      const allApiKeys = Array.from(
        new Set(
          rawProfiles
            .map((p) => (typeof p?.apiKey === 'string' ? p.apiKey.trim() : ''))
            .concat(chosen.creds?.apiKey ? [String(chosen.creds.apiKey).trim()] : [])
            .filter(Boolean)
        )
      );

      return {
        ready: chosen.ok,
        tr,
        selectedProfileId,
        profileName: String(chosen.profile?.name || '').trim(),
        model: chosen.model,
        profiles: suggesterProfiles,
        baseUrl: String(chosen.creds?.baseUrl || '').trim(),
        apiKey: String(chosen.creds?.apiKey || '').trim(),
        allApiKeys,
      };
    } catch {
      return {
        ready: false,
        tr: null,
        selectedProfileId: '',
        profileName: '',
        model: '',
        profiles: [],
        baseUrl: '',
        apiKey: '',
        allApiKeys: [],
      };
    }
  }

  async _resolveOptimizerCandidates() {
    const ai = await this._inspectAiBackend();
    const tr = ai.tr || (await this._resolveTranslator());
    const envCands = resolveEnvModelCandidates(process.env);
    const allKeys = Array.from(
      new Set([
        ...(ai.allApiKeys || []),
        ...envCands.map((c) => c.apiKey),
      ].filter(Boolean))
    );
    const candidates = [];
    if (ai.ready && tr && typeof tr._request === 'function') {
      candidates.push({
        provider: ai.selectedProfileId || 'panel-profile',
        isEnv: false,
        profileName: ai.profileName,
        baseUrl: ai.baseUrl,
        apiKey: ai.apiKey,
        model: ai.model,
      });
    }
    if (tr && typeof tr._request === 'function') {
      for (const ec of envCands) {
        candidates.push({ ...ec, isEnv: true });
      }
    }
    return { ai, tr, candidates, allApiKeys: allKeys };
  }

  async _resolveOptimizerBackend() {
    const { ai, tr, candidates, allApiKeys } = await this._resolveOptimizerCandidates();
    if (candidates.length > 0 && tr) {
      const top = candidates[0];
      return {
        ready: true,
        tr,
        selectedProfileId: top.provider,
        profileName: top.profileName,
        model: top.model,
        profiles: ai.profiles || [],
        baseUrl: top.baseUrl,
        apiKey: top.apiKey,
        allApiKeys,
      };
    }
    return ai;
  }

  async getPublicState() {
    const cfg = this.loadConfig();
    const ai = await this._inspectAiBackend();
    const optAi = ai.ready ? ai : await this._resolveOptimizerBackend();
    return {
      ok: true,
      config: {
        ...cfg,
        activeProfileId: ai.selectedProfileId || cfg.activeProfileId || '',
      },
      profiles: ai.profiles,
      backend: {
        aiReady: ai.ready,
        optimizerReady: Boolean(optAi?.ready),
        optimizerEngine: optAi?.ready ? 'ai' : 'local-fallback',
        optimizerModel: optAi?.ready ? optAi.model : '',
        engine: ai.ready ? 'ai' : 'unconfigured',
        profileId: ai.selectedProfileId,
        profileName: ai.profileName || optAi?.profileName || '',
        model: ai.model || optAi?.model || '',
      },
      cacheCount: this._memCache.size,
    };
  }

  async saveWorkbenchConfig(payload = {}) {
    const curCfg = this.loadConfig();
    const nextModelsByProfile = { ...(curCfg.modelsByProfile || {}) };
    const tr = await this._resolveTranslator();

    if (Array.isArray(payload?.profiles) && tr && typeof tr.saveConfig === 'function') {
      const prevStore = typeof tr.loadStore === 'function' ? tr.loadStore() : {};
      const prevMap = new Map(
        (Array.isArray(prevStore?.profiles) ? prevStore.profiles : []).map((p) => [p.id, p])
      );

      const validIds = new Set();
      const providerSyncedProfiles = payload.profiles.map((p) => {
        const pid = String(p?.id || '').trim();
        if (pid) validIds.add(pid);
        const suggesterModel = typeof p?.model === 'string' ? p.model.trim() : '';
        if (pid && suggesterModel) {
          nextModelsByProfile[pid] = suggesterModel;
        }

        const existingThoughtProf = prevMap.get(pid);
        const rawKey = typeof p?.apiKey === 'string' ? p.apiKey.trim() : '';
        let inheritedKey = '';
        if (!rawKey && p?.copyKeyFromId && !existingThoughtProf) {
          const srcProf = prevMap.get(p.copyKeyFromId);
          if (srcProf && srcProf.apiKey && sameUrlOrigin(p?.baseUrl, srcProf.baseUrl)) {
            inheritedKey = srcProf.apiKey;
          }
        }

        // 仅同步渠道基础凭据字段（id、name、baseUrl、apiKey）至共享配置，保留思考转译已选 model
        const preservedThoughtModel = existingThoughtProf
          ? existingThoughtProf.model
          : suggesterModel || 'gpt-4o-mini';

        return {
          id: pid,
          name: p?.name,
          baseUrl: p?.baseUrl,
          model: preservedThoughtModel,
          apiKey: rawKey || inheritedKey,
          keepExistingKey: Boolean(p?.keepExistingKey !== false && !inheritedKey),
        };
      });

      // 清理已被删除的渠道对应的独立模型记录
      for (const oldId of Object.keys(nextModelsByProfile)) {
        if (!validIds.has(oldId)) delete nextModelsByProfile[oldId];
      }

      const keptThoughtProfileId = providerSyncedProfiles.some((p) => p.id === prevStore?.activeProfileId)
        ? prevStore.activeProfileId
        : providerSyncedProfiles[0]?.id || 'default';

      const saveRes = tr.saveConfig({
        activeProfileId: keptThoughtProfileId,
        profiles: providerSyncedProfiles,
      });
      if (saveRes && saveRes.ok === false) {
        return { ok: false, error: saveRes.error || 'Failed to save profiles' };
      }
    }

    const patch = { modelsByProfile: nextModelsByProfile };
    if (payload?.enabled !== undefined) patch.enabled = Boolean(payload.enabled);
    if (payload?.optimizerEnabled !== undefined) {
      patch.optimizerEnabled = Boolean(payload.optimizerEnabled);
    }
    if (payload?.ttlMinutes !== undefined) patch.ttlMinutes = payload.ttlMinutes;
    if (typeof payload?.activeProfileId === 'string') {
      patch.activeProfileId = payload.activeProfileId;
    }
    this.saveConfig(patch);
    return this.getPublicState();
  }

  async fetchModels(payload = {}) {
    const ai = await this._inspectAiBackend();
    if (!ai.tr || typeof ai.tr.fetchModels !== 'function') {
      return { ok: false, error: 'Translator service unavailable' };
    }
    const lookupProfileId = String(
      payload?.copyKeyFromId || payload?.profileId || ai.selectedProfileId || ''
    ).trim();
    const res = await ai.tr.fetchModels({
      profileId: lookupProfileId,
      baseUrl: payload?.baseUrl,
      apiKey: payload?.apiKey,
    });
    if (!res || !res.ok || !Array.isArray(res.models)) return res;
    const curated = curateChatModelList(res.models);
    return {
      ...res,
      models: curated,
      count: curated.length,
      rawCount: res.models.length,
    };
  }

  async testConnection(payload = {}) {
    if (Array.isArray(payload?.profiles)) {
      const saved = await this.saveWorkbenchConfig(payload);
      if (saved && saved.ok === false) return saved;
    }
    const ai = await this._inspectAiBackend();
    if (!ai.tr || typeof ai.tr.testConnection !== 'function') {
      return { ok: false, error: 'Translator service unavailable' };
    }
    const lookupProfileId = String(
      payload?.activeProfileId || payload?.profileId || ai.selectedProfileId || ''
    ).trim();
    return ai.tr.testConnection({
      profileId: lookupProfileId,
      baseUrl: payload?.baseUrl,
      model: payload?.model || ai.model,
      apiKey: payload?.apiKey,
    });
  }

  cancelRequest(requestId = '') {
    const id = String(requestId || '').trim();
    if (!id) {
      let count = 0;
      for (const ctl of this._inflight.values()) {
        try {
          ctl.abort();
          count += 1;
        } catch {}
      }
      this._inflight.clear();
      return { ok: true, cancelled: count > 0, count };
    }
    const ctl = this._inflight.get(id);
    if (ctl) {
      this._inflight.delete(id);
      try {
        ctl.abort();
      } catch {}
      return { ok: true, cancelled: true };
    }
    return { ok: true, cancelled: false };
  }

  clearCache() {
    const cleared = this._memCache.size;
    this._memCache.clear();
    return { ok: true, cleared, count: 0 };
  }

  _getCache(key) {
    if (!this._memCache.has(key)) return null;
    const val = this._memCache.get(key);
    this._memCache.delete(key);
    this._memCache.set(key, val);
    return val;
  }

  _setCache(key, val) {
    if (this._memCache.has(key)) this._memCache.delete(key);
    this._memCache.set(key, val);
    while (this._memCache.size > MAX_CACHE_ENTRIES) {
      const oldest = this._memCache.keys().next().value;
      this._memCache.delete(oldest);
    }
  }

  async suggest(input = {}) {
    const cfg = this.loadConfig();
    if (!cfg.enabled) {
      return { ok: false, reason: 'disabled', error: 'Prompt suggester is disabled' };
    }
    const ai = await this._inspectAiBackend();
    if (!ai.ready || !ai.tr || typeof ai.tr._request !== 'function') {
      return { ok: false, reason: 'ai-not-configured' };
    }

    const secretKeys = ai.allApiKeys && ai.allApiKeys.length > 0 ? ai.allApiKeys : ai.apiKey;
    const turns = sanitizeConversationTurns(input?.turns, secretKeys);
    if (turns.length === 0) {
      return { ok: false, reason: 'empty-conversation', error: 'No conversation history yet' };
    }

    const detectedLang = detectConversationLang(turns, input?.lang || 'en');
    const forceRefresh = Boolean(input?.forceRefresh);
    const cacheSeed = JSON.stringify({
      v: 8,
      turns,
      lang: detectedLang,
      engine: `${ai.baseUrl}|${ai.model}`,
    });
    const cacheKey = crypto.createHash('sha256').update(cacheSeed).digest('hex').slice(0, 24);

    if (!forceRefresh) {
      const hit = this._getCache(cacheKey);
      if (hit && hit.suggestion) {
        return {
          ok: true,
          suggestion: hit.suggestion,
          engine: 'ai',
          model: hit.model || ai.model,
          lang: detectedLang,
          cached: true,
        };
      }
    }

    const reqId = String(input?.requestId || `sug_${Date.now()}`).trim();
    const prevCtl = this._inflight.get(reqId);
    if (prevCtl) {
      try {
        prevCtl.abort();
      } catch {}
    }
    const abortCtl = new AbortController();
    this._inflight.set(reqId, abortCtl);
    const timeoutTimer = setTimeout(() => {
      try {
        abortCtl.abort(new Error('Suggest request timed out'));
      } catch {}
    }, 15000);
    if (timeoutTimer.unref) timeoutTimer.unref();

    try {
      const chatMessages = turns.map((t) => ({
        role: t.role === 'user' ? 'user' : 'assistant',
        content: t.text,
      }));
      const samplingInstruction = buildSamplingInstruction(detectedLang);
      if (chatMessages[chatMessages.length - 1]?.role === 'user') {
        chatMessages.push({ role: 'assistant', content: '(Acknowledged.)' });
      }
      chatMessages.push({
        role: 'user',
        content: `[SAMPLING_INSTRUCTION — DO NOT ANSWER AS ASSISTANT]\n${samplingInstruction}`,
      });

      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (ai.apiKey) {
        headers.Authorization = `Bearer ${ai.apiKey}`;
      }

      const targetModel = ai.model;
      const lowEffort = buildLowEffortParams(targetModel, ai.baseUrl);
      const sendOnce = (includeLowEffort) => {
        const payload = {
          model: targetModel,
          stream: false,
          temperature: forceRefresh ? 0.4 : 0.2,
          max_tokens: 400,
          messages: chatMessages,
        };
        if (includeLowEffort && lowEffort) {
          Object.assign(payload, lowEffort);
        }
        return ai.tr._request(`${ai.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          redirect: 'error',
          body: JSON.stringify(payload),
          signal: abortCtl.signal,
        });
      };

      let res = await sendOnce(Boolean(lowEffort));
      if (!res.ok && lowEffort && (res.status === 400 || res.status === 422)) {
        try {
          await res.body?.cancel?.();
        } catch {}
        res = await sendOnce(false);
      }

      if (!res.ok) {
        const errSnippet =
          typeof ai.tr._readResponseTextBounded === 'function'
            ? await ai.tr._readResponseTextBounded(res, 16384).catch(() => '')
            : '';
        return {
          ok: false,
          reason: 'upstream-error',
          error: `HTTP ${res.status}: ${redactWithKeys(errSnippet.slice(0, 160), secretKeys)}`,
        };
      }

      const rawBody =
        typeof ai.tr._readResponseTextBounded === 'function'
          ? await ai.tr._readResponseTextBounded(res, 256 * 1024)
          : await res.text();
      const data = JSON.parse(rawBody);
      const rawContent = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || '';
      if (/^\s*(?:NOTHING|NONE|NULL)\s*\.?\s*$/i.test(String(rawContent || ''))) {
        return { ok: false, reason: 'no-clear-step' };
      }
      const suggestion = parseSingleSuggestion(rawContent);
      if (!suggestion) {
        return { ok: false, reason: 'empty-suggestion', error: 'Model returned empty suggestion' };
      }

      this._setCache(cacheKey, {
        suggestion,
        engine: 'ai',
        model: targetModel,
      });

      return {
        ok: true,
        suggestion,
        engine: 'ai',
        model: targetModel,
        profileName: ai.profileName,
        lang: detectedLang,
        cached: false,
      };
    } catch (err) {
      if (abortCtl.signal.aborted && !String(err?.message || '').includes('timed out')) {
        return { ok: false, cancelled: true, reason: 'cancelled' };
      }
      return {
        ok: false,
        reason: 'upstream-error',
        error: redactWithKeys(err?.message || 'Suggestion request failed', secretKeys).slice(0, 180),
      };
    } finally {
      clearTimeout(timeoutTimer);
      if (this._inflight.get(reqId) === abortCtl) {
        this._inflight.delete(reqId);
      }
    }
  }

  async optimizePrompt(input = {}) {
    const cfg = this.loadConfig();
    if (cfg.optimizerEnabled === false) {
      return { ok: false, reason: 'disabled', error: 'Prompt optimizer is disabled' };
    }

    const rawSeed = typeof input?.seedText === 'string' ? input.seedText : typeof input?.text === 'string' ? input.text : '';
    const trimmedSeed = rawSeed.replace(/\r\n/g, '\n').trim().slice(0, 6000);
    if (!trimmedSeed) {
      return { ok: false, reason: 'empty-input', error: 'Prompt input is empty' };
    }

    const iteration = Math.max(1, Math.min(32, Math.round(Number(input?.iteration) || 1)));
    const { tr, candidates, allApiKeys } = await this._resolveOptimizerCandidates();
    const secretKeys = allApiKeys && allApiKeys.length > 0 ? allApiKeys : '';
    const safeSeed = redactWithKeys(trimmedSeed, secretKeys);

    const detectedLang = detectConversationLang(
      [{ role: 'user', text: safeSeed }],
      input?.lang || 'zh-CN'
    );

    // 若未配置任何可用在线模型，无缝回退本地多维度结构化重塑引擎
    if (!tr || typeof tr._request !== 'function' || candidates.length === 0) {
      const localOut = buildLocalFallbackOptimization(safeSeed, iteration, detectedLang);
      return {
        ok: Boolean(localOut),
        optimized: localOut || safeSeed,
        engine: 'local-fallback',
        iteration,
        lang: detectedLang,
      };
    }

    const prevVariants = Array.isArray(input?.previousVariants)
      ? input.previousVariants
          .map((v) => redactWithKeys(String(v || '').trim(), secretKeys).slice(0, 1200))
          .filter(Boolean)
          .slice(-3)
      : [];

    const recentTurns = sanitizeConversationTurns(input?.turns, secretKeys).slice(-2);
    const contextSnippet =
      recentTurns.length > 0
        ? [
            '[OPTIONAL RECENT CONVERSATION CONTEXT — FOR RESOLVING PRONOUNS ONLY, DO NOT REPEAT]',
            ...recentTurns.map((t) => `${t.role.toUpperCase()}: ${t.text.slice(-500)}`),
            '',
          ].join('\n')
        : '';

    const systemPrompt = buildOptimizeSystemInstruction(detectedLang, iteration, prevVariants);
    const userPayload = `${contextSnippet}[USER DRAFT PROMPT TO ${iteration > 1 ? `RESHAPE (PASS #${iteration})` : 'OPTIMIZE'}]\n${safeSeed}`;

    const reqId = String(input?.requestId || `opt_${Date.now()}`).trim();
    const prevCtl = this._inflight.get(reqId);
    if (prevCtl) {
      try {
        prevCtl.abort();
      } catch {}
    }
    const abortCtl = new AbortController();
    this._inflight.set(reqId, abortCtl);
    const timeoutTimer = setTimeout(() => {
      try {
        abortCtl.abort(new Error('Optimize request timed out'));
      } catch {}
    }, 22000);
    if (timeoutTimer.unref) timeoutTimer.unref();

    try {
      const temp = iteration === 1 ? 0.35 : Math.min(0.75, 0.48 + ((iteration - 1) % 4) * 0.08);
      let lastWarn = '';

      for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
        if (abortCtl.signal.aborted) break;
        const cand = candidates[cIdx];
        const headers = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        };
        if (cand.apiKey) {
          headers.Authorization = `Bearer ${cand.apiKey}`;
        }
        const targetModel = cand.model;
        const lowEffort = buildLowEffortParams(targetModel, cand.baseUrl);

        const sendOnce = (includeLowEffort) => {
          const payload = {
            model: targetModel,
            stream: false,
            temperature: temp,
            max_tokens: 1400,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPayload },
            ],
          };
          if (includeLowEffort && lowEffort) {
            Object.assign(payload, lowEffort);
          }
          return tr._request(`${cand.baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            redirect: 'error',
            body: JSON.stringify(payload),
            signal: abortCtl.signal,
          });
        };

        try {
          let res = await sendOnce(Boolean(lowEffort));
          if (!res.ok && lowEffort && (res.status === 400 || res.status === 422)) {
            try {
              await res.body?.cancel?.();
            } catch {}
            res = await sendOnce(false);
          }

          if (!res.ok) {
            lastWarn = `${cand.provider}: HTTP ${res.status}`;
            if (cand.isEnv && (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 404)) {
              _envCooldownUntil.set(cand.provider, Date.now() + 15 * 60 * 1000);
            }
            try {
              await res.body?.cancel?.();
            } catch {}
            continue;
          }

          const rawBody =
            typeof tr._readResponseTextBounded === 'function'
              ? await tr._readResponseTextBounded(res, 512 * 1024)
              : await res.text();
          const data = JSON.parse(rawBody);
          const rawContent = data?.choices?.[0]?.message?.content || data?.choices?.[0]?.text || '';
          const optimized = parseOptimizedPrompt(rawContent, safeSeed);
          if (optimized) {
            return {
              ok: true,
              optimized,
              engine: 'ai',
              model: targetModel,
              profileName: cand.profileName,
              iteration,
              lang: detectedLang,
            };
          }
        } catch (candErr) {
          if (abortCtl.signal.aborted) throw candErr;
          lastWarn = `${cand.provider}: ${redactWithKeys(candErr?.message || 'err', secretKeys).slice(0, 80)}`;
        }
      }

      const fallback = buildLocalFallbackOptimization(safeSeed, iteration, detectedLang);
      return {
        ok: Boolean(fallback),
        optimized: fallback || safeSeed,
        engine: 'local-fallback',
        iteration,
        lang: detectedLang,
        upstreamWarning: lastWarn || undefined,
      };
    } catch (err) {
      if (abortCtl.signal.aborted && !String(err?.message || '').includes('timed out')) {
        return { ok: false, cancelled: true, reason: 'cancelled' };
      }
      const fallback = buildLocalFallbackOptimization(safeSeed, iteration, detectedLang);
      return {
        ok: Boolean(fallback),
        optimized: fallback || safeSeed,
        engine: 'local-fallback',
        iteration,
        lang: detectedLang,
        upstreamWarning: redactWithKeys(err?.message || 'request-failed', secretKeys).slice(0, 120),
      };
    } finally {
      clearTimeout(timeoutTimer);
      if (this._inflight.get(reqId) === abortCtl) {
        this._inflight.delete(reqId);
      }
    }
  }

  async handleAction(action, payload = {}) {
    if (!ALLOWED_SUGGESTER_ACTIONS.has(action)) {
      return { ok: false, error: `Unsupported suggester action: ${action}` };
    }
    switch (action) {
      case 'get-config':
        return this.getPublicState();
      case 'save-config':
        return this.saveWorkbenchConfig(payload);
      case 'fetch-models':
        return this.fetchModels(payload);
      case 'test-connection':
        return this.testConnection(payload);
      case 'suggest':
        return this.suggest(payload);
      case 'optimize':
        return this.optimizePrompt(payload);
      case 'cancel':
        return this.cancelRequest(payload?.requestId);
      case 'clear-cache':
        return this.clearCache();
      default:
        return { ok: false, error: 'Unhandled action' };
    }
  }

  dispose() {
    this.cancelRequest();
    this._memCache.clear();
  }
}

export function createPromptSuggesterService(options = {}) {
  return new PromptSuggesterService(options);
}

export default createPromptSuggesterService;
