// Obsidian Prism — Ch11 Ghost Suggester Client (按 cascadeId 隔离，关闭态 0 MO/0 监听/0 样式)

(function (root) {
  'use strict';
  const G = root || (typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null);
  if (!G) return;

  const SUGGESTER_STYLE_ID = 'ag-prism-suggester-css';
  const OPTIMIZER_STYLE_ID = 'ag-prism-optimizer-css';
  const MODEL_DD_STYLE_ID = 'ag-prism-model-dd-css';
  const SUGGESTER_HTML_ATTR = 'data-ag-prism-suggester';
  const OPTIMIZER_HTML_ATTR = 'data-ag-prism-optimizer';
  const GHOST_ACTIVE_ATTR = 'data-ag-prism-ghost-active';
  const OPTIMIZING_ATTR = 'data-ag-prism-optimizing';
  const LEGACY_TRIGGER_SEL = '[data-testid="prism-suggest-trigger"], .ag-prism-suggest-btn';
  const OVERLAY_TESTID = 'prism-ghost-overlay';
  const ACCEPT_BTN_TESTID = 'prism-ghost-accept-btn';
  const OPTIMIZE_BTN_TESTID = 'prism-prompt-optimize-btn';
  const BINDING_NAME = '__agPrismSuggestCall';
  const DEFAULT_RPC_TIMEOUT_MS = 18000;
  const OPTIMIZE_RPC_TIMEOUT_MS = 25000;
  const AUTO_SETTLE_MS = 750;
  const MAX_SESSION_ENTRIES = 24;

  // 严格排除 /btw 侧边问答面板与子智能体对话页签
  const EXCLUDED_PANE_SEL =
    '[data-side-panel-focus-scope="true"], [data-testid="side-question-panel"], [data-testid="subagent-tab-conversation"]';

  const RUNNING_SEL =
    '[data-testid="input-cancel-button"], [data-testid="stop-button"], [data-testid="cancel-button"], [data-testid="agent-loading"], [data-testid="thinking-collapsible-trigger"][data-op-thought-state="streaming"]';

  // 浮层与阻断式交互面板选择器（严格排除周期表、模型菜单、全能菜单、右键菜单、侧栏弹窗、对话框与设置面板）
  const BLOCKING_UI_SEL = [
    '[data-testid="interaction-takeover-card"]',
    '[data-testid="slash-command-menu"]',
    '[id^="typeahead-item-"][role="option"]',
    'html[data-ag-pp-open="1"]',
    '#ag-prism-periodic-picker-root',
    'html[data-ag-cs-model-menu]',
    '[data-testid="model-selector-panel"]',
    '.ag-omni-menu',
    '.ag-cs-ctx-menu',
    '.ag-prism-sidebar-modal',
    '[role="dialog"]',
    '#ag-cs-settings-sec',
  ].join(', ');

  const BLOCKING_CONTAINER_SEL = [
    '#ag-prism-periodic-picker-root',
    '[data-testid="model-selector-panel"]',
    '.ag-omni-menu',
    '.ag-cs-ctx-menu',
    '.ag-prism-sidebar-modal',
    '[role="dialog"]',
    '#ag-cs-settings-sec',
    '[data-testid="slash-command-menu"]',
    '[data-testid="interaction-takeover-card"]',
  ].join(', ');

  const NO_TR_ATTRS = [
    ['translate', 'no'],
    ['data-no-translate', 'true'],
    ['data-ag-localization-skip', 'true'],
    ['data-agy-no-translate', 'true'],
    ['data-antigravity-zh-skip', '1'],
    ['data-ag-no-i18n', ''],
  ];

  // 完整 9 语无障碍与悬停提示标签
  const ARIA_LABELS = {
    'zh-CN': { accept: '使用建议的提示词', optEmpty: '输入提示词后点击优化', optReady: '优化提示词 (Alt+P)', optReshape: '再次点击重塑提示词 (#{0} · Shift+点击或 Ctrl+Z 退回)', optLoading: '正在优化… (点击取消)' },
    'zh-TW': { accept: '使用建議的提示詞', optEmpty: '輸入提示詞後點擊最佳化', optReady: '最佳化提示詞 (Alt+P)', optReshape: '再次點擊重塑提示詞 (#{0} · Shift+點擊退回)', optLoading: '正在最佳化… (點擊取消)' },
    en: { accept: 'Use suggested prompt', optEmpty: 'Type a prompt to optimize', optReady: 'Optimize prompt (Alt+P)', optReshape: 'Click again to reshape (#{0} · Shift+Click to undo)', optLoading: 'Optimizing... (Click to cancel)' },
    ja: { accept: '提案されたプロンプトを使用', optEmpty: '入力して最適化', optReady: 'プロンプト最適化 (Alt+P)', optReshape: '再クリックで再構築 (#{0} · Shift+クリックで戻す)', optLoading: '最適化中… (クリックで中止)' },
    ko: { accept: '추천 프롬프트 사용', optEmpty: '프롬프트 입력 후 최적화', optReady: '프롬프트 최적화 (Alt+P)', optReshape: '다시 클릭해 재구성 (#{0} · Shift+클릭 실행 취소)', optLoading: '최적화 중… (클릭해 취소)' },
    es: { accept: 'Usar sugerencia de prompt', optEmpty: 'Escribe para optimizar', optReady: 'Optimizar prompt (Alt+P)', optReshape: 'Clic para reformular (#{0} · Shift+Clic deshacer)', optLoading: 'Optimizando... (Cancelar)' },
    fr: { accept: 'Utiliser la suggestion de prompt', optEmpty: 'Saisir pour optimiser', optReady: 'Optimiser le prompt (Alt+P)', optReshape: 'Recliquer pour reformuler (#{0} · Maj+Clic annuler)', optLoading: 'Optimisation... (Annuler)' },
    de: { accept: 'Vorgeschlagenen Prompt verwenden', optEmpty: 'Text eingeben zum Optimieren', optReady: 'Prompt optimieren (Alt+P)', optReshape: 'Erneut klicken zum Umformulieren (#{0} · Shift+Klick)', optLoading: 'Optimiere... (Abbrechen)' },
    tr: { accept: 'Önerilen istemi kullan', optEmpty: 'Optimize etmek için yazın', optReady: 'İstemi optimize et (Alt+P)', optReshape: 'Yeniden şekillendir (#{0} · Shift+Tık geri al)', optLoading: 'Optimize ediliyor... (İptal)' },
  };

  // 运行时提示词框内置优化按钮样式：28x28 正圆原生微标，0 遮挡、0 布局抖动
  const OPTIMIZER_CSS = [
    '@keyframes ag-prism-opt-spin{0%{transform:rotate(0deg) scale(.94)}50%{transform:rotate(180deg) scale(1.06)}100%{transform:rotate(360deg) scale(.94)}}',
    'html body button.ag-prism-opt-btn{position:relative!important;inset:auto!important;width:28px!important;height:28px!important;min-width:28px!important;max-width:28px!important;padding:0!important;margin:0!important;border-radius:999px!important;border:1px solid transparent!important;background:0 0!important;box-shadow:none!important;color:var(--muted-foreground,rgba(156,163,175,.88))!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;flex:0 0 28px!important;cursor:pointer!important;outline:none!important;pointer-events:auto!important;user-select:none!important;transition:opacity .15s ease,color .15s ease,background-color .15s ease,border-color .15s ease,transform .14s cubic-bezier(.22,1,.36,1)!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="empty"]{opacity:.32!important;cursor:default!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="ready"]{opacity:.84!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="ready"]:hover{opacity:1!important;background:var(--ag-cs-hover-wash,rgba(148,163,184,.12))!important;border-color:var(--ag-cs-border-1,rgba(148,163,184,.22))!important;color:var(--foreground)!important;transform:translateY(-.5px)!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="reshaped"]{opacity:.96!important;color:var(--primary,#60a5fa)!important;background:color-mix(in srgb,var(--primary,#60a5fa) 10%,transparent)!important;border-color:color-mix(in srgb,var(--primary,#60a5fa) 24%,transparent)!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="reshaped"]:hover{opacity:1!important;background:color-mix(in srgb,var(--primary,#60a5fa) 16%,transparent)!important;border-color:color-mix(in srgb,var(--primary,#60a5fa) 38%,transparent)!important;transform:translateY(-.5px)!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="loading"]{opacity:1!important;color:var(--primary,#60a5fa)!important;background:color-mix(in srgb,var(--primary,#60a5fa) 12%,transparent)!important}',
    'html body button.ag-prism-opt-btn:not([data-opt-state="empty"]):active{transform:scale(.92)!important}',
    'html body button.ag-prism-opt-btn:focus-visible{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--primary,#60a5fa) 62%,transparent)!important}',
    'html body button.ag-prism-opt-btn svg.ag-prism-opt-svg{display:block!important;width:15px!important;height:15px!important;flex-shrink:0!important;pointer-events:none!important;color:currentColor!important}',
    'html body button.ag-prism-opt-btn svg.ag-prism-opt-svg-reshape,html body button.ag-prism-opt-btn[data-opt-state="reshaped"] svg.ag-prism-opt-svg-main{display:none!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="reshaped"] svg.ag-prism-opt-svg-reshape{display:block!important}',
    'html body button.ag-prism-opt-btn[data-opt-state="loading"] svg.ag-prism-opt-svg-main{animation:ag-prism-opt-spin 1.15s ease-in-out infinite!important}',
    '[data-ag-prism-optimizing="1"]{opacity:.68!important;transition:opacity .16s ease!important}',
  ].join('');

  // 运行时高频幽灵建议样式：严格纯 ASCII、0 :has()、行高对齐主输入框 22px，仅在 enabled === true 时注入
  const SUGGESTER_CSS = [
    '[data-ag-prism-ghost-active="1"]{position:relative !important;min-height:var(--ag-prism-ghost-min-h,40px);}',
    '[data-ag-prism-ghost-active="1"]>p,[data-ag-prism-ghost-active="1"]>[data-ag-cs-placeholder]{opacity:0 !important;visibility:hidden !important;}',
    '.ag-prism-ghost-overlay{position:absolute;left:8px;right:8px;top:6px;z-index:2;pointer-events:none;user-select:none;font-size:14px;line-height:22px;white-space:pre-wrap;word-break:break-word;max-height:92px;overflow:hidden;}',
    '.ag-prism-ghost-text{color:var(--foreground);opacity:0.52;}',
    '.ag-prism-ghost-tab-btn{pointer-events:auto;display:inline-flex;align-items:center;margin-left:8px;padding:0;border:none;background:transparent;cursor:pointer;vertical-align:1px;outline:none;}',
    '.ag-prism-ghost-kbd{display:inline-flex;align-items:center;gap:3px;padding:1px 6px;border-radius:5px;border:1px solid var(--ag-cs-border-1,rgba(128,128,128,0.28));background:var(--ag-cs-pill-bg,rgba(128,128,128,0.06));font-family:inherit;font-size:11.5px;font-weight:500;line-height:1.45;color:var(--muted-foreground,rgba(128,128,128,0.88));transition:color 120ms ease,border-color 120ms ease,background-color 120ms ease;}',
    '.ag-prism-ghost-tab-btn:hover .ag-prism-ghost-kbd{color:var(--foreground);border-color:var(--ag-cs-border-2,rgba(128,128,128,0.45));background:var(--secondary,rgba(128,128,128,0.12));}',
  ].join('\n');

  function markNoTrOwned(el) {
    if (el && typeof el.setAttribute === 'function') {
      for (let i = 0; i < NO_TR_ATTRS.length; i++) {
        el.setAttribute(NO_TR_ATTRS[i][0], NO_TR_ATTRS[i][1]);
      }
      el.setAttribute('data-ag-owned', '1');
      el.setAttribute('data-ag-prism-suggester-owned', '1');
    }
    return el;
  }

  // 对齐全仓 8 语规范（yue -> zh-CN，zh-HK/MO -> zh-TW，未知返回空字符串交由调用方兜底 en）
  function normalizeLang(raw) {
    const s = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!s || s === 'auto') return '';
    if (s === 'yue' || s.startsWith('yue-') || s === 'zh-yue' || s.includes('cantonese')) return 'zh-CN';
    if (/^zh-(tw|hk|mo|hant)/.test(s) || s === 'tw' || s === 'hant') return 'zh-TW';
    if (/^zh(?:\b|-)/.test(s)) return 'zh-CN';
    if (/^(ja|jp)(?:\b|-)/.test(s) || s === 'japanese') return 'ja';
    if (/^(ko|kr)(?:\b|-)/.test(s) || s === 'korean') return 'ko';
    if (/^es(?:\b|-)/.test(s) || s === 'spanish') return 'es';
    if (/^fr(?:\b|-)/.test(s) || s === 'french') return 'fr';
    if (/^de(?:\b|-)/.test(s) || s === 'german') return 'de';
    if (/^tr(?:\b|-)/.test(s) || s === 'turkish' || s === 'türkçe' || s === 'turkce') return 'tr';
    if (/^en(?:\b|-)/.test(s) || s === 'english') return 'en';
    return '';
  }

  function resolveDocLang(doc) {
    try {
      const de = doc && doc.documentElement;
      if (de && typeof de.getAttribute === 'function') {
        const l1 = normalizeLang(de.getAttribute('data-ag-cs-lang'));
        if (l1) return l1;
        const l2 = normalizeLang(de.getAttribute('data-ag-prism-lang'));
        if (l2) return l2;
      }
      const navObj = G && 'navigator' in G ? G.navigator : typeof navigator !== 'undefined' ? navigator : null;
      const navLang = normalizeLang(navObj?.language || '');
      if (navLang) return navLang;
    } catch {}
    return 'en';
  }

  function createSuggesterBridge(win) {
    let seq = 0;
    const pending = new Map();
    let disposed = false;

    const resolve = (id, res) => {
      const numId = Number(id);
      const entry = pending.get(numId);
      if (!entry) return false;
      pending.delete(numId);
      clearTimeout(entry.timer);
      entry.resolve(res);
      return true;
    };

    const call = (action, payload = {}, timeoutMs = DEFAULT_RPC_TIMEOUT_MS) => {
      if (disposed) return Promise.resolve({ ok: false, reason: 'bridge-disposed' });
      const binding = win && typeof win[BINDING_NAME] === 'function' ? win[BINDING_NAME] : G[BINDING_NAME];
      if (typeof binding !== 'function') {
        return Promise.resolve({ ok: false, reason: 'bridge-offline' });
      }
      const id = ++seq;
      return new Promise((resFn) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          resFn({ ok: false, reason: 'rpc-timeout' });
        }, timeoutMs);
        pending.set(id, { resolve: resFn, timer });
        try {
          binding(JSON.stringify({ id, action, payload: payload || {} }));
        } catch (err) {
          clearTimeout(timer);
          pending.delete(id);
          resFn({ ok: false, reason: 'rpc-throw', error: String(err && err.message ? err.message : err) });
        }
      });
    };

    const dispose = () => {
      disposed = true;
      for (const [, entry] of pending.entries()) {
        clearTimeout(entry.timer);
        try {
          entry.resolve({ ok: false, reason: 'bridge-disposed' });
        } catch {}
      }
      pending.clear();
    };

    return { call, resolve, dispose, isDisposed: () => disposed };
  }

  function isVisibleNode(el) {
    if (!el || el.hidden === true || el.isConnected === false) return false;
    const st = el.style;
    if (st && (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0')) return false;
    if (typeof el.closest === 'function' && el.closest('[hidden], .hidden')) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) return false;
    return true;
  }

  function isExcludedPaneNode(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(EXCLUDED_PANE_SEL));
  }

  function isInBlockingContainer(el) {
    return Boolean(el && typeof el.closest === 'function' && el.closest(BLOCKING_CONTAINER_SEL));
  }

  // 解析当前可见的主对话容器及其唯一 cascadeId
  function getActiveMainCascade(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
      return { view: null, composerRoot: null, cascadeId: '', editor: null };
    }
    const views = doc.querySelectorAll('[data-testid="conversation-view"]');
    let activeView = null;
    for (let i = 0; i < views.length; i++) {
      const v = views[i];
      if (isExcludedPaneNode(v)) continue;
      if (isVisibleNode(v)) {
        activeView = v;
        break;
      }
    }

    const findEditorIn = (rootEl) => {
      if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return null;
      const candidates = rootEl.querySelectorAll(
        '.surface-composer [data-lexical-editor="true"], .surface-composer [contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], .surface-composer textarea'
      );
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (isExcludedPaneNode(c)) continue;
        if (isVisibleNode(c)) return c;
      }
      return null;
    };

    const editor = findEditorIn(activeView) || findEditorIn(doc.body || doc.documentElement);
    const composerRoot = editor?.closest?.('.surface-composer, [data-testid="agent-input-box"]') || null;

    const cascadeHost =
      (activeView &&
        (activeView.getAttribute?.('data-cascade-id')
          ? activeView
          : activeView.closest?.('[data-cascade-id]'))) ||
      (editor && editor.closest?.('[data-cascade-id]')) ||
      null;
    const cascadeId = String(cascadeHost?.getAttribute?.('data-cascade-id') || (activeView ? 'default-main' : '')).trim();

    return { view: activeView, composerRoot, cascadeId, editor };
  }

  function extractCleanNodeText(node) {
    if (!node) return '';
    const SKIP_SEL =
      '[data-testid="worked-for-collapsible"], [data-testid="tool-group-collapsible"], [data-testid="changed-files-card"], [data-testid="user-message-actions"], [data-testid="step-plan"], .ag-prism-thought-overlay, .ag-prism-thought-raw-toggle, button, script, style, svg, [aria-hidden="true"]';

    const walk = (n) => {
      if (!n) return '';
      if (n.nodeType === 3) return n.nodeValue || '';
      if (n.nodeType !== 1) return '';
      if (typeof n.matches === 'function') {
        try {
          if (n.matches(SKIP_SEL)) return '';
        } catch {}
      }
      const tag = String(n.tagName || '').toUpperCase();
      if (tag === 'BR') return '\n';
      let acc = '';
      for (let c = n.firstChild; c; c = c.nextSibling) {
        acc += walk(c);
      }
      if (/^(?:P|DIV|LI|PRE|H[1-6]|BLOCKQUOTE|SECTION|ARTICLE)$/.test(tag)) {
        return acc + '\n';
      }
      return acc;
    };

    return walk(node)
      .replace(/^(?:Agent said|You said)\s*\n+/i, '')
      .replace(/^Worked for [^\n]+\n+/i, '')
      .replace(/^(?:Agent working|Running[^\n]*)\s*\n*/gim, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function extractTurnsFromView(viewEl) {
    if (!viewEl || typeof viewEl.querySelectorAll !== 'function') return [];
    const rawNodes = Array.from(
      viewEl.querySelectorAll(
        '[data-testid="user-message-content"], [data-testid="user-message-bubble"], [data-testid="planner-response-text"], [data-testid="agent-response"]'
      )
    ).filter((el) => !isExcludedPaneNode(el));
    if (rawNodes.length === 0) return [];

    const rawSet = new Set(rawNodes), hasNestedRaw = new Set();
    for (let i = 0; i < rawNodes.length; i++) {
      for (let cur = rawNodes[i].parentElement || rawNodes[i].parentNode; cur && cur !== viewEl; cur = cur.parentElement || cur.parentNode) {
        if (rawSet.has(cur)) hasNestedRaw.add(cur);
      }
    }
    const filtered = rawNodes.filter((n) => !hasNestedRaw.has(n)), revTurns = [];
    for (let i = filtered.length - 1; i >= 0; i--) {
      const el = filtered[i], tid = String(el.getAttribute('data-testid') || ''), role = tid.startsWith('user-') ? 'user' : 'assistant';
      const prev = revTurns[revTurns.length - 1];
      if (revTurns.length >= 6 && (!prev || prev.role !== role)) break;
      const text = extractCleanNodeText(el);
      if (!text) continue;
      if (prev && prev.role === role) prev.text = `${text}\n\n${prev.text}`.slice(-2400);
      else revTurns.push({ role, text });
    }
    return revTurns.reverse();
  }

  function hasScopedIndicator(scopeEl, selector) {
    if (!scopeEl || typeof scopeEl.querySelectorAll !== 'function') return false;
    const nodes = scopeEl.querySelectorAll(selector);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isExcludedPaneNode(n)) continue;
      if (isVisibleNode(n)) return true;
    }
    return false;
  }

  // 检测周期表（Ch8）、模型菜单、全能菜单、右键菜单、弹窗、设置面板等阻断式浮层是否处于打开状态
  function hasBlockingUiOpen(doc) {
    if (!doc) return false;
    const de = doc.documentElement;
    if (de && typeof de.getAttribute === 'function') {
      if (de.getAttribute('data-ag-pp-open') === '1') return true;
      const modelMenuAttr = de.getAttribute('data-ag-cs-model-menu');
      if (modelMenuAttr !== null && modelMenuAttr !== '0' && modelMenuAttr !== 'off' && modelMenuAttr !== 'false') {
        return true;
      }
    }
    return hasScopedIndicator(doc, BLOCKING_UI_SEL);
  }

  function getComposerText(edEl) {
    if (!edEl) return '';
    if (typeof edEl.value === 'string') return edEl.value;
    if (typeof edEl.__lexicalTextContent === 'string') return edEl.__lexicalTextContent;
    return String(edEl.textContent || '');
  }

  function isComposerEmpty(edEl) {
    if (!edEl) return false;
    if (getComposerText(edEl).trim().length > 0) return false;
    if (typeof edEl.querySelector === 'function') {
      if (edEl.querySelector('[data-lexical-ghost-text], .lexical-ghost-text')) return false;
    }
    return true;
  }

  function normPromptText(raw) {
    return String(raw || '')
      .replace(/\r\n/g, '\n')
      .replace(/\u200B/g, '')
      .trim();
  }

  function readComposerMultilineText(edEl) {
    if (!edEl) return '';
    if (typeof edEl.value === 'string') {
      return edEl.value.replace(/\r\n/g, '\n').replace(/\u200B/g, '');
    }
    if (typeof edEl.__lexicalTextContent === 'string') {
      return edEl.__lexicalTextContent.replace(/\r\n/g, '\n').replace(/\u200B/g, '');
    }
    const blocks = [];
    const walkInline = (node) => {
      if (!node) return '';
      if (node.nodeType === 3) return String(node.nodeValue || '');
      if (node.nodeType !== 1) return '';
      if (
        node.getAttribute?.('data-testid') === OVERLAY_TESTID ||
        node.hasAttribute?.('data-ag-prism-suggester-owned') ||
        node.hasAttribute?.('data-lexical-ghost-text')
      ) {
        return '';
      }
      const tag = String(node.tagName || '').toUpperCase();
      if (tag === 'BR') return '\n';
      let buf = '';
      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        buf += walkInline(children[i]);
      }
      return buf;
    };
    const topNodes = edEl.childNodes || [];
    if (topNodes.length > 0) {
      let hasBlock = false;
      for (let i = 0; i < topNodes.length; i++) {
        const c = topNodes[i];
        if (c && c.nodeType === 1) {
          if (
            c.getAttribute?.('data-testid') === OVERLAY_TESTID ||
            c.hasAttribute?.('data-ag-prism-suggester-owned')
          ) {
            continue;
          }
          const t = String(c.tagName || '').toUpperCase();
          if (t === 'P' || t === 'DIV' || t === 'LI' || t === 'PRE' || t === 'BLOCKQUOTE') {
            hasBlock = true;
            let line = walkInline(c);
            if (line === '\n') line = '';
            else if (line.endsWith('\n') && c.lastElementChild?.tagName?.toUpperCase?.() === 'BR') {
              line = line.slice(0, -1);
            }
            blocks.push(line);
          }
        }
      }
      if (hasBlock) {
        return blocks.join('\n').replace(/\r\n/g, '\n').replace(/\u200B/g, '');
      }
    }
    return walkInline(edEl).replace(/\r\n/g, '\n').replace(/\u200B/g, '');
  }

  function collapseCaretToEnd(doc, win, edEl) {
    try {
      if (typeof edEl.value === 'string') {
        const len = edEl.value.length;
        edEl.selectionStart = edEl.selectionEnd = len;
        return;
      }
      const sel = win?.getSelection?.() || doc?.getSelection?.();
      if (sel && typeof doc?.createRange === 'function') {
        const r = doc.createRange();
        r.selectNodeContents(edEl);
        r.collapse(false);
        sel.removeAllRanges();
        sel.addRange(r);
      }
    } catch {}
  }

  function selectAllInEditor(doc, win, edEl) {
    try {
      const sel = win?.getSelection?.() || doc?.getSelection?.();
      if (sel && typeof doc?.createRange === 'function') {
        const r = doc.createRange();
        r.selectNodeContents(edEl);
        sel.removeAllRanges();
        sel.addRange(r);
        return true;
      }
    } catch {}
    try {
      return Boolean(doc?.execCommand?.('selectAll', false, null));
    } catch {
      return false;
    }
  }

  function replaceComposerText(doc, win, edEl, nextText) {
    if (!edEl || typeof nextText !== 'string') return false;
    const clean = nextText.replace(/\r\n/g, '\n');
    const expectedNorm = normPromptText(clean);
    try {
      edEl.focus?.();
    } catch {}

    if (typeof edEl.value === 'string') {
      try {
        edEl.setSelectionRange?.(0, edEl.value.length);
        if (doc?.execCommand?.('insertText', false, clean) && normPromptText(edEl.value) === expectedNorm) {
          collapseCaretToEnd(doc, win, edEl);
          return true;
        }
      } catch {}
      try {
        const proto = win?.HTMLTextAreaElement?.prototype || win?.HTMLInputElement?.prototype;
        const setter = proto && Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(edEl, clean);
        else edEl.value = clean;
        edEl.dispatchEvent(new (win?.Event || Event)('input', { bubbles: true }));
        collapseCaretToEnd(doc, win, edEl);
        return true;
      } catch {
        return false;
      }
    }

    // 通道 1：全选 + 模拟纯文本粘贴事件（Lexical 原生解析多行段落且保留单步 Ctrl+Z 撤销栈）
    try {
      selectAllInEditor(doc, win, edEl);
      const DT = win?.DataTransfer || G.DataTransfer;
      const CE = win?.ClipboardEvent || G.ClipboardEvent;
      if (typeof DT === 'function' && typeof CE === 'function') {
        const dt = new DT();
        dt.setData('text/plain', clean);
        const pasteEv = new CE('paste', { bubbles: true, cancelable: true, clipboardData: dt });
        edEl.dispatchEvent(pasteEv);
        if (pasteEv.defaultPrevented && normPromptText(readComposerMultilineText(edEl)) === expectedNorm) {
          collapseCaretToEnd(doc, win, edEl);
          return true;
        }
      }
    } catch {}

    // 通道 2：全选 + execCommand('insertText')
    try {
      selectAllInEditor(doc, win, edEl);
      if (doc?.execCommand?.('insertText', false, clean) && normPromptText(readComposerMultilineText(edEl)) === expectedNorm) {
        collapseCaretToEnd(doc, win, edEl);
        return true;
      }
    } catch {}

    // 通道 3：Lexical 受控命令或 DOM 受控输入事件兜底
    try {
      selectAllInEditor(doc, win, edEl);
      doc?.execCommand?.('delete', false, null);
      if (insertTextIntoComposer(doc, edEl, clean)) {
        collapseCaretToEnd(doc, win, edEl);
        return true;
      }
    } catch {}

    return false;
  }

  function createOptimizerSvg(doc, clsName, pathDefs, strokeW) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS ? doc.createElementNS(ns, 'svg') : doc.createElement('svg');
    svg.setAttribute('class', clsName);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', strokeW || '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < pathDefs.length; i++) {
      const p = doc.createElementNS ? doc.createElementNS(ns, 'path') : doc.createElement('path');
      p.setAttribute('d', pathDefs[i]);
      svg.appendChild(p);
    }
    return svg;
  }

  function insertTextIntoComposer(doc, edEl, text) {
    if (!edEl || !text) return false;
    try {
      edEl.focus?.();
    } catch {}

    if (typeof edEl.value === 'string') {
      edEl.value = text;
      try {
        edEl.selectionStart = edEl.selectionEnd = text.length;
      } catch {}
      try {
        edEl.dispatchEvent(new Event('input', { bubbles: true }));
      } catch {}
      return true;
    }

    try {
      const lex = edEl.__lexicalEditor;
      if (lex && lex._commands && typeof lex._commands.keys === 'function' && typeof lex.dispatchCommand === 'function') {
        try {
          lex.focus?.();
        } catch {}
        for (const cmdKey of lex._commands.keys()) {
          if (cmdKey && cmdKey.type === 'CONTROLLED_TEXT_INSERTION_COMMAND') {
            lex.dispatchCommand(cmdKey, text);
            return true;
          }
        }
      }
    } catch {}

    try {
      if (doc && typeof doc.execCommand === 'function') {
        if (doc.execCommand('insertText', false, text)) {
          return true;
        }
      }
    } catch {}

    try {
      edEl.textContent = text;
      const win = doc?.defaultView || G;
      const EvCtor = win?.InputEvent || win?.Event;
      if (typeof EvCtor === 'function') {
        edEl.dispatchEvent(new EvCtor('input', { bubbles: true, data: text, inputType: 'insertText' }));
      }
      return true;
    } catch {}
    return false;
  }

  function createPromptSuggesterRuntime(env = {}) {
    const win = env.window || G;
    const doc = env.document || (win && win.document) || null;
    if (!doc) return null;

    const bridge = createSuggesterBridge(win);
    try {
      win.__agPrismSuggesterBridge = bridge;
      win.__agPrismSuggesterResolve = bridge.resolve;
    } catch {}
    try {
      G.__agPrismSuggesterBridge = bridge;
      G.__agPrismSuggesterResolve = bridge.resolve;
    } catch {}

    const nowMs =
      typeof env.now === 'function'
        ? env.now
        : () => (win && win.Date && typeof win.Date.now === 'function' ? win.Date.now() : Date.now());
    const computeTurnSig = (turns) =>
      turns.map((t) => `${t.role}:${t.text.length}:${t.text.slice(-48)}`).join('|');

    let destroyed = false;
    let runtimeActive = false;
    let config = { enabled: false, optimizerEnabled: true, ttlMinutes: 15 };
    let backendMeta = { aiReady: false, optimizerReady: false, engine: 'unconfigured', profileName: '', model: '' };
    let reqCounter = 0;
    let optReqCounter = 0;
    let acceptingNow = false;
    let mutObserver = null;
    let mountRaf = 0;
    let mountRafUsesTimeout = false;
    const optimizerStateMap = new WeakMap();
    const activeOptRequests = new Set();

    // 按 cascadeId 隔离的内存态存储
    const sessionStore = new Map();
    const runningByCascade = new Map();
    const sidebarRunningByCascade = new Map();
    const bgCompletedAtByCascade = new Map();
    const inflightByCascade = new Map();
    let currentCascadeId = '';
    let settleTimer = null;
    let settleCascadeId = '';
    let settleCompletedAt = 0;
    let ttlExpiryTimer = null;
    let composerSyncTimer = null;
    let isComposing = false, suppressUntilMs = 0, lastOverlayHost = null, lastOverlaySig = '', pendingHiddenCheck = false;

    const getTtlMs = () => {
      const m = Number(config.ttlMinutes);
      return Math.max(60000, (Number.isFinite(m) && m > 0 ? m : 15) * 60 * 1000);
    };

    const isSidebarRowRunning = (row) => {
      if (!row) return false;
      if (row.getAttribute?.('data-ag-cs-row-running') === '1') return true;
      if (row.querySelector?.('[data-testid="status-loading-spinner"], .lucide-square, .lucide-circle-stop')) {
        return true;
      }
      const btns = row.querySelectorAll?.('button, [role="button"]') || [];
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        const tid = String(b.getAttribute?.('data-testid') || '');
        const lbl = String(b.getAttribute?.('aria-label') || b.getAttribute?.('title') || '');
        if (/(?:stop|cancel)/i.test(tid) || /(?:stop|cancel|停止|取消)/i.test(lbl)) return true;
      }
      return false;
    };

    const scanSidebarBackgroundCompletions = (activeCid) => {
      if (!doc || typeof doc.querySelectorAll !== 'function') return;
      const rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
      const now = nowMs();
      const ttlMs = getTtlMs();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rawCid = String(row.getAttribute?.('data-cascade-id') || '').trim();
        if (!rawCid) continue;
        const rowRunning = isSidebarRowRunning(row);
        const wasRowRunning = Boolean(sidebarRunningByCascade.get(rawCid));
        sidebarRunningByCascade.set(rawCid, rowRunning);
        if (rowRunning) {
          bgCompletedAtByCascade.delete(rawCid);
        } else if (wasRowRunning && rawCid !== activeCid) {
          bgCompletedAtByCascade.set(rawCid, now);
        }
      }
      for (const [k, ts] of bgCompletedAtByCascade.entries()) {
        if (now - ts > ttlMs) bgCompletedAtByCascade.delete(k);
      }
    };

    const findSidebarRowForCascade = (cid) => {
      if (!cid || !doc || typeof doc.querySelectorAll !== 'function') return null;
      const rows = doc.querySelectorAll('[data-testid="conversation-row-sidebar"]');
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i].getAttribute?.('data-cascade-id') || '').trim() === cid) {
          return rows[i];
        }
      }
      return null;
    };

    const hasComposerStopButton = (composerEl) => {
      if (!composerEl || typeof composerEl.querySelectorAll !== 'function') return false;
      if (composerEl.querySelector?.('.lucide-square, .lucide-circle-stop')) return true;
      const btns = composerEl.querySelectorAll('button, [role="button"]');
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        if (!isVisibleNode(b)) continue;
        const tid = String(b.getAttribute?.('data-testid') || '').trim();
        if (tid === OPTIMIZE_BTN_TESTID || b.hasAttribute?.('data-ag-prism-suggester-owned')) continue;
        const lbl = String(b.getAttribute?.('aria-label') || b.getAttribute?.('title') || '').trim();
        if (/取消置顶|取消固定|unpin|\b(?:pin|menu|more|options|delete|archive|rename|close|dismiss|voice|context)\b/i.test(`${tid} ${lbl}`)) {
          continue;
        }
        if (/(?:^|[^a-z])(?:stop|cancel|abort)(?:[^a-z]|$)/i.test(tid) || /(?:^|\b)(?:stop|cancel|abort)(?:\b|$)|停止|取消|中止/i.test(lbl)) {
          return true;
        }
      }
      return false;
    };

    const isSnapRunning = (snap) => {
      if (!snap) return false;
      if (hasScopedIndicator(snap.view, RUNNING_SEL) || hasScopedIndicator(snap.composerRoot, RUNNING_SEL)) {
        return true;
      }
      if (hasComposerStopButton(snap.composerRoot)) {
        return true;
      }
      if (snap.cascadeId) {
        const sbRow = findSidebarRowForCascade(snap.cascadeId);
        if (sbRow && isSidebarRowRunning(sbRow)) return true;
      }
      return false;
    };

    const touchSessionEntry = (cascadeId, patch) => {
      if (!cascadeId) return null;
      const prev = sessionStore.get(cascadeId) || {
        turnSig: '',
        suggestion: '',
        dismissed: false,
        sampledSig: '',
        createdAt: 0,
      };
      const next = { ...prev, ...patch };
      sessionStore.delete(cascadeId);
      sessionStore.set(cascadeId, next);
      while (sessionStore.size > MAX_SESSION_ENTRIES) {
        const oldest = sessionStore.keys().next().value;
        sessionStore.delete(oldest);
      }
      return next;
    };

    const listeners = [];
    const on = (target, type, fn, opts) => {
      if (!target || typeof target.addEventListener !== 'function') return;
      target.addEventListener(type, fn, opts);
      listeners.push(() => {
        try {
          target.removeEventListener(type, fn, opts);
        } catch {}
      });
    };

    const getAria = () => {
      const lang = resolveDocLang(doc);
      return ARIA_LABELS[lang] || ARIA_LABELS.en;
    };

    const removeLegacyButtons = () => {
      try {
        doc.querySelectorAll?.(LEGACY_TRIGGER_SEL)?.forEach?.((b) => b.remove());
      } catch {}
    };

    const ensureStyle = () => {
      if (destroyed || !config.enabled) return;
      let st = doc.getElementById(SUGGESTER_STYLE_ID);
      if (!st) {
        st = doc.createElement('style');
        st.id = SUGGESTER_STYLE_ID;
        markNoTrOwned(st);
        st.textContent = SUGGESTER_CSS;
        (doc.head || doc.documentElement)?.appendChild(st);
      }
    };

    const ensureOptimizerStyle = () => {
      if (destroyed || !config.optimizerEnabled) return;
      let st = doc.getElementById(OPTIMIZER_STYLE_ID);
      if (!st) {
        st = doc.createElement('style');
        st.id = OPTIMIZER_STYLE_ID;
        markNoTrOwned(st);
        st.textContent = OPTIMIZER_CSS;
        (doc.head || doc.documentElement)?.appendChild(st);
      }
      doc.documentElement?.setAttribute?.(OPTIMIZER_HTML_ATTR, 'on');
    };

    const removeOptimizerDom = () => {
      for (const rid of activeOptRequests) {
        void bridge.call('cancel', { requestId: rid }, 2000).catch(() => {});
      }
      activeOptRequests.clear();
      try {
        doc.querySelectorAll?.(`[data-testid="${OPTIMIZE_BTN_TESTID}"]`)?.forEach?.((n) => n.remove());
        doc.querySelectorAll?.(`[${OPTIMIZING_ATTR}]`)?.forEach?.((el) => el.removeAttribute(OPTIMIZING_ATTR));
        doc.getElementById?.(OPTIMIZER_STYLE_ID)?.remove?.();
        doc.documentElement?.removeAttribute?.(OPTIMIZER_HTML_ATTR);
      } catch {}
    };

    const getEditorOptState = (edEl) => {
      let st = optimizerStateMap.get(edEl);
      if (!st) {
        st = {
          seedText: '',
          lastOutput: '',
          iteration: 0,
          variants: [],
          undoStack: [],
          reqId: '',
          loading: false,
          btn: null,
        };
        optimizerStateMap.set(edEl, st);
      }
      return st;
    };

    // 扫描所有可见的主提示词框及其底栏右侧工具区挂载点
    const findComposerButtonAnchor = (composerBox) => {
      if (!composerBox || typeof composerBox.querySelector !== 'function') return null;
      const rightCtrl =
        composerBox.querySelector(
          '[data-testid="voice-live-pill"], [data-tooltip-id="input-send-button-record-tooltip"], [data-testid="voice-start-button"]'
        ) ||
        composerBox.querySelector(
          '[data-testid="send-button"], [data-testid="input-send-button"], [data-testid="input-cancel-button"]'
        );
      if (rightCtrl && rightCtrl.parentElement) {
        let beforeNode = rightCtrl;
        let parent = rightCtrl.parentElement;
        // 若语音按钮被单层 tooltip 节点包裹且上层才是底栏右侧 flex 容器，对齐至 flex 容器层
        const sendNode = composerBox.querySelector(
          '[data-testid="send-button"], [data-testid="input-send-button"], [data-testid="input-cancel-button"]'
        );
        if (sendNode && sendNode.parentElement && sendNode.parentElement !== parent && sendNode.parentElement.contains(parent)) {
          while (beforeNode.parentElement && beforeNode.parentElement !== sendNode.parentElement) {
            beforeNode = beforeNode.parentElement;
          }
          parent = sendNode.parentElement;
        }
        return { parent, before: beforeNode };
      }
      const footer = composerBox.querySelector(
        '.agy-composer-footer, [data-testid="composer-footer"], [data-testid="agent-input-footer"], [data-testid="input-box-bottom-toolbar"]'
      );
      if (footer) return { parent: footer, before: null };
      return null;
    };

    const refreshSingleButtonUi = (edEl, btn) => {
      if (!edEl || !btn) return;
      const st = getEditorOptState(edEl);
      const aria = getAria();
      const curNorm = normPromptText(readComposerMultilineText(edEl));

      // 输入框被清空且不在请求中时，重置重塑轮次，准备迎接新提示词
      if (!curNorm && !st.loading) {
        st.seedText = '';
        st.lastOutput = '';
        st.iteration = 0;
        st.variants = [];
        st.undoStack = [];
      }

      let visualState = 'empty';
      let labelText = aria.optEmpty || 'Optimize prompt';
      if (st.loading) {
        visualState = 'loading';
        labelText = aria.optLoading || 'Optimizing...';
      } else if (!curNorm) {
        visualState = 'empty';
        labelText = aria.optEmpty || 'Type a prompt first';
      } else if (st.lastOutput && curNorm === normPromptText(st.lastOutput) && st.iteration >= 1) {
        visualState = 'reshaped';
        labelText = String(aria.optReshape || 'Click again to reshape').replace('{0}', String(st.iteration));
      } else {
        visualState = 'ready';
        labelText = aria.optReady || 'Optimize prompt';
      }

      if (btn.getAttribute('data-opt-state') !== visualState) {
        btn.setAttribute('data-opt-state', visualState);
      }
      if (btn.getAttribute('aria-label') !== labelText) {
        btn.setAttribute('aria-label', labelText);
        btn.setAttribute('title', labelText);
      }
      const ariaBusy = visualState === 'loading' ? 'true' : 'false';
      if (btn.getAttribute('aria-busy') !== ariaBusy) {
        btn.setAttribute('aria-busy', ariaBusy);
      }
    };

    const triggerOptimizeForEditor = async (edEl, opts = {}) => {
      if (destroyed || !config.optimizerEnabled || !edEl) return { ok: false, reason: 'disabled' };
      const st = getEditorOptState(edEl);
      const btn = st.btn;

      // 若正在优化中再次点击：立即取消当前请求，保持输入框原文不变
      if (st.loading) {
        const rid = st.reqId;
        st.loading = false;
        st.reqId = '';
        if (rid) {
          activeOptRequests.delete(rid);
          void bridge.call('cancel', { requestId: rid }, 2000).catch(() => {});
        }
        edEl.removeAttribute?.(OPTIMIZING_ATTR);
        if (btn) refreshSingleButtonUi(edEl, btn);
        return { ok: false, cancelled: true };
      }

      const rawCurrent = readComposerMultilineText(edEl);
      const curNorm = normPromptText(rawCurrent);
      if (!curNorm) {
        if (btn) refreshSingleButtonUi(edEl, btn);
        return { ok: false, reason: 'empty-input' };
      }

      // Shift + 点击：快捷无损退回上一版（原稿或上一轮重塑）
      if (opts.undo && st.undoStack.length > 0) {
        const prevDraft = st.undoStack.pop();
        acceptingNow = true;
        try {
          removeOverlayDom();
          replaceComposerText(doc, win, edEl, prevDraft);
        } finally {
          acceptingNow = false;
        }
        if (st.variants.length > 0) st.variants.pop();
        st.iteration = Math.max(0, st.iteration - 1);
        st.lastOutput = st.variants.length > 0 ? st.variants[st.variants.length - 1] : '';
        if (btn) refreshSingleButtonUi(edEl, btn);
        return { ok: true, undone: true };
      }

      // 判断是首次专业化优化，还是连续重复点击重塑
      const isReshapeClick = Boolean(st.seedText && st.lastOutput && curNorm === normPromptText(st.lastOutput));
      if (!isReshapeClick) {
        st.seedText = rawCurrent.trim();
        st.iteration = 1;
        st.variants = [];
        st.undoStack = [rawCurrent];
      } else {
        st.iteration += 1;
        if (st.undoStack[st.undoStack.length - 1] !== rawCurrent) {
          st.undoStack.push(rawCurrent);
          if (st.undoStack.length > 10) st.undoStack.shift();
        }
      }

      const requestId = `opt_${++optReqCounter}_${Date.now().toString(36)}`;
      st.loading = true;
      st.reqId = requestId;
      activeOptRequests.add(requestId);
      removeOverlayDom();
      edEl.setAttribute?.(OPTIMIZING_ATTR, '1');
      if (btn) refreshSingleButtonUi(edEl, btn);

      const viewEl = edEl.closest?.('[data-testid="conversation-view"]') || getActiveMainCascade(doc).view;
      const turns = viewEl ? extractTurnsFromView(viewEl).slice(-2) : [];

      const res = await bridge.call(
        'optimize',
        {
          seedText: st.seedText,
          currentText: rawCurrent,
          iteration: st.iteration,
          previousVariants: st.variants.slice(-3),
          turns,
          lang: resolveDocLang(doc),
          requestId,
        },
        OPTIMIZE_RPC_TIMEOUT_MS
      );

      activeOptRequests.delete(requestId);
      if (destroyed || st.reqId !== requestId) {
        return { ok: false, cancelled: true };
      }
      st.loading = false;
      st.reqId = '';
      edEl.removeAttribute?.(OPTIMIZING_ATTR);

      const optimizedText = typeof res?.optimized === 'string' ? res.optimized.trim() : '';
      if (!res || !res.ok || !optimizedText || edEl.isConnected === false) {
        if (!isReshapeClick) st.iteration = 0;
        else st.iteration = Math.max(1, st.iteration - 1);
        if (btn) refreshSingleButtonUi(edEl, btn);
        return { ok: false, error: res?.error || res?.reason || 'optimize-failed' };
      }

      // 仅当等待期间用户未清空输入框时原位替换，避免覆盖用户刚发走后的空框
      const latestNow = normPromptText(readComposerMultilineText(edEl));
      if (!latestNow) {
        if (btn) refreshSingleButtonUi(edEl, btn);
        return { ok: false, reason: 'composer-cleared' };
      }

      acceptingNow = true;
      try {
        suppressUntilMs = nowMs() + 120;
        removeOverlayDom();
        replaceComposerText(doc, win, edEl, optimizedText);
      } finally {
        acceptingNow = false;
      }

      st.lastOutput = optimizedText;
      st.variants.push(optimizedText);
      if (st.variants.length > 8) st.variants.shift();
      if (btn) refreshSingleButtonUi(edEl, btn);
      drainMutObserver();

      return {
        ok: true,
        optimized: optimizedText,
        iteration: st.iteration,
        engine: res.engine,
        model: res.model,
      };
    };

    const createOptimizeButtonElement = (edEl) => {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ag-prism-opt-btn';
      btn.setAttribute('data-testid', OPTIMIZE_BTN_TESTID);
      btn.setAttribute('data-opt-state', 'empty');
      markNoTrOwned(btn);

      // 主星芒图标（空态/就绪态/旋转态）
      const sparkSvg = createOptimizerSvg(
        doc,
        'ag-prism-opt-svg ag-prism-opt-svg-main',
        [
          'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z',
          'M20 3v4',
          'M22 5h-4',
        ],
        '1.8'
      );
      // 重塑循环星芒图标（已优化可继续重塑态）
      const reshapeSvg = createOptimizerSvg(
        doc,
        'ag-prism-opt-svg ag-prism-opt-svg-reshape',
        [
          'M21 12a9 9 0 0 0-15.36-6.36L3 8',
          'M3 3v5h5',
          'M3 12a9 9 0 0 0 15.36 6.36L21 16',
          'M16 16h5v5',
          'M12 8.2l.95 2.85 2.85.95-2.85.95-.95 2.85-.95-2.85-2.85-.95 2.85-.95z',
        ],
        '1.85'
      );
      btn.appendChild(sparkSvg);
      btn.appendChild(reshapeSvg);

      btn.addEventListener('pointerdown', (ev) => ev.preventDefault());
      btn.addEventListener('mousedown', (ev) => ev.preventDefault());
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        void triggerOptimizeForEditor(edEl, { undo: Boolean(ev.shiftKey) });
      });
      return btn;
    };

    const syncOptimizerButtons = () => {
      if (destroyed || !config.optimizerEnabled || typeof doc.querySelectorAll !== 'function') {
        return;
      }
      ensureOptimizerStyle();
      const editors = doc.querySelectorAll(
        '.surface-composer [data-lexical-editor="true"], .surface-composer [contenteditable="true"], [data-testid="agent-input-box"] [contenteditable="true"], #antigravity\\.agentSidePanelInputBox [contenteditable="true"], .surface-composer textarea'
      );
      const seenBoxes = new Set();
      for (let i = 0; i < editors.length; i++) {
        const ed = editors[i];
        if (!ed || isExcludedPaneNode(ed) || !isVisibleNode(ed)) continue;
        const box =
          ed.closest?.('.surface-composer-card, [data-testid="agent-input-box"], .surface-composer, #antigravity\\.agentSidePanelInputBox') ||
          ed.parentElement;
        if (!box || seenBoxes.has(box)) continue;
        seenBoxes.add(box);

        const anchor = findComposerButtonAnchor(box);
        if (!anchor || !anchor.parent) continue;

        const st = getEditorOptState(ed);
        let btn = st.btn;
        if (!btn || btn.isConnected === false || !box.contains(btn)) {
          const existingInBox = box.querySelector?.(`[data-testid="${OPTIMIZE_BTN_TESTID}"]`);
          if (existingInBox && existingInBox !== btn) existingInBox.remove();
          btn = createOptimizeButtonElement(ed);
          st.btn = btn;
          if (anchor.before && anchor.before.parentElement === anchor.parent) {
            anchor.parent.insertBefore(btn, anchor.before);
          } else {
            anchor.parent.appendChild(btn);
          }
        } else if (anchor.before && anchor.before.parentElement === anchor.parent && btn.nextElementSibling !== anchor.before) {
          anchor.parent.insertBefore(btn, anchor.before);
        }
        refreshSingleButtonUi(ed, btn);
      }
      drainMutObserver();
    };

    const cancelMountRaf = () => {
      if (!mountRaf) return;
      const id = mountRaf;
      const isTimeout = mountRafUsesTimeout;
      mountRaf = 0;
      mountRafUsesTimeout = false;
      try {
        if (!isTimeout && typeof win?.cancelAnimationFrame === 'function') {
          win.cancelAnimationFrame(id);
        } else {
          clearTimeout(id);
        }
      } catch {
        try {
          clearTimeout(id);
        } catch {}
      }
    };

    const clearTtlTimer = () => {
      if (ttlExpiryTimer) {
        clearTimeout(ttlExpiryTimer);
        ttlExpiryTimer = null;
      }
    };

    const clearComposerSyncTimer = () => {
      if (composerSyncTimer) {
        clearTimeout(composerSyncTimer);
        composerSyncTimer = null;
      }
    };

    const scheduleComposerOverlaySync = (delayMs = 20) => {
      clearComposerSyncTimer();
      composerSyncTimer = setTimeout(() => {
        composerSyncTimer = null;
        if (destroyed) return;
        if (config.enabled) {
          syncOverlayForActiveCascade();
        }
        if (config.optimizerEnabled) {
          syncOptimizerButtons();
        }
      }, delayMs);
      if (composerSyncTimer && typeof composerSyncTimer.unref === 'function') composerSyncTimer.unref();
    };

    const clearSettleTimer = () => {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      settleCascadeId = '';
      settleCompletedAt = 0;
    };

    const getCaretHost = (edEl) => {
      if (!edEl) return null;
      return edEl.closest?.('[data-ag-cs-caret-host]') || edEl.parentElement || null;
    };

    const drainMutObserver = () => { if (mutObserver && typeof mutObserver.takeRecords === 'function') try { mutObserver.takeRecords(); } catch {} };
    const removeOverlayDom = () => {
      lastOverlayHost = null; lastOverlaySig = '';
      if (!doc.querySelectorAll) return;
      const ov = doc.querySelectorAll(`[data-testid="${OVERLAY_TESTID}"]`), hs = doc.querySelectorAll(`[${GHOST_ACTIVE_ATTR}]`);
      if (!ov.length && !hs.length) return;
      ov.forEach((n) => n.remove());
      hs.forEach((el) => { el.removeAttribute(GHOST_ACTIVE_ATTR); el.style?.removeProperty?.('--ag-prism-ghost-min-h'); });
      drainMutObserver();
    };

    // 仅解析严格属于当前可见 cascadeId 且对应最新轮次的建议
    const getOfferedSuggestionForActiveCascade = () => {
      if (destroyed || !config.enabled || isComposing) return null;
      if (suppressUntilMs > 0 && nowMs() < suppressUntilMs) return null;
      const snap = getActiveMainCascade(doc);
      if (!snap.cascadeId || !snap.editor || !snap.view) return null;
      if (isSnapRunning(snap) || hasBlockingUiOpen(doc)) {
        return null;
      }
      if (!isComposerEmpty(snap.editor)) return null;
      const entry = sessionStore.get(snap.cascadeId);
      if (!entry || entry.dismissed || !entry.suggestion || !entry.turnSig) return null;
      const ttlMs = getTtlMs();
      const now = nowMs();
      if (entry.createdAt > 0 && now - entry.createdAt > ttlMs) {
        touchSessionEntry(snap.cascadeId, { suggestion: '', turnSig: '', createdAt: 0 });
        return null;
      }
      const curTurns = extractTurnsFromView(snap.view);
      if (curTurns.length === 0 || curTurns[curTurns.length - 1].role !== 'assistant') return null;
      const curSig = computeTurnSig(curTurns);
      if (curSig !== entry.turnSig) return null;
      const remainMs = entry.createdAt > 0 ? Math.max(0, ttlMs - (now - entry.createdAt)) : ttlMs;
      return { ...snap, suggestion: entry.suggestion, turnSig: entry.turnSig, remainMs };
    };

    const syncOverlayForActiveCascade = () => {
      clearTtlTimer();
      const offered = getOfferedSuggestionForActiveCascade();
      if (!offered) {
        removeOverlayDom();
        return false;
      }
      const host = getCaretHost(offered.editor);
      if (!host) {
        removeOverlayDom();
        return false;
      }
      ttlExpiryTimer = setTimeout(() => {
        ttlExpiryTimer = null;
        if (!destroyed && config.enabled) syncOverlayForActiveCascade();
      }, Math.min(2147483600, offered.remainMs + 60));
      if (ttlExpiryTimer && typeof ttlExpiryTimer.unref === 'function') ttlExpiryTimer.unref();

      const ariaAccept = getAria().accept;
      const nextSig = `${offered.cascadeId}\x1f${offered.suggestion}\x1f${ariaAccept}`;
      let overlay = host.querySelector?.(`[data-testid="${OVERLAY_TESTID}"]`);
      if (overlay && overlay.isConnected !== false && lastOverlayHost === host && lastOverlaySig === nextSig && host.getAttribute?.(GHOST_ACTIVE_ATTR) === '1') return true;
      doc.querySelectorAll?.(`[data-testid="${OVERLAY_TESTID}"]`)?.forEach?.((n) => { if (n.parentElement !== host) n.remove(); });
      ensureStyle();
      if (!overlay) {
        overlay = doc.createElement('div');
        overlay.className = 'ag-prism-ghost-overlay';
        overlay.setAttribute('data-testid', OVERLAY_TESTID);
        markNoTrOwned(overlay);
        host.appendChild(overlay);
      }
      overlay.setAttribute('data-cascade-owner', offered.cascadeId);
      while (overlay.firstChild) overlay.removeChild(overlay.firstChild);
      const textSpan = doc.createElement('span');
      textSpan.className = 'ag-prism-ghost-text';
      textSpan.setAttribute('aria-hidden', 'true');
      textSpan.textContent = offered.suggestion;
      overlay.appendChild(textSpan);
      const tabBtn = doc.createElement('button');
      tabBtn.type = 'button'; tabBtn.tabIndex = -1; tabBtn.className = 'ag-prism-ghost-tab-btn';
      tabBtn.setAttribute('data-testid', ACCEPT_BTN_TESTID);
      tabBtn.setAttribute('aria-label', ariaAccept);
      tabBtn.addEventListener('pointerdown', (ev) => ev.preventDefault());
      tabBtn.addEventListener('mousedown', (ev) => ev.preventDefault());
      tabBtn.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); acceptCurrentGhost(); });
      const kbd = doc.createElement('kbd');
      kbd.className = 'ag-prism-ghost-kbd'; kbd.textContent = '\u21e5 Tab';
      tabBtn.appendChild(kbd);
      overlay.appendChild(tabBtn);
      host.setAttribute(GHOST_ACTIVE_ATTR, '1');
      try {
        const neededH = Math.min(104, Math.max(40, (overlay.offsetHeight || 22) + 14));
        host.style?.setProperty?.('--ag-prism-ghost-min-h', `${neededH}px`);
      } catch {}
      lastOverlayHost = host; lastOverlaySig = nextSig;
      drainMutObserver();
      return true;
    };

    const dismissGhost = (opts = {}) => {
      const snap = getActiveMainCascade(doc);
      const cid = opts.cascadeId || snap.cascadeId || currentCascadeId;
      if (cid) {
        const rid = inflightByCascade.get(cid);
        if (rid && !opts.fromCancel) {
          inflightByCascade.delete(cid);
          void bridge.call('cancel', { requestId: rid }, 2500).catch(() => {});
        }
        const existing = sessionStore.get(cid);
        if (existing) {
          if (opts.markDismissed) {
            touchSessionEntry(cid, { dismissed: true });
          } else if (!opts.keepSuggestion) {
            touchSessionEntry(cid, { suggestion: '', turnSig: '', dismissed: false });
          }
        }
      }
      removeOverlayDom();
    };

    const acceptCurrentGhost = () => {
      if (acceptingNow) return false;
      const offered = getOfferedSuggestionForActiveCascade();
      if (!offered) {
        removeOverlayDom();
        return false;
      }
      acceptingNow = true;
      try {
        // 保留在有效 TTL 内的缓存建议，用户若清空未发送草稿可无损恢复
        suppressUntilMs = nowMs() + 80;
        removeOverlayDom();
        return insertTextIntoComposer(doc, offered.editor, offered.suggestion);
      } finally {
        acceptingNow = false;
      }
    };

    const triggerSuggest = async (opts = {}) => {
      if (destroyed || !config.enabled) return { ok: false, reason: 'disabled' };
      const snap = getActiveMainCascade(doc);
      const targetCascadeId = snap.cascadeId;
      if (!targetCascadeId || !snap.view || !snap.editor) {
        return { ok: false, reason: 'no-active-cascade' };
      }
      if (isSnapRunning(snap) || hasBlockingUiOpen(doc)) {
        return { ok: false, reason: 'agent-running' };
      }
      if (inflightByCascade.has(targetCascadeId)) {
        return { ok: false, reason: 'already-loading' };
      }
      if (!isComposerEmpty(snap.editor)) {
        return { ok: false, reason: 'composer-not-empty' };
      }

      const turns = extractTurnsFromView(snap.view);
      if (turns.length === 0 || turns[turns.length - 1].role !== 'assistant') {
        return { ok: false, reason: 'no-completed-assistant-turn' };
      }

      const sigNow = computeTurnSig(turns);
      const forceRefresh = Boolean(opts.forceRefresh);
      const existing = sessionStore.get(targetCascadeId);

      if (!forceRefresh && existing && existing.turnSig === sigNow && existing.suggestion && !existing.dismissed) {
        syncOverlayForActiveCascade();
        return { ok: true, cached: true, suggestion: existing.suggestion };
      }

      touchSessionEntry(targetCascadeId, { sampledSig: sigNow });
      const requestId = `sg_${++reqCounter}_${Date.now().toString(36)}`;
      inflightByCascade.set(targetCascadeId, requestId);
      if (snap.cascadeId === targetCascadeId) removeOverlayDom();

      const res = await bridge.call(
        'suggest',
        {
          cascadeId: targetCascadeId,
          turns,
          lang: resolveDocLang(doc),
          forceRefresh,
          requestId,
        },
        DEFAULT_RPC_TIMEOUT_MS
      );

      if (destroyed || !config.enabled || inflightByCascade.get(targetCascadeId) !== requestId) {
        return { ok: false, cancelled: true };
      }
      inflightByCascade.delete(targetCascadeId);

      const single =
        typeof res?.suggestion === 'string' && res.suggestion.trim() ? res.suggestion.trim() : '';

      if (!res || !res.ok || !single) {
        touchSessionEntry(targetCascadeId, { suggestion: '', turnSig: '', dismissed: false });
        syncOverlayForActiveCascade();
        return { ok: false, error: res?.error || res?.reason || 'suggest-failed' };
      }

      // 严格落盘在目标 targetCascadeId + sigNow 下，切走后绝不串写到其他会话
      const originTs = Number(opts.completedAt) > 0 ? Number(opts.completedAt) : nowMs();
      touchSessionEntry(targetCascadeId, {
        turnSig: sigNow,
        suggestion: single,
        dismissed: false,
        sampledSig: sigNow,
        createdAt: originTs,
      });
      syncOverlayForActiveCascade();

      return {
        ok: true,
        cascadeId: targetCascadeId,
        suggestion: single,
        engine: res.engine,
        cached: Boolean(res.cached),
      };
    };

    const isFocusAllowedForShortcut = (target, offered) => {
      if (hasBlockingUiOpen(doc)) return false;
      const activeEl = doc.activeElement && doc.activeElement.nodeType === 1 ? doc.activeElement : null;
      const targetEl = target && target.nodeType === 1 ? target : null;
      const isNeutralTag = (el) => !el || /^(BODY|HTML)$/i.test(String(el.tagName || ''));
      const focusEl = targetEl && !isNeutralTag(targetEl) ? targetEl : activeEl && !isNeutralTag(activeEl) ? activeEl : targetEl || activeEl;
      if (!focusEl || isNeutralTag(focusEl)) return true;
      if (isExcludedPaneNode(focusEl) || isInBlockingContainer(focusEl)) return false;
      if (offered?.editor && (focusEl === offered.editor || offered.editor.contains?.(focusEl))) return true;
      if (typeof focusEl.closest === 'function' && focusEl.closest('.surface-composer')) {
        return Boolean(focusEl.closest('[data-lexical-editor="true"], [contenteditable="true"], textarea, [data-testid="prism-ghost-accept-btn"]'));
      }
      return false;
    };

    const isMainComposerTarget = (ev) => {
      const target = ev && ev.target;
      if (!target || isExcludedPaneNode(target)) return false;
      return Boolean(
        typeof target.closest === 'function' &&
          target.closest('.surface-composer, [data-testid="agent-input-box"], #antigravity\\.agentSidePanelInputBox')
      );
    };

    const onKeyDown = (ev) => {
      if (destroyed || (!config.enabled && !config.optimizerEnabled)) return;
      const target = ev.target;
      if (isExcludedPaneNode(target) || isInBlockingContainer(target)) return;
      if (hasBlockingUiOpen(doc)) return;

      // Alt+P 快捷触发当前焦点提示词框优化 / 再次重塑
      if (
        config.optimizerEnabled &&
        ev.altKey &&
        !ev.ctrlKey &&
        !ev.metaKey &&
        String(ev.key || '').toLowerCase() === 'p'
      ) {
        const focusEd =
          (target && typeof target.closest === 'function'
            ? target.closest('[data-lexical-editor="true"], [contenteditable="true"], textarea')
            : null) || getActiveMainCascade(doc).editor;
        if (focusEd && !isExcludedPaneNode(focusEd)) {
          ev.preventDefault();
          ev.stopPropagation();
          void triggerOptimizeForEditor(focusEd, { undo: Boolean(ev.shiftKey) });
        }
        return;
      }

      if (!config.enabled) return;

      if (ev.key === 'Tab' && !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        const offered = getOfferedSuggestionForActiveCascade();
        if (offered && isFocusAllowedForShortcut(target, offered)) {
          ev.preventDefault();
          ev.stopPropagation();
          if (typeof ev.stopImmediatePropagation === 'function') ev.stopImmediatePropagation();
          acceptCurrentGhost();
        }
        return;
      }

      if (ev.key === 'Escape') {
        const offered = getOfferedSuggestionForActiveCascade();
        if (offered && isFocusAllowedForShortcut(target, offered)) {
          ev.preventDefault();
          ev.stopPropagation();
          dismissGhost({ cascadeId: offered.cascadeId, markDismissed: true });
        }
      }
    };

    const onComposerBeforeEdit = (ev) => {
      if (acceptingNow || !isMainComposerTarget(ev)) return;
      removeOverlayDom();
      scheduleComposerOverlaySync(24);
    };

    const onComposerInput = (ev) => {
      if (acceptingNow || !isMainComposerTarget(ev)) return;
      if (isComposing) {
        removeOverlayDom();
        return;
      }
      const snap = getActiveMainCascade(doc);
      if (!snap.editor || !isComposerEmpty(snap.editor)) {
        removeOverlayDom();
      }
      scheduleComposerOverlaySync(16);
    };

    const onComposerCompositionStart = (ev) => {
      if (!isMainComposerTarget(ev)) return;
      isComposing = true;
      removeOverlayDom();
    };

    const onComposerCompositionEnd = (ev) => {
      if (!isMainComposerTarget(ev)) return;
      isComposing = false;
      scheduleComposerOverlaySync(20);
    };

    const onComposerKeyUp = (ev) => {
      if (acceptingNow || isComposing || !isMainComposerTarget(ev)) return;
      if (ev.key === 'Backspace' || ev.key === 'Delete' || ((ev.key === 'z' || ev.key === 'x') && (ev.ctrlKey || ev.metaKey))) {
        scheduleComposerOverlaySync(16);
      }
    };

    const scheduleSettleForCascade = (cid, delayMs, completedAtTs = 0, retriesLeft = 4) => {
      clearSettleTimer();
      settleCascadeId = cid;
      settleCompletedAt = completedAtTs > 0 ? completedAtTs : nowMs();
      settleTimer = setTimeout(() => {
        settleTimer = null;
        const targetCid = settleCascadeId;
        const targetCompletedAt = settleCompletedAt;
        settleCascadeId = '';
        settleCompletedAt = 0;
        if (destroyed || !config.enabled || !targetCid) return;
        if (nowMs() - targetCompletedAt > getTtlMs()) {
          bgCompletedAtByCascade.delete(targetCid);
          return;
        }
        const latestSnap = getActiveMainCascade(doc);
        if (latestSnap.cascadeId !== targetCid || !latestSnap.view || !latestSnap.editor) return;
        if (isSnapRunning(latestSnap) || hasBlockingUiOpen(doc)) {
          return;
        }
        if (!isComposerEmpty(latestSnap.editor)) {
          bgCompletedAtByCascade.delete(targetCid);
          return;
        }
        const turns = extractTurnsFromView(latestSnap.view);
        const hasAssistantTail = turns.length > 0 && turns[turns.length - 1].role === 'assistant';
        const sig = hasAssistantTail ? computeTurnSig(turns) : '';
        const prevEntry = sessionStore.get(targetCid);
        if (!hasAssistantTail || !sig || (prevEntry && prevEntry.sampledSig === sig)) {
          if (retriesLeft > 0) {
            scheduleSettleForCascade(targetCid, 360, targetCompletedAt, retriesLeft - 1);
          } else {
            bgCompletedAtByCascade.delete(targetCid);
          }
          return;
        }
        bgCompletedAtByCascade.delete(targetCid);
        void triggerSuggest({ fromAuto: true, completedAt: targetCompletedAt });
      }, delayMs);
    };

    const checkAgentStateTransition = () => {
      if (destroyed || !config.enabled) return;
      const snap = getActiveMainCascade(doc);
      const cid = snap.cascadeId;
      scanSidebarBackgroundCompletions(cid);

      if (!cid || !snap.view) {
        currentCascadeId = '';
        clearSettleTimer();
        clearTtlTimer();
        removeOverlayDom();
        return;
      }

      const runningNow = isSnapRunning(snap);

      // 会话切换检测
      if (cid !== currentCascadeId) {
        currentCascadeId = cid;
        clearSettleTimer();
        runningByCascade.set(cid, runningNow);

        const bgDoneAt = bgCompletedAtByCascade.get(cid) || 0;
        if (bgDoneAt > 0) {
          const ageMs = nowMs() - bgDoneAt;
          if (ageMs < 0 || ageMs > getTtlMs()) bgCompletedAtByCascade.delete(cid);
          else if (!runningNow && config.enabled) { syncOverlayForActiveCascade(); scheduleSettleForCascade(cid, 320, bgDoneAt, 5); return; }
          else { syncOverlayForActiveCascade(); return; }
        }
        if (!runningNow && !sessionStore.has(cid)) {
          const existingSig = computeTurnSig(extractTurnsFromView(snap.view));
          if (existingSig) touchSessionEntry(cid, { turnSig: '', suggestion: '', dismissed: false, sampledSig: existingSig, createdAt: 0 });
        }
        syncOverlayForActiveCascade();
        return;
      }

      const wasRunning = Boolean(runningByCascade.get(cid));
      runningByCascade.set(cid, runningNow);

      if (runningNow) {
        bgCompletedAtByCascade.delete(cid);
        if (sessionStore.has(cid)) {
          touchSessionEntry(cid, { suggestion: '', turnSig: '', dismissed: false });
        }
        if (settleCascadeId === cid) clearSettleTimer();
        const rid = inflightByCascade.get(cid);
        if (rid) {
          inflightByCascade.delete(cid);
          void bridge.call('cancel', { requestId: rid }, 2500).catch(() => {});
        }
        removeOverlayDom();
        return;
      }

      // 同一会话从运行态（true）过渡至完成态（false）
      if (wasRunning && !runningNow && config.enabled) {
        bgCompletedAtByCascade.delete(cid);
        scheduleSettleForCascade(cid, AUTO_SETTLE_MS, nowMs(), 4);
        return;
      }

      // 切回后台已完成会话后异步 DOM 水合补偿
      const pendingBgDoneAt = bgCompletedAtByCascade.get(cid) || 0;
      if (pendingBgDoneAt > 0 && config.enabled && !settleTimer && !inflightByCascade.has(cid)) {
        const ageMs = nowMs() - pendingBgDoneAt;
        if (ageMs >= 0 && ageMs <= getTtlMs()) {
          scheduleSettleForCascade(cid, 280, pendingBgDoneAt, 4);
          return;
        }
        bgCompletedAtByCascade.delete(cid);
      }

      // 历史静止对话异步水合时补登 sampledSig
      if (!sessionStore.has(cid) && !settleTimer && !inflightByCascade.has(cid)) {
        const existingSig = computeTurnSig(extractTurnsFromView(snap.view));
        if (existingSig) {
          touchSessionEntry(cid, {
            turnSig: '',
            suggestion: '',
            dismissed: false,
            sampledSig: existingSig,
            createdAt: 0,
          });
        }
      }

      syncOverlayForActiveCascade();
    };

    const scheduleMountCheck = () => {
      if (destroyed || (!config.enabled && !config.optimizerEnabled) || mountRaf) return;
      if (typeof win?.requestAnimationFrame === 'function') {
        mountRafUsesTimeout = false;
        mountRaf = win.requestAnimationFrame(() => {
          mountRaf = 0;
          if (config.enabled) checkAgentStateTransition();
          if (config.optimizerEnabled) syncOptimizerButtons();
        });
      } else {
        mountRafUsesTimeout = true;
        mountRaf = setTimeout(() => {
          mountRaf = 0;
          mountRafUsesTimeout = false;
          if (config.enabled) checkAgentStateTransition();
          if (config.optimizerEnabled) syncOptimizerButtons();
        }, 32);
      }
    };

