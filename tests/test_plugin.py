#!/usr/bin/env python3
"""Automated verification suite for siyuan-python-runner v1.1.0."""

import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import textwrap
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
PACKAGE_ZIP = ROOT / "package.zip"
I3C_DECODER = (
    ROOT / "test_cases" / "i3c_hci_desc_decoder.py"
    if (ROOT / "test_cases" / "i3c_hci_desc_decoder.py").exists()
    else Path("/vol1/1000/AI/Gemini/verilog/mipi_i3c_hci/i3c_hci_desc_decoder.py")
)


def extract_js_string_array_const(js_text: str, const_name: str) -> str:
    """Extract a `const NAME = [ ... ].join("\\n");` string from bundled index.js."""
    pattern = re.compile(
        rf"const\s+{re.escape(const_name)}\s*=\s*(\[[\s\S]*?\])\.join\(\"\\n\"\);",
        re.MULTILINE,
    )
    match = pattern.search(js_text)
    assert match is not None, f"Could not locate {const_name} in dist/index.js"
    lines = json.loads(match.group(1))
    return "\n".join(lines)


def check_js_delimiters_balanced(js_text: str) -> None:
    """Lexer verifying strings, regex literals, comments, and ()/{}/[] balance in dist/index.js."""
    stack = []
    pairs = {")": "(", "}": "{", "]": "["}
    prev_sig = ""
    i = 0
    n = len(js_text)
    while i < n:
        ch = js_text[i]
        nxt = js_text[i + 1] if i + 1 < n else ""
        if ch == "/" and nxt == "/":
            i = js_text.find("\n", i)
            if i == -1:
                break
            i += 1
            continue
        if ch == "/" and nxt == "*":
            end = js_text.find("*/", i + 2)
            assert end != -1, "Unterminated block comment in dist/index.js"
            i = end + 2
            continue
        if ch == "/" and prev_sig in ("", "(", "[", "{", ",", "=", ":", "!", "&", "|", "?", ";", "\n", "return"):
            i += 1
            in_class = False
            while i < n:
                c = js_text[i]
                if c == "\\":
                    i += 2
                    continue
                if c == "[":
                    in_class = True
                elif c == "]":
                    in_class = False
                elif c == "/" and not in_class:
                    i += 1
                    while i < n and js_text[i].isalpha():
                        i += 1
                    break
                i += 1
            else:
                raise AssertionError("Unterminated regex literal in dist/index.js")
            prev_sig = "REGEX"
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            i += 1
            while i < n:
                c = js_text[i]
                if c == "\\":
                    i += 2
                    continue
                if c == quote:
                    i += 1
                    break
                i += 1
            else:
                raise AssertionError(f"Unterminated string literal ({quote}) in dist/index.js")
            prev_sig = "STR"
            continue
        if ch in "({[":
            stack.append(ch)
            prev_sig = ch
        elif ch in ")}]":
            assert stack and stack[-1] == pairs[ch], f"Mismatched {ch} at offset {i}"
            stack.pop()
            prev_sig = ch
        elif not ch.isspace():
            prev_sig = ch
        i += 1
    assert not stack, f"Unclosed delimiters remaining: {stack}"


def create_mock_matplotlib(mock_dir: Path) -> None:
    """Create a tiny synthetic matplotlib package to test plot capture without external deps."""
    pkg = mock_dir / "matplotlib"
    pkg.mkdir(parents=True, exist_ok=True)
    png_b64 = (
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk"
        "+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    (pkg / "__init__.py").write_text(
        textwrap.dedent(
            """
            rcParams = {}
            _backend = None
            def use(name):
                global _backend
                _backend = name
            """
        ),
        encoding="utf-8",
    )
    (pkg / "pyplot.py").write_text(
        textwrap.dedent(
            f"""
            import base64
            _PNG = base64.b64decode({png_b64!r})
            _figs = {{}}

            class _Fig:
                def __init__(self, num):
                    self.num = num
                def savefig(self, target, format='png', dpi=150, **kwargs):
                    if hasattr(target, 'write'):
                        target.write(_PNG)
                    else:
                        with open(target, 'wb') as f:
                            f.write(_PNG)

            def figure(num=None):
                if num is None:
                    num = len(_figs) + 1
                if num not in _figs:
                    _figs[num] = _Fig(num)
                return _figs[num]

            def plot(*args, **kwargs):
                if not _figs:
                    figure(1)

            def get_fignums():
                return list(_figs.keys())

            def close(which=None):
                if which == 'all':
                    _figs.clear()
                elif which in _figs:
                    del _figs[which]

            def show(*args, **kwargs):
                raise RuntimeError("Original plt.show should have been hooked!")
            """
        ),
        encoding="utf-8",
    )


