# SiYuan Python Runner

Run Python code blocks directly inside SiYuan Note with dual-engine execution, CLI arguments (`# @args:`), live `input()` prompts / `# @stdin:` support, persistent in-place output block updates, and automatic Matplotlib plot capture.

## Features

- **Dual Execution Engine**
  - **Electron Desktop (Windows / macOS / Linux)**: Uses your local Python / Conda / venv interpreter via `child_process`.
  - **Web / Docker**: Automatically falls back to **Pyodide (WebAssembly)** in a non-blocking Blob Web Worker (auto-loading `numpy`, `pandas`, `matplotlib`, `scipy`, etc.), seamlessly routing interactive `input()` scripts to main-thread `window.prompt`.
- **CLI Arguments & Interactive `input()` (v1.1.0)**
  - **Top-of-block comment directives**: Persist `# @args: ...` (shell-style quoting) and `# @stdin: ...` (one line per directive) as valid Python comments.
  - **Auto-detect `argparse` / `sys.argv`**: Prompts once when no `# @args:` directive is present; blank confirmation writes `# @args:` to avoid repeated prompts.
  - **Live `input()` popups**: Prompts on demand with the actual prompt text (Desktop dialog includes a live scrolling output preview plus **Send / EOF / Abort** actions and pauses timeout while waiting).
  - **Toolbar Params button & Privacy toggle**: Edit `# @args:` / `# @stdin:` anytime from the code block toolbar; optionally enable **Hide Input Echo** in Settings.
- **In-Place Persistent Output Blocks & Matplotlib Capture**
  - Inserts a linked output block below the code block (`custom-py-output-for`) and updates it in place on re-run.
  - Automatically intercepts `plt.show()` and open figures, uploading PNGs to SiYuan `assets/`.
- **Keyboard Shortcut**
  - Press `Ctrl + Enter` (`Cmd + Enter` on macOS) inside any Python code block to run or stop.

## Installation

1. Copy all files from `dist/` (or extract `package.zip`) into `<YourWorkspace>/data/plugins/siyuan-python-runner/`.
2. Restart or reload SiYuan Note, then enable **Python Runner** in **Settings → Marketplace → Downloaded → Plugins**.

## Build & Test

```bash
python3 scripts/build.py
python3 tests/test_plugin.py
```
