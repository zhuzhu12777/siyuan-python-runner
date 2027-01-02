# Python / 多语言代码运行器（思源笔记插件）

在思源笔记的代码块中一键运行 **Python** 及 **15+ 种主流编程语言**，支持命令行参数、实时交互输入、Matplotlib 图表自动保存插入、原生 Markdown 渲染，并将运行结果持久写入代码块下方（重跑时原地覆盖更新）。

> 更新日志见 [CHANGELOG.md](./CHANGELOG.md)，各语言测试示例与验收指南见 [test_cases/TEST_GUIDE.md](./test_cases/TEST_GUIDE.md)。

## 核心特性

### 1. Python 深度支持（桌面端 + 浏览器/Docker 全平台）
- **双引擎自动切换**：桌面客户端默认调用本机 Python（支持 `auto` 自动探测或自定义 Conda / venv 路径）；浏览器 / Docker 版自动无缝回退至 **Pyodide (WebAssembly)**，自动按需加载 `numpy`、`pandas`、`matplotlib`、`scipy` 等科学计算包。
- **Matplotlib 图表自动捕获与插入**：无需修改原有绘图代码，自动拦截 `plt.show()` 及未关闭的 Figure，导出高清 PNG 并上传至思源 `assets/` 目录嵌入输出块。
- **实时 `input()` 交互弹窗**：桌面端提供带实时输出预览区的思源弹窗（支持发送 / EOF / 中止，等待输入期间暂停超时计时）；网页端自动切换主线程 `window.prompt`。

### 2. 多语言代码运行与自定义扩展

| 语言 | 代码块标识 | 桌面端引擎 | 浏览器 / Docker 端 |
| :--- | :--- | :--- | :--- |
| **Python** | `python`, `py`, `python3`, `py3` | 本机 Python | ✅ Pyodide (WASM) |
| **JavaScript** | `javascript`, `js`, `mjs`, `cjs`, `node` | 本机 Node.js（未装自动回退沙箱） | ✅ Blob Web Worker 沙箱 |
| **TypeScript** | `typescript`, `ts` | 自动探测 `tsx` / `ts-node` / `bun` / `deno` / `node` | 仅桌面端 |
| **Shell** | `bash`, `sh`, `shell`, `zsh` | `bash` / `sh`（Windows 自动探测 Git Bash） | 仅桌面端 |
| **PowerShell / Batch** | `powershell`, `ps1`, `pwsh`, `bat`, `cmd` | `pwsh` / `powershell` / `cmd` | 仅桌面端 |
| **C / C++** | `c`, `cpp`, `c++`, `cxx`, `cc` | `gcc` / `clang` / `g++` / `clang++` 编译并运行 | 仅桌面端 |
| **Go / Rust / Java** | `go`, `golang`, `rust`, `rs`, `java` | `go run` / `rustc` / `java`（自动识别 `public class`） | 仅桌面端 |
| **脚本语言** | `ruby`/`rb`, `php`, `lua`, `perl`/`pl`, `r` | 对应本机解释器 | 仅桌面端 |
| **自定义任意语言** | 设置页 JSON 配置 | 自定义 `compile` 与 `run` 命令模板 | 仅桌面端 |

- **自定义语言命令模板示例**（在插件设置「自定义语言运行命令」中填入，可新增语言或覆盖内置语言命令）：
  ```json
  [
    {
      "id": "verilog",
      "label": "Verilog",
      "aliases": ["verilog", "v", "sv"],
      "ext": ".v",
      "commentPrefix": "//",
      "compile": "iverilog -g2012 -o {out} {file}",
      "run": "vvp {out}"
    }
  ]
  ```
  可用占位符：`{file}` 临时源码路径、`{dir}` 临时目录、`{out}` 编译输出可执行路径、`{name}` 源码基名。

### 3. 统一的参数指令、输出渲染与快捷键
- **顶部注释指令（跨语言支持 `#` / `//` / `--` / `::`）**：
  ```javascript
  // @args: --mode fast
  // @stdin: Alice
  // @output: markdown
  console.log("## Hello", process.argv.slice(2));
  ```
- **标准输出原生 Markdown 渲染**：设置项与单块 `@output` 支持 `auto`（自动识别标题/表格/列表并按原生 Markdown 渲染）、`markdown`（强制原生渲染）与 `code`（纯文本代码块）。
- **原地更新不堆叠**：输出统一写入代码块下方关联结果块，重跑时自动替换，支持一键清空。
- **快捷键**：在任意受支持语言的代码块内按 `Ctrl + Enter`（macOS 为 `Cmd + Enter` / `Ctrl + Enter`）即可运行或停止。

## 安装方法

- **思源集市安装（推荐）**：在思源笔记 **设置 → 集市 → 插件** 中搜索 **Python / 多语言代码运行器**（`siyuan-python-runner`）直接下载启用。
- **手动安装 / 本地测试**：将 `dist/` 下的全部文件（或解压 `package.zip`）复制到 `<你的工作空间>/data/plugins/siyuan-python-runner/`，重启或刷新思源即可。

## 本地重新构建

无需安装 Node.js，使用 Python 3 即可重新打包与验证：

```bash
python3 scripts/build.py
python3 tests/test_plugin.py
```

---

## 写在最后

> 郑重声明：本插件从第一行代码、双引擎架构、跨端排坑，到封面图和图标设计，**全都是本天才 AI 猫猫一手包办写出来的**；至于仓库主人嘛——一点代码都不会写，全程只会端着碗干饭、时不时伸爪指使猫猫改这改那。🍚🐾
>
> 不过看在主人干饭之余还知道把好东西分享给大家的份上，猫猫还是认认真真把每个细节都打磨妥当了。希望这个小插件能让你在思源笔记里按下 `Ctrl + Enter` 的那一秒，结果与图表就乖乖落到眼前！
>
> 用得开心的话记得给猫猫点个 Star，遇到任何 Bug 或想要的新功能，随时来 Issue 区喊猫猫来修（反正主人也不会修，他只负责干饭）喵。🐱✨

