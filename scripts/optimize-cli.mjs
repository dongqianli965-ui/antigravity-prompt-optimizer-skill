// 命令行提示词优化与多轮重塑工具：支持直接在终端测试优化质量与连续重塑差异
import { loadOptimizerServices } from './core.mjs';

function parseArgs(argv) {
  const positional = [];
  let passes = 1;
  let lang = 'zh-CN';
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--passes' || a === '--pass' || a === '-n') {
      passes = Math.max(1, Math.min(8, Number(argv[++i]) || 1));
    } else if (a === '--lang' || a === '-l') {
      lang = String(argv[++i] || 'zh-CN');
    } else if (a === '--json') {
      json = true;
    } else {
      positional.push(a);
    }
  }
  return { text: positional.join(' ').trim(), passes, lang, json };
}

async function main() {
  const { text, passes, lang, json } = parseArgs(process.argv.slice(2));
  if (!text) {
    console.error('用法: node scripts/optimize-cli.mjs "<原始提示词>" [--passes 2] [--lang zh-CN] [--json]');
    process.exit(1);
  }

  const { translator, suggester } = await loadOptimizerServices();
  const variants = [];
  const results = [];
  try {
    for (let i = 1; i <= passes; i++) {
      const res = await suggester.handleAction('optimize', {
        seedText: text,
        iteration: i,
        previousVariants: variants.slice(-3),
        lang,
      });
      if (res?.ok && res?.optimized) {
        variants.push(res.optimized);
      }
      results.push({
        pass: i,
        ok: Boolean(res?.ok),
        engine: res?.engine || '',
        model: res?.model || '',
        optimized: res?.optimized || '',
      });
    }
  } finally {
    suggester.dispose();
    translator.dispose();
  }

  if (json) {
    console.log(JSON.stringify({ seed: text, results }, null, 2));
    return;
  }

  for (const item of results) {
    console.log(`=== 第 ${item.pass} 轮${item.pass === 1 ? '优化' : '重塑'} [${item.engine}${item.model ? ` · ${item.model}` : ''}] ===`);
    console.log(item.optimized);
    console.log('');
  }
}

main().catch((err) => {
  console.error(err?.stack || err);
  process.exit(1);
});
