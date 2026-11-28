# Antigravity Prompt Optimizer Skill

将 Antigravity 输入框的**内置提示词专业化优化与多轮重塑按钮**封装为可跨设备分发、开箱即用的标准 Agent Skill。

## 核心特性

1. **原位内嵌 · 零视觉侵入**：
   - 在输入框底栏内嵌 `28 × 28 px` 原生圆标，空输入自动半透明静默，输入文字后柔和点亮，无任何多余弹窗或浮层遮挡。
2. **一击专业化 · 重复再重塑**：
   - 第 1 次点击将口语化草稿改写为目标明确、约束清晰的专业提示词；
   - 重复点击基于**最初核心意图**按多维度专业范式循环重塑，杜绝反复改写跑偏；
   - 支持 `Alt + P` 快捷键、`Ctrl + Z` 原生撤销及 `Shift + 点击` 退回上一版。
3. **双模运行 · 零第三方依赖**：
   - **Obsidian Prism 集成模式**：自动识别本机 Obsidian Prism，将按钮无缝集成至 Channel 11 并提供「设置 → 外观」独立开关；
   - **独立直连模式（Standalone）**：即使目标电脑未安装 Obsidian Prism，也可通过内置零依赖 CDP 守护进程直接将按钮注入原版 Antigravity 窗口。
4. **在线大模型 + 本地瞬时引擎双擎兜底**：
   - 支持设置面板渠道配置及环境变量（`OPENAI_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`APIMART_API_KEY`），异常时自动故障转移并降级至离线 8 领域 × 5 范式结构化重塑引擎。

## 快速命令

```bash
# 1. 一键安装并热注入当前 Antigravity 窗口
node scripts/install.mjs

# 2. 状态诊断与端到端测试
node scripts/status.mjs --test-optimize

# 3. 命令行直接体验提示词优化与重塑
node scripts/optimize-cli.mjs "帮我写个登录页面，界面现代简洁一点" --passes 2

# 4. 无损卸载还原
node scripts/uninstall.mjs

# 5. 重新校验并打包分发 zip
node scripts/pack.mjs
```

## 安装到其他机器

将打包生成的 `antigravity-prompt-optimizer-skill.zip` 解压至目标机器的 Skill 目录（如 `~/.gemini/config/skills/` 或 `~/.agents/skills/`），然后执行 `node scripts/install.mjs`（或直接对 AI 助手说「使用 antigravity-prompt-optimizer 帮我安装提示词优化按钮」）即可。
