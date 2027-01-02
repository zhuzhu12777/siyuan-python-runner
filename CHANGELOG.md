# 更新日志

## [v1.5.3] - 2027-01-02

### 视觉资源与文档完善
- 全新重绘思源集市封面预览图 `preview.png`（`1024×576` RGB PNG）与抗锯齿透明圆角图标 `icon.png`（`160×160` RGBA PNG）。
- 更新 `scripts/build.py` 保留自定义图片资源，并在 `tests/test_plugin.py` 中新增思源集市图片体积上限校验。
- 更新 `README.md` 结尾寄语。

## [v1.5.0] - 2027-01-02

### 网页 / Docker 端专项修复与体验优化
- **修复 Pyodide Matplotlib 中文乱码与字形缺失警告**：在网页 / Docker 端运行含中文的 Matplotlib 绘图代码时，自动按需拉取并缓存 `NotoSansSC-Regular.otf` 字体至 Pyodide 虚拟文件系统并注册给 `matplotlib.font_manager`（支持在设置页自定义字体 URL 或留空关闭），同时关闭 `axes.unicode_minus` 避免负号乱码；下载依赖包与字体期间不扣减脚本执行超时计时。
- **修复 JS 沙箱（Worker）未等待异步定时器提前退出的问题**：在沙箱内追踪活跃的 `setTimeout` / `clearTimeout` 与微任务队列，使 `async function main();` 等未显式 `await` 的异步脚本能够像 Node.js 一样完整输出后再结束。

### 文档与元信息统一中文化
- `README.md`、`plugin.json` 默认名称与简介（About）统一使用简体中文，移除冗余的 `README_zh_CN.md`。
- 新增中文更新日志 `CHANGELOG.md`，并更新 GitHub Actions 自动发版工作流优先提取中文更新说明。

## [v1.4.0] - 2027-01-02

### 多语言代码运行支持
- **全平台跨端（桌面端 + 浏览器/Docker）**：
  - **Python**：保持桌面本机 Python + 网页 Pyodide (WASM) 双引擎、Matplotlib 自动嵌图及实时交互 `input()`。
  - **JavaScript**：桌面端优先本机 Node.js，未安装 Node 或在浏览器/Docker 端自动回退至内置 **Blob Web Worker 沙箱**。
- **桌面端内置 15+ 种语言**：
  - 支持 TypeScript、Shell（`bash` / `sh` / `zsh`，Windows 自动探测 Git Bash）、PowerShell、Batch、C、C++、Go、Rust、Java（自动识别 `public class`）、Ruby、PHP、Lua、Perl、R。
- **自定义语言命令模板**：
  - 设置页新增「自定义语言运行命令（JSON 数组）」，支持 `{file}` / `{dir}` / `{out}` / `{name}` 占位符，可自由扩展任意本机编译或解释型语言。
- **跨语言统一指令与设置**：
  - 支持 `#`、`//`、`--`、`::` 注释前缀的 `@args:` / `@stdin:` / `@output:` 指令，自动保留 shebang 与 PHP `<?php` 首行。
  - 新增启用多语言总开关与禁用指定语言列表。

### Windows 平台专项稳定性增强
- 完善 Windows 可执行文件解析：优先匹配 `.exe` / `.com`，对 `.cmd` / `.bat` 垫片改由 `cmd.exe /d /c` 启动，避免 `spawn ENOENT`。
- 修复 Windows 下注入 `LANG=C.UTF-8` 导致的 Perl locale 警告。
- Windows `*-windows-gnu` 目标调用 `rustc` 时自动附加 `-C link-self-contained=yes`，避免与系统 PATH 中的 UCRT GCC 混链导致 `0xC0000005` 崩溃。
- 补齐静默非零退出码及常见 Windows NTSTATUS 异常诊断，并增加刚编译 `.exe` 的防杀软锁文件重试机制。

## [v1.2.0] - 2026-12-30

### 新增特性与修复
- 新增标准输出（`stdout`）原生 Markdown 渲染选项（支持全局设置与单块 `# @output: auto|markdown|code` 覆盖），可直接渲染标题、列表与 Markdown 表格。
- 重构输出块写入流程为「单容器引用块 + `/api/block/appendBlock` 子块追加」，彻底修复思源 Lute 解析器遇到空行拆块及重复输出块的问题。
- 内部 API 探测改用原生 `fetch`，消除右上角多余的 `block not found` 弹窗提示。
- 新增交互模式实时刷新机制，REPL 每执行一条指令后即时更新下方结果块。
- 快捷键调整为 `Ctrl + Enter`（macOS 支持 `Cmd + Enter` / `Ctrl + Enter`）。

## [v1.1.0] - 2026-12-30

### 命令行参数与实时交互输入
- 新增顶部 `# @args:` 与 `# @stdin:` 注释指令解析与代码块参数配置面板。
- 自动检测 `argparse` / `sys.argv` 脚本，首次无参数时弹窗提示填写并可选写回顶部注释。
- 支持实时逐行 `input()` 弹窗（桌面端带实时输出预览、发送 / EOF / 中止及超时暂停；网页端自动切换主线程 `window.prompt`），并智能模拟 `sys.stdin.isatty()`。
- 设置页新增「隐藏输入回显」隐私开关。

## [v1.0.0] - 2026-12-30

### 首个版本发布
- 实现思源笔记 Python 代码块一键运行，桌面端调用本机 Python，浏览器/Docker 端自动回退 Pyodide (WASM) 并按需加载 `numpy` / `pandas` / `matplotlib` 等科学计算包。
- 支持自动拦截 Matplotlib 图表并上传至思源 `assets/` 目录嵌入输出块。
- 支持运行结果持久化写入代码块下方并在重跑时原地覆盖更新。