def test_package_structure() -> str:
    required_files = [
        "plugin.json",
        "index.js",
        "index.css",
        "icon.png",
        "preview.png",
        "README.md",
        "CHANGELOG.md",
        "i18n/zh_CN.json",
        "i18n/en_US.json",
    ]
    for rel in required_files:
        p = DIST / rel
        assert p.exists() and p.stat().st_size > 0, f"Missing or empty dist file: {rel}"

    manifest = json.loads((DIST / "plugin.json").read_text(encoding="utf-8"))
    assert manifest["name"] == "siyuan-python-runner"
    assert manifest["version"] == "1.5.4"
    assert "docker" in manifest["backends"] and "windows" in manifest["backends"]
    assert "browser-desktop" in manifest["frontends"] and "desktop" in manifest["frontends"]

    zh = json.loads((DIST / "i18n/zh_CN.json").read_text(encoding="utf-8"))
    en = json.loads((DIST / "i18n/en_US.json").read_text(encoding="utf-8"))
    assert set(zh.keys()) == set(en.keys()), "i18n keys mismatch between zh_CN and en_US"

    for png_name, max_bytes in (("icon.png", 64 * 1024), ("preview.png", 512 * 1024)):
        raw_png = (DIST / png_name).read_bytes()
        assert raw_png[:8] == b"\x89PNG\r\n\x1a\n", f"Invalid PNG header in {png_name}"
        assert len(raw_png) <= max_bytes, f"{png_name} exceeds bazaar size limit ({len(raw_png)} > {max_bytes})"

    assert PACKAGE_ZIP.exists(), "package.zip not found"
    with zipfile.ZipFile(PACKAGE_ZIP, "r") as zf:
        names = set(zf.namelist())
        for rel in required_files:
            assert rel in names, f"{rel} missing from package.zip"

    js_text = (DIST / "index.js").read_text(encoding="utf-8")
    check_js_delimiters_balanced(js_text)
    assert 'hostRequire("siyuan")' in js_text
    for mod in ('"./languages"', '"./params"', '"./dialogs"', '"./engine_js_worker"', '"./engine_generic_local"'):
        assert mod in js_text, f"Missing bundled module {mod}"
    print("[PASS] Package structure, manifest (v1.5.4), i18n, PNG assets, and JS syntax check")
    return js_text


