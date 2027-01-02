# Python & Code Runner (SiYuan Note Plugin)

Run **Python** and **15+ programming languages** directly inside SiYuan Note code blocks, with persistent in-place output blocks, CLI arguments, stdin / live Python `input()` dialogs, Matplotlib plot capture, and native Markdown stdout rendering.

## Features

- **Python Deep Support (Desktop + Web/Docker)**
  - **Dual Engine**: Local Python (with custom Conda / venv path support) on Electron Desktop, automatic **Pyodide (WebAssembly)** fallback on Web/Docker with `loadPackagesFromImports` (`numpy`, `pandas`, `matplotlib`, `scipy`, etc.).
  - **Automatic Matplotlib Capture**: Intercepts `plt.show()` and open figures, uploading PNGs to SiYuan `assets/`.
  - **Live Interactive `input()`**: Native SiYuan Dialog with live output preview on Desktop (Send / EOF / Abort, timeout paused while typing) and `window.prompt` on Web.
- **Multi-Language Runner & Custom Commands (v1.4.0)**
  - **Cross-Platform (Desktop + Web/Docker)**: Python (Local / Pyodide) and JavaScript (Node.js on Desktop with automatic Blob Web Worker sandbox fallback on Web/Docker or when Node is absent).
  - **Desktop Toolchains**: TypeScript (`tsx`/`ts-node`/`bun`/`deno`/`node`), Shell (`bash`/`sh`/`zsh`), PowerShell, Batch, C (`gcc`/`clang`), C++ (`g++`/`clang++`), Go (`go run`), Rust (`rustc`), Java (`java` single-file with auto `public class` detection), Ruby, PHP, Lua, Perl, and R.
  - **Custom Language Templates**: Configure arbitrary local compilers/interpreters via JSON in Settings using `{file}`, `{dir}`, `{out}`, `{name}` placeholders.
- **Unified Directives, Markdown Rendering & Shortcut**
  - Supports `#`, `//`, `--`, `::` top-of-block directives (`@args:`, `@stdin:`, `@output: auto|markdown|code`).
  - Native Markdown stdout rendering (`auto` / `markdown` / `code`) for rich headings, lists, and tables.
  - Press `Ctrl + Enter` (`Cmd + Enter` on macOS) inside any supported code block to run or stop.

## Installation

- Install from **SiYuan Marketplace → Plugins** (`siyuan-python-runner`), or copy `dist/` (or extract `package.zip`) into `<YourWorkspace>/data/plugins/siyuan-python-runner/`.

## Build & Test

```bash
python3 scripts/build.py
python3 tests/test_plugin.py
```