let mutDebounceTimer = 0;
const clearMutDebounce = () => { if (mutDebounceTimer) { clearTimeout(mutDebounceTimer); mutDebounceTimer = 0; } };
const scheduleMutCheck = () => {
if (destroyed || (!config.enabled && !config.optimizerEnabled)) return;
clearMutDebounce();
mutDebounceTimer = setTimeout(() => { mutDebounceTimer = 0; scheduleMountCheck(); }, 120);
};
const activateRuntime = () => {
if (destroyed || runtimeActive) return;
runtimeActive = true;
if (config.enabled) ensureStyle();
if (config.optimizerEnabled) ensureOptimizerStyle();
const initSnap = getActiveMainCascade(doc);
currentCascadeId = initSnap.cascadeId;
if (config.enabled && currentCascadeId) {
const initRunning = isSnapRunning(initSnap);
runningByCascade.set(currentCascadeId, initRunning);
if (!initRunning && initSnap.view) {
const initSig = computeTurnSig(extractTurnsFromView(initSnap.view));
if (initSig) touchSessionEntry(currentCascadeId, { turnSig: '', suggestion: '', dismissed: false, sampledSig: initSig, createdAt: 0 });
}
}
if (config.enabled) scanSidebarBackgroundCompletions(currentCascadeId);
on(doc, 'keydown', onKeyDown, true);
on(doc, 'beforeinput', onComposerBeforeEdit, true);
on(doc, 'input', onComposerInput, true);
on(doc, 'paste', onComposerBeforeEdit, true);
on(doc, 'cut', onComposerBeforeEdit, true);
on(doc, 'compositionstart', onComposerCompositionStart, true);
on(doc, 'compositionend', onComposerCompositionEnd, true);
on(doc, 'keyup', onComposerKeyUp, true);
on(doc, 'visibilitychange', () => { if (!destroyed && (config.enabled || config.optimizerEnabled) && !doc.hidden && pendingHiddenCheck) { pendingHiddenCheck = false; scheduleMutCheck(); } });
const domBus = (win && (win.__agDomBus || win.__agPrismDomBus)) || null;
if ((domBus?.subscribe || typeof win?.MutationObserver === 'function') && doc.documentElement) {
const isHcPortal = (n) => {
if (!n || n.nodeType !== 1 || n === doc.body || n === doc.documentElement) return false;
const f = n.firstElementChild;
return Boolean(n.hasAttribute?.('data-hover-card-popup') || f?.hasAttribute?.('data-hover-card-popup') || f?.firstElementChild?.hasAttribute?.('data-hover-card-popup') || (n.hasAttribute?.('data-base-ui-portal') && n.querySelector?.('[data-hover-card-popup]')));
};
const isOwn = (n) => Boolean(n && n.nodeType === 1 && (n.id === 'ag-prism-prompt-suggester-root' || n.id === SUGGESTER_STYLE_ID || n.id === OPTIMIZER_STYLE_ID || n.hasAttribute?.('data-ag-prism-suggester-owned') || n.getAttribute?.('data-testid') === OVERLAY_TESTID || n.getAttribute?.('data-testid') === OPTIMIZE_BTN_TESTID));
const someMutNode = (m, fn) => {
for (const l of [m.addedNodes, m.removedNodes]) if (l) for (let i = 0; i < l.length; i++) if (fn(l[i])) return true;
return false;
};
const hasMutNode = (m) => Boolean((m.addedNodes && m.addedNodes.length) || (m.removedNodes && m.removedNodes.length));
const Q_TAGS = new Set('DIV|SECTION|ARTICLE|MAIN|ASIDE|FOOTER|HEADER|NAV'.split('|'));
const matchTidOrQ = (n, tids, sel, b) => {
if (!n || n.nodeType !== 1) return false;
if (tids.has(n.getAttribute?.('data-testid') || '') || (n.hasAttribute?.('data-ag-cs-row-running') && sel.includes('row-running'))) return true;
if (!b || b.n <= 0 || !(n.firstElementChild || n.children?.length) || !Q_TAGS.has(String(n.tagName || '').toUpperCase())) return false;
b.n--;
return Boolean(n.querySelector?.(sel));
};
const SB_TIDS = new Set(['conversation-row-sidebar', 'status-loading-spinner']);
const VP_TIDS = new Set('stop-button|cancel-button|input-cancel-button|agent-loading|thinking-collapsible-trigger'.split('|'));
const isSuggesterNoise = (m, b) => {
const t = m?.target, el = t && (t.nodeType === 1 ? t : t.parentElement);
if (!el || isOwn(el) || isHcPortal(el)) return true;
if (m.type === 'childList' && hasMutNode(m)) {
if (!someMutNode(m, (n) => !isOwn(n))) return true;
if (el === doc.body && !someMutNode(m, (n) => !isHcPortal(n))) return true;
}
if (typeof el.closest === 'function') {
if (el.closest(`[data-ag-prism-suggester-owned],[data-testid="${OVERLAY_TESTID}"],[data-hover-card-popup],.toast-viewport`)) return true;
if (m.type === 'attributes' && m.attributeName === 'class') {
const tid = el.getAttribute?.('data-testid') || '';
if (tid !== 'conversation-view' && tid !== 'agent-input-box' && tid !== 'conversation-row-sidebar' && !el.hasAttribute?.('data-cascade-id') && !el.classList?.contains?.('agy-home')) return true;
}
if (m.type === 'childList' && el.closest('aside,[data-testid="sidebar-split"]>div:first-child,[data-testid="conversation-list-sidebar"],[data-testid="project-header"]')) {
if (!someMutNode(m, (n) => matchTidOrQ(n, SB_TIDS, '[data-testid="conversation-row-sidebar"],[data-testid="status-loading-spinner"],[data-ag-cs-row-running]', b))) return true;
}
if (m.type === 'childList' && el.closest('[data-testid="autoscroll-viewport"]')) {
if (!someMutNode(m, (n) => matchTidOrQ(n, VP_TIDS, '[data-testid="stop-button"],[data-testid="cancel-button"],[data-testid="input-cancel-button"],[data-testid="agent-loading"],[data-testid="thinking-collapsible-trigger"]', b))) return true;
}
}
return false;
};
const onMut = (muts) => {
if (destroyed || (!config.enabled && !config.optimizerEnabled)) return;
if (doc.hidden) { pendingHiddenCheck = true; return; }
const b = { n: 8 };
let sawRootAttr = false;
for (let i = 0; i < muts.length; i++) {
const m = muts[i];
if (m.type === 'attributes' && m.target === doc.documentElement) { sawRootAttr = true; continue; }
if ((m.type === 'childList' || m.type === 'attributes') && !isSuggesterNoise(m, b)) { scheduleMutCheck(); return; }
}
if (sawRootAttr) {
  if (config.enabled) syncOverlayForActiveCascade();
  if (config.optimizerEnabled) syncOptimizerButtons();
}
};
const obsOpts = {
childList: true, subtree: true, attributes: true,
attributeFilter: 'data-cascade-id|data-ag-cs-row-running|data-ag-cs-lang|data-ag-prism-lang|data-ag-pp-open|data-ag-cs-model-menu|hidden|class|data-op-thought-state'.split('|'),
};
if (domBus?.subscribe) mutObserver = { disconnect: domBus.subscribe('suggester-dom', onMut, { doc, win, priority: 'low', observeOptions: obsOpts }) };
else { mutObserver = new win.MutationObserver(onMut); mutObserver.observe(doc.documentElement, obsOpts); }
}
};
const deactivateRuntime = () => {
runtimeActive = false;
clearSettleTimer();
clearTtlTimer();
clearComposerSyncTimer();
clearMutDebounce();
cancelMountRaf();
      isComposing = false;
      suppressUntilMs = 0;
      lastOverlayHost = null; lastOverlaySig = ''; pendingHiddenCheck = false;
      if (mutObserver) {
        try {
          mutObserver.disconnect();
        } catch {}
        mutObserver = null;
      }
      while (listeners.length) {
        const off = listeners.pop();
        try {
          off();
        } catch {}
      }
      for (const [, rid] of inflightByCascade.entries()) {
        void bridge.call('cancel', { requestId: rid }, 2000).catch(() => {});
      }
      inflightByCascade.clear();
      sessionStore.clear();
      runningByCascade.clear();
      sidebarRunningByCascade.clear();
      bgCompletedAtByCascade.clear();
      currentCascadeId = '';
      removeOverlayDom();
      removeOptimizerDom();
      doc.getElementById?.(SUGGESTER_STYLE_ID)?.remove?.();
      doc.documentElement?.removeAttribute?.(SUGGESTER_HTML_ATTR);
    };

    const applyConfig = (nextCfg = {}, nextBackend = null) => {
      if (destroyed) return;
      if (nextCfg && typeof nextCfg === 'object') {
        const nextTtl = Number(nextCfg.ttlMinutes);
        config = {
          enabled: nextCfg.enabled === undefined ? config.enabled : Boolean(nextCfg.enabled),
          optimizerEnabled:
            nextCfg.optimizerEnabled === undefined ? config.optimizerEnabled : Boolean(nextCfg.optimizerEnabled),
          ttlMinutes:
            Number.isFinite(nextTtl) && nextTtl > 0
              ? Math.max(1, Math.min(120, Math.round(nextTtl)))
              : config.ttlMinutes,
        };
      }
      if (nextBackend && typeof nextBackend === 'object') {
        backendMeta = { ...backendMeta, ...nextBackend };
      }
      removeLegacyButtons();
      const de = doc.documentElement;
      if (config.enabled || config.optimizerEnabled) {
        activateRuntime();
        if (config.enabled) {
          ensureStyle();
          if (de) de.setAttribute(SUGGESTER_HTML_ATTR, 'on');
          syncOverlayForActiveCascade();
        } else {
          clearSettleTimer();
          clearTtlTimer();
          removeOverlayDom();
          doc.getElementById?.(SUGGESTER_STYLE_ID)?.remove?.();
          de?.removeAttribute?.(SUGGESTER_HTML_ATTR);
        }
        if (config.optimizerEnabled) {
          ensureOptimizerStyle();
          syncOptimizerButtons();
        } else {
          removeOptimizerDom();
        }
      } else {
        deactivateRuntime();
      }
    };

    const refresh = async () => {
      const res = await bridge.call('get-config', {}, 6000);
      if (!destroyed && res && res.ok) {
        applyConfig(res.config, res.backend);
      }
      return res;
    };

    const sync = () => {
      removeLegacyButtons();
      if (config.enabled) {
        checkAgentStateTransition();
      }
      if (config.optimizerEnabled) {
        syncOptimizerButtons();
      }
      void refresh();
    };

    const destroy = () => {
      if (destroyed) return;
      destroyed = true;
      deactivateRuntime();
      removeLegacyButtons();
      removeOptimizerDom();
      doc.getElementById?.(SUGGESTER_STYLE_ID)?.remove?.();
      doc.getElementById?.(MODEL_DD_STYLE_ID)?.remove?.();
      doc.documentElement?.removeAttribute?.(SUGGESTER_HTML_ATTR);
      bridge.dispose();
    };

    const getDebugState = () => {
      const offered = getOfferedSuggestionForActiveCascade();
      const btnCount = doc.querySelectorAll ? doc.querySelectorAll(`[data-testid="${OPTIMIZE_BTN_TESTID}"]`).length : 0;
      return {
        destroyed,
        active: runtimeActive,
        observerActive: Boolean(mutObserver),
        listenerCount: listeners.length,
        config: { ...config },
        backend: { ...backendMeta },
        currentCascadeId,
        ghostActive: Boolean(offered),
        optimizerButtons: btnCount,
        optimizerLoading: activeOptRequests.size > 0,
        loading: Boolean(currentCascadeId && inflightByCascade.has(currentCascadeId)),
        suggestion: offered ? offered.suggestion : '',
        trackedSessions: sessionStore.size,
      };
    };

    removeLegacyButtons();
    applyConfig(config, null);
    void refresh();

    return {
      sync,
      refresh,
      applyConfig,
      triggerSuggest,
      triggerOptimize: (ed) => triggerOptimizeForEditor(ed || getActiveMainCascade(doc).editor, {}),
      syncOptimizerButtons,
      checkAgentStateTransition,
      acceptCurrentGhost,
      dismissGhost,
      extractConversationTurns: () => {
        const snap = getActiveMainCascade(doc);
        return snap.view ? extractTurnsFromView(snap.view) : [];
      },
      getDebugState,
      destroy,
    };
  }

  G.__agPrismSuggesterFactory = createPromptSuggesterRuntime;
  if (typeof window !== 'undefined' && window) {
    window.__agPrismSuggesterFactory = createPromptSuggesterRuntime;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
