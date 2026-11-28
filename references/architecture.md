# 技术架构与实现细节

## 1. 目录结构

```text
antigravity-prompt-optimizer/
├── SKILL.md                                        # Agent Skill 主契约
├── README.md                                       # 使用说明
├── references/architecture.md                      # 架构参考
├── assets/vendor/
│   ├── prompt-suggester/
│   │   ├── suggester-client.js                     # 输入框按钮、Lexical 原位替换与状态机
│   │   ├── suggester-service.mjs                   # 提示词优化指令、多路容错与本地引擎
│   │   └── suggester-settings-ui.js                # 设置面板开关与 9 语国际化
│   └── thought-translator/
│       └── translator-service.mjs                  # 无 Prism 时的独立零依赖 HTTP 兼容垫片
└── scripts/
    ├── core.mjs                                    # 共享核心工具与轻量 RFC6455 CDP 客户端
    ├── install.mjs                                 # 双模一键安装与热重载
    ├── uninstall.mjs                               # 无损备份还原与清理
    ├── status.mjs                                  # 状态自检与脱敏冒烟检测
    ├── optimize-cli.mjs                            # 终端优化重塑测试工具
    ├── standalone-daemon.mjs                       # 独立模式 CDP 后台注入服务
    └── pack.mjs                                    # 跨平台校验与标准 ZIP 打包
```

## 2. 输入框原位替换策略（Lexical 兼容）

为保证在 Antigravity 基于 Lexical 的富文本编辑器中替换多行文本后不破坏 React 状态和原生撤销栈（`Ctrl + Z`），`replaceComposerText` 依次采用三层通道：
1. **通道 1（首选）**：全选当前编辑器选区后派发携带 `DataTransfer('text/plain')` 的合成 `ClipboardEvent('paste')`，由 Lexical 原生解析段落与换行符并自动压入单步 Undo 历史；
2. **通道 2**：回退至 `document.execCommand('insertText', false, clean)`；
3. **通道 3**：通过 Lexical 内部 `CONTROLLED_TEXT_INSERTION_COMMAND` 或受控 `InputEvent` 写入。

此外，提取原始内容时对原始 `@文件引用` 与 `/斜杠指令` 做守护校验，防止大模型改写遗漏。

## 3. 多轮重塑防漂移状态机

每个输入框实例通过 `WeakMap` 独立维护状态：`{ seedText, lastOutput, iteration, variants, undoStack, loading, reqId }`。
- 首次点击记录原始 `seedText`，`iteration = 1`；
- 当输入框文本与 `lastOutput` 一致时再次点击，保持 `seedText` 不变并将 `iteration` 递增，同时将历史版本摘要传给系统提示词的 `PREVIOUS VERSIONS TO AVOID REPEATING` 区块，切换表达范式；
- 若用户手动修改或清空输入框，状态机自动重置，避免旧上下文污染新提示词。

## 4. 安全边界

- 所有 CDP 绑定严格限制于主工作区页面；
- 错误消息与日志均经过密钥正则与显式 Key 脱敏处理；
- Prism 补丁仅修改幂等锚点并在首次修改前完整备份原始文件，保证 `uninstall.mjs` 100% 可逆还原。