def run_local_harness(
    td_path: Path,
    runner_path: Path,
    code: str,
    *,
    args=None,
    stdin_lines=None,
    has_stdin=False,
    hide_echo=False,
    capture_plots=True,
    extra_pythonpath: Path | None = None,
    live_replies=None,
):
    script_path = td_path / "script.py"
    plot_dir = td_path / "plots"
    config_path = td_path / "_config.json"
    if plot_dir.exists():
        for f in plot_dir.iterdir():
            f.unlink()
    else:
        plot_dir.mkdir()

    token = "__SYPY_TEST_TOKEN__"
    script_path.write_text(code, encoding="utf-8")
    config_path.write_text(
        json.dumps(
            {
                "userScript": str(script_path),
                "plotDir": str(plot_dir),
                "capturePlots": capture_plots,
                "dpi": 120,
                "args": args or [],
                "stdinLines": stdin_lines or [],
                "hasStdinDirective": has_stdin,
                "hideInputEcho": hide_echo,
                "token": token,
            }
        ),
        encoding="utf-8",
    )

    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    if extra_pythonpath is not None:
        env["PYTHONPATH"] = str(extra_pythonpath) + os.pathsep + env.get("PYTHONPATH", "")

    proc = subprocess.Popen(
        [sys.executable, "-u", str(runner_path), str(config_path)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        env=env,
    )

    marker = token + ":INPUT:"
    replies = list(live_replies or [])
    prompts_seen = []
    out_chunks = []

    assert proc.stdout is not None and proc.stdin is not None and proc.stderr is not None
    while True:
        line = proc.stdout.readline()
        if line == "":
            break
        if marker in line:
            idx = line.index(marker)
            if idx > 0:
                out_chunks.append(line[:idx])
            payload = json.loads(line[idx + len(marker) :].strip())
            prompts_seen.append(payload["prompt"])
            reply = replies.pop(0) if replies else {"action": "eof"}
            proc.stdin.write(json.dumps(reply) + "\n")
            proc.stdin.flush()
        else:
            out_chunks.append(line)

    stderr_text = proc.stderr.read()
    rc = proc.wait(timeout=15)
    pngs = sorted(plot_dir.glob("*.png"))
    return rc, "".join(out_chunks), stderr_text, pngs, prompts_seen


def test_local_runner(local_runner_py: str) -> None:
    with tempfile.TemporaryDirectory(prefix="test-sy-local-") as td:
        td_path = Path(td)
        runner_path = td_path / "_runner.py"
        runner_path.write_text(local_runner_py, encoding="utf-8")

        # 1. Basic stdout + Chinese Unicode
        rc, out, err, pngs, _ = run_local_harness(
            td_path, runner_path, 'print("你好，思源笔记！")\nprint(sum(range(1, 101)))'
        )
        assert rc == 0 and err == "" and "你好，思源笔记！" in out and "5050" in out and len(pngs) == 0

        # 2. Filtered traceback on exception
        rc, out, err, _, _ = run_local_harness(td_path, runner_path, "x = 1\ny = 0\nprint(x / y)")
        assert rc == 1 and "ZeroDivisionError" in err and "<siyuan-python>" in err and "_runner.py" not in err

        # 3. sys.argv / argparse injection
        arg_code = textwrap.dedent(
            """
            import argparse
            p = argparse.ArgumentParser()
            p.add_argument("--name", required=True)
            p.add_argument("-n", type=int, default=1)
            a = p.parse_args()
            print(f"{a.name}:{a.n}")
            """
        )
        rc, out, err, _, _ = run_local_harness(
            td_path, runner_path, arg_code, args=["--name", "Alice Smith", "-n", "3"]
        )
        assert rc == 0 and err == "" and "Alice Smith:3" in out

        # 4. Prefilled stdin + overflow to live input + echo vs hide_echo
        io_code = 'a = input("A: ")\nb = input("B: ")\nprint(f"RES={a}+{b}")'
        rc, out, err, _, prompts = run_local_harness(
            td_path,
            runner_path,
            io_code,
            stdin_lines=["first"],
            has_stdin=True,
            hide_echo=False,
            live_replies=[{"action": "value", "value": "second"}],
        )
        assert rc == 0 and prompts == ["B: "]
        assert "A: first" in out and "B: second" in out and "RES=first+second" in out

        rc, out_hidden, _, _, _ = run_local_harness(
            td_path,
            runner_path,
            's = input("Secret: ")\nprint("LEN=", len(s))',
            hide_echo=True,
            live_replies=[{"action": "value", "value": "topsecret"}],
        )
        assert rc == 0 and "topsecret" not in out_hidden and "LEN= 9" in out_hidden

        # 5. Abort action exits 130 cleanly without traceback
        rc, _, err, _, _ = run_local_harness(
            td_path,
            runner_path,
            'x = input("Ask: ")\nprint(x)',
            live_replies=[{"action": "abort"}],
        )
        assert rc == 130 and err == ""

        # 6. Matplotlib multi-figure capture
        mock_dir = td_path / "mock_pkgs"
        create_mock_matplotlib(mock_dir)
        plot_code = textwrap.dedent(
            """
            import matplotlib.pyplot as plt
            plt.plot([1, 2, 3], [1, 4, 9])
            plt.show()
            plt.figure(2)
            plt.plot([1, 2], [2, 1])
            print("plotted two figures")
            """
        )
        rc, out, err, pngs, _ = run_local_harness(
            td_path, runner_path, plot_code, extra_pythonpath=mock_dir
        )
        assert rc == 0 and "plotted two figures" in out and len(pngs) == 2

        # 7. REAL i3c_hci_desc_decoder.py in ALL 3 MODES!
        if I3C_DECODER.exists():
            i3c_code = I3C_DECODER.read_text(encoding="utf-8")

            # 7a. CLI args mode
            rc, out, err, _, prompts = run_local_harness(
                td_path,
                runner_path,
                i3c_code,
                args=["cmd", "101_5188_4000_0000_0000_0007_c883_c061"],
            )
            assert rc == 0, f"i3c CLI failed: {err}"
            assert prompts == [] and "CMD_ATTR" in out and "Transfer Descriptor" in out

            # 7b. # @stdin batch mode (isatty == False -> reads lines & exits cleanly)
            rc, out, err, _, prompts = run_local_harness(
                td_path,
                runner_path,
                i3c_code,
                stdin_lines=["resp 0x0200_0010", "ibi 0x0301_1104"],
                has_stdin=True,
            )
            assert rc == 0, f"i3c stdin batch failed: {err}"
            assert prompts == []
            assert "Response Descriptor" in out and "IBI Status Descriptor" in out

            # 7c. Interactive REPL mode (isatty == True -> live i3c-hci> prompt -> decode -> EOF exit)
            rc, out, err, _, prompts = run_local_harness(
                td_path,
                runner_path,
                i3c_code,
                live_replies=[
                    {"action": "value", "value": "resp 0x5200_0004"},
                    {"action": "eof"},
                ],
            )
            assert rc == 0, f"i3c REPL failed: {err}"
            assert len(prompts) == 2 and "i3c-hci>" in prompts[0]
            assert "MIPI I3C HCI v1.0 Section 8 数据结构解析器 (交互模式)" in out
            assert "Response Descriptor" in out

    print("[PASS] Local Python runner (args, stdin, live REPL protocol, hideEcho, matplotlib, real i3c_hci_desc_decoder.py)")


def test_pyodide_runner(pyodide_runner_py: str) -> None:
    ns = {}
    exec(compile(pyodide_runner_py, "<pyodide-runner>", "exec"), ns, ns)
    run_code = ns["_sy_run_code"]

    # 1. Basic stdout
    res = json.loads(run_code('print("Pyodide 中文 OK", 6 * 7)', json.dumps({"capturePlots": True})))
    assert res["exitCode"] == 0 and "Pyodide 中文 OK 42" in res["stdout"] and res["stderr"] == ""

    # 2. Live prompt bridge + abort
    prompts = []
    replies = [json.dumps({"action": "value", "value": "Bob"}), json.dumps({"action": "abort"})]

    def fake_prompt(prompt_text, stdout_so_far):
        prompts.append((prompt_text, stdout_so_far))
        return replies.pop(0)

    res = json.loads(
        run_code(
            'n = input("Name: ")\nprint("Hi", n)\ninput("Next: ")',
            json.dumps({"capturePlots": False}),
            fake_prompt,
        )
    )
    assert res["aborted"] is True and res["exitCode"] == 130
    assert "Hi Bob" in res["stdout"] and len(prompts) == 2 and "Hi Bob" in prompts[1][1]

    # 3. REAL i3c_hci_desc_decoder.py on Pyodide runner (CLI args + stdin batch + live REPL!)
    if I3C_DECODER.exists():
        i3c_code = I3C_DECODER.read_text(encoding="utf-8")

        # 3a. CLI args
        res = json.loads(
            run_code(
                i3c_code,
                json.dumps({"args": ["dat", "0x0008_9030", "0x0000_0000"], "capturePlots": False}),
            )
        )
        assert res["exitCode"] == 0, res["stderr"]
        assert "Device Address Table" in res["stdout"]

        # 3b. # @stdin batch
        res = json.loads(
            run_code(
                i3c_code,
                json.dumps(
                    {
                        "stdinLines": ["resp 0x0200_0010"],
                        "hasStdinDirective": True,
                        "capturePlots": False,
                    }
                ),
            )
        )
        assert res["exitCode"] == 0, res["stderr"]
        assert "Response Descriptor" in res["stdout"]

        # 3c. Interactive REPL via live prompt bridge
        repl_replies = [
            json.dumps({"action": "value", "value": "ibi 0x0301_1104"}),
            json.dumps({"action": "value", "value": "q"}),
        ]
        res = json.loads(
            run_code(
                i3c_code,
                json.dumps({"capturePlots": False}),
                lambda p, s: repl_replies.pop(0),
            )
        )
        assert res["exitCode"] == 0, res["stderr"]
        assert "交互模式" in res["stdout"] and "IBI Status Descriptor" in res["stdout"]

    # 4. Matplotlib capture with mock package
    with tempfile.TemporaryDirectory(prefix="test-sy-pyodide-") as td:
        mock_dir = Path(td)
        create_mock_matplotlib(mock_dir)
        old_path = list(sys.path)
        old_mods = {k: v for k, v in sys.modules.items() if k == "matplotlib" or k.startswith("matplotlib.")}
        for k in list(old_mods.keys()):
            del sys.modules[k]
        sys.path.insert(0, str(mock_dir))
        try:
            plot_code = textwrap.dedent(
                """
                import matplotlib.pyplot as plt
                plt.plot([0, 1], [0, 1])
                plt.show()
                plt.figure(2)
                plt.plot([1, 0], [0, 1])
                print("wasm plot ok")
                """
            )
            res = json.loads(run_code(plot_code, json.dumps({"capturePlots": True, "dpi": 120})))
            assert res["exitCode"] == 0 and len(res["images"]) == 2
            for b64 in res["images"]:
                assert base64.b64decode(b64)[:8] == b"\x89PNG\r\n\x1a\n"
        finally:
            sys.path[:] = old_path
            for k in [m for m in list(sys.modules.keys()) if m == "matplotlib" or m.startswith("matplotlib.")]:
                del sys.modules[k]
            sys.modules.update(old_mods)

    print("[PASS] Pyodide runner (args, stdin, live REPL bridge, abort, matplotlib, real i3c_hci_desc_decoder.py)")


def main() -> None:
    js_text = test_package_structure()
    local_runner_py = extract_js_string_array_const(js_text, "LOCAL_RUNNER_PY")
    pyodide_runner_py = extract_js_string_array_const(js_text, "PYODIDE_RUNNER_PY")
    test_local_runner(local_runner_py)
    test_pyodide_runner(pyodide_runner_py)
    print("ALL TESTS PASSED!")


if __name__ == "__main__":
    main()
