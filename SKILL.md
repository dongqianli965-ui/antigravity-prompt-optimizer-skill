---
name: antigravity-prompt-optimizer
description: Install, configure, inspect, or uninstall an inline prompt optimization and multi-pass reshape button inside the Antigravity composer input box. Supports both Obsidian Prism Channel 11 integration and zero-dependency standalone CDP injection. Use when the user asks to add a prompt optimizer button to Antigravity, refine/reshape prompts inside the input box, troubleshoot the optimizer button, or deploy this feature to another machine.
---

# Antigravity 提示词框内置优化器 (Prompt Optimizer)

为 Antigravity 对话输入框底栏内嵌一枚无感原生的提示词专业化优化与多轮重塑按钮（`28 × 28 px`），全程在输入框内原地替换完成，支持重复点击从不同专业维度再次重塑，并保留完整 `Ctrl + Z` 撤销栈与 `@文件引用`。

## 触发场景与可执行操作

1. **安装 / 启用 / 修复提示词优化按钮**（自动探测 Obsidian Prism 集成模式或独立 CDP 直连模式）：
   ```bash
   node "<SKILL_DIR>/scripts/install.mjs"
   ```
   - 如需强制使用无 Prism 的独立 CDP 后台注入模式，追加 `--standalone`。
   - 脚本会自动完成资产同步、幂等补丁、缓存清理与当前 Antigravity 窗口热重载。

2. **状态自检与端到端冒烟测试**（脱敏输出）：
   ```bash
   node "<SKILL_DIR>/scripts/status.mjs" --test-optimize
   ```
   - 核验 `antigravityDebugPort`、`optimizerEnabled`、`optimizerBackendEngine`（`ai` 或 `local-fallback`）及两轮重塑差异性。

3. **命令行直接优化或重塑任意提示词**：
   ```bash
   node "<SKILL_DIR>/scripts/optimize-cli.mjs" "<用户的原始提示词>" --passes 2 --lang zh-CN
   ```

4. **无损卸载并还原原始文件**：
   ```bash
   node "<SKILL_DIR>/scripts/uninstall.mjs"
   ```

5. **打包分发 Skill 压缩包**：
   ```bash
   node "<SKILL_DIR>/scripts/pack.mjs"
   ```

## 使用与交互说明（向用户汇报要点）

- **内置交互位置**：位于输入框右下角底栏（紧邻语音/发送按钮左侧），空框时保持低透明静默，输入内容后点亮。
- **单次优化与重复重塑**：
  - 第 1 次点击（或 `Alt + P`）：把草稿精炼为目标清晰、约束明确的专业提示词。
  - 重复点击（图标切换为循环星芒）：基于**最初草稿意图**按不同专业范式（高密度单段指令 → 架构与边界契约 → 分步执行蓝图）循环重塑，避免多层改写失真。
  - 生成途中再次点击可立即取消；`Ctrl + Z` 或 `Shift + 点击`（`Alt + Shift + P`）可无损退回上一版。
- **双擎兜底**：优先调用已配置的 OpenAI / Gemini / DeepSeek 兼容模型；当离线或接口不可用时自动降级为内置 8 领域 × 5 范式结构化重塑引擎。

## 参考资料

- 详细架构、DOM 选择器锚点与模型路由规则见 [architecture.md](references/architecture.md)。
- 人类可读安装与操作手册见 [README.md](README.md)。
