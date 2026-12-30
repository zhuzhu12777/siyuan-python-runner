# Python 代码运行器（思源笔记插件）

在思源笔记的 `python` 代码块中一键运行 Python 代码，支持命令行参数、实时 `input()` 交互输入、Matplotlib 图表自动保存插入，并将运行结果持久写入代码块下方（重跑时原地覆盖更新）。

## 核心特性

- **双引擎自动切换**
  - **桌面客户端（Windows / macOS / Linux）**：默认通过本机 Python（支持 `auto` 自动探测或自定义 Conda / venv 路径）执行，完整支持本机第三方库与本地文件读写。
  - **浏览器 / Docker 版**：自动无缝回退至 **Pyodide (WebAssembly)** 引擎，普通计算脚本在非阻塞 Web Worker 中运行，自动按需加载 `numpy`、`pandas`、`matplotlib`、`scipy` 等预编译包；含实时 `input()` 的脚本自动切换主线程 `window.prompt` 实现逐行交互。
- **命令行参数与交互式输入支持（v1.1.0）**
  - **顶部注释持久化（所见即所得）**：支持在代码块顶部通过合法 Python 注释声明默认参数：
    ```python
    # @args: cmd 101_5188_4000_0000_0000_0007_c883_c061
    # @stdin: resp 0x0200_0010
    # @stdin: ibi 0x0301_1104
    ```
  - **自动检测 `argparse` / `sys.argv`**：首次运行含命令行参数解析且未配置 `# @args:` 的脚本时自动弹出输入框（支持 Shell 引号与转义），默认勾选写回 `# @args:` 注释；留空确认后会写入空 `# @args:` 避免重复打扰。
  - **实时逐行 `input()` 弹窗**：运行到 `input("提示语")` 时即时弹窗（桌面端附带实时输出预览区，支持 **发送 / 结束输入 (EOF) / 中止运行**，等待输入期间暂停超时计时）；若写了 `# @stdin:` 则优先按行喂入，行数用完后自动衔接实时弹窗。
  - **工具栏参数按钮**：点击代码块右上角参数图标随时编辑并保存 `# @args:` 与 `# @stdin:`。
  - **隐私控制**：默认模拟终端回显提示语、输入值与 `args`；可在设置中开启「隐藏输入回显」。
- **结果块持久保存与原地更新**
  - 首次运行在当前代码块正下方插入一个独立结果块，并写入自定义属性 `custom-py-output-for`。
  - 再次运行同一代码块时，自动定位并原地更新该输出块，不会重复堆叠。
- **Matplotlib 图表自动捕获与插入**
  - 无需修改原有绘图代码，自动拦截 `plt.show()` 及未关闭的 Figure，导出高清 PNG 并通过 `/api/asset/upload` 上传至思源 `assets/` 目录。
- **快捷键与安全控制**
  - 在 Python 代码块内按 `Ctrl + Enter`（macOS 为 `Cmd + Enter` / `Ctrl + Enter`）即可运行或停止。

## 安装方法

1. 打开思源笔记工作空间目录下的插件目录：`<你的工作空间>/data/plugins/`。
2. 新建或覆盖文件夹 `siyuan-python-runner`。
3. 将 `dist/` 目录下的全部文件（或直接解压 `package.zip`）放入 `<你的工作空间>/data/plugins/siyuan-python-runner/`。
4. 在思源笔记中打开 **设置 → 集市 → 已下载 → 插件**，刷新或重启思源后启用 **Python 代码运行器**。

## 本地重新构建

无需安装 Node.js，使用 Python 3 即可重新打包与验证：

```bash
python3 scripts/build.py
python3 tests/test_plugin.py
```
