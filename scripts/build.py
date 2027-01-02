#!/usr/bin/env python3
"""Build, bundle, and package siyuan-python-runner without external dependencies."""

import json
import os
import shutil
import struct
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT / "src"
DIST_DIR = ROOT / "dist"
PACKAGE_ZIP = ROOT / "package.zip"

MODULE_ORDER = [
    "./constants",
    "./languages",
    "./params",
    "./dialogs",
    "./wrapper_py",
    "./engine_local",
    "./engine_pyodide",
    "./engine_js_worker",
    "./engine_generic_local",
    "./siyuan_api",
    "./settings",
    "./ui",
    "./main",
]


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def _write_png(path: Path, width: int, height: int, rgba_rows: list[bytes]) -> None:
    raw = b"".join(b"\x00" + row for row in rgba_rows)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", zlib.compress(raw, level=9))
        + _png_chunk(b"IEND", b"")
    )
    path.write_bytes(png)


def generate_icon_png(path: Path, size: int = 160) -> None:
    """Generate a crisp rounded-square Python + Play icon (160x160 RGBA PNG)."""
    rows: list[bytes] = []
    radius = size * 0.22
    cx, cy = size / 2.0, size / 2.0

    for y in range(size):
        row = bytearray(size * 4)
        for x in range(size):
            # Rounded rectangle SDF
            dx = max(abs(x - cx) - (size / 2.0 - radius), 0.0)
            dy = max(abs(y - cy) - (size / 2.0 - radius), 0.0)
            dist = (dx * dx + dy * dy) ** 0.5
            if dist > radius:
                continue

            # Diagonal Python-inspired blue -> deep indigo gradient
            t = (x + y) / (2.0 * size)
            r = int(43 * (1 - t) + 27 * t)
            g = int(112 * (1 - t) + 63 * t)
            b = int(186 * (1 - t) + 128 * t)
            a = 255

            # Yellow accent bar at bottom-right corner
            if (x - size * 0.72) ** 2 + (y - size * 0.72) ** 2 < (size * 0.24) ** 2:
                r, g, b = 255, 212, 59

            # Crisp white play triangle centered slightly left
            nx = (x - size * 0.36) / (size * 0.34)
            ny = (y - cy) / (size * 0.30)
            if 0.0 <= nx <= 1.0 and abs(ny) <= (1.0 - nx) * 0.85:
                r, g, b = 255, 255, 255

            off = x * 4
            row[off : off + 4] = bytes((r, g, b, a))
        rows.append(bytes(row))
    _write_png(path, size, size, rows)


def generate_preview_png(path: Path, width: int = 640, height: int = 400) -> None:
    """Generate a clean card-style preview banner PNG."""
    rows: list[bytes] = []
    for y in range(height):
        row = bytearray(width * 4)
        for x in range(width):
            # Subtle slate background
            r, g, b = 24, 30, 42
            # Editor card
            if 48 <= x < width - 48 and 44 <= y < height - 44:
                r, g, b = 35, 43, 59
                # Top code block area
                if 72 <= x < width - 72 and 72 <= y < 200:
                    r, g, b = 22, 27, 38
                    # Green run pill in top-right of code block
                    if width - 160 <= x < width - 90 and 86 <= y < 112:
                        r, g, b = 66, 133, 244
                    # Simulated code lines
                    elif 96 <= x < 310 and 126 <= y < 138:
                        r, g, b = 128, 203, 196
                    elif 96 <= x < 420 and 152 <= y < 164:
                        r, g, b = 255, 212, 59
                # Linked output block below with blue left accent bar
                elif 72 <= x < width - 72 and 220 <= y < 332:
                    if x < 80:
                        r, g, b = 66, 133, 244
                    else:
                        r, g, b = 28, 36, 50
                        if 98 <= x < 280 and 240 <= y < 252:
                            r, g, b = 129, 199, 132
                        elif 98 <= x < 450 and 272 <= y < 284:
                            r, g, b = 200, 210, 224
                        elif 98 <= x < 360 and 298 <= y < 310:
                            r, g, b = 200, 210, 224
            off = x * 4
            row[off : off + 4] = bytes((r, g, b, 255))
        rows.append(bytes(row))
    _write_png(path, width, height, rows)


def bundle_js() -> str:
    parts = [
        "/* siyuan-python-runner - Built by scripts/build.py */",
        "(function (hostRequire, hostModule, hostExports) {",
        '  "use strict";',
        "  var __modules = {};",
        "",
    ]

    for mod_id in MODULE_ORDER:
        rel_name = mod_id[2:] + ".js"
        file_path = SRC_DIR / rel_name
        if not file_path.exists():
            raise FileNotFoundError(f"Missing source module: {file_path}")
        source = file_path.read_text(encoding="utf-8")
        parts.append(f"  __modules[{json.dumps(mod_id)}] = function (require, module, exports) {{")
        for line in source.splitlines():
            parts.append("    " + line if line else "")
        parts.append("  };")
        parts.append("")

    parts.extend(
        [
            "  var __cache = Object.create(null);",
            "  function __require(id) {",
            '    if (id === "siyuan") {',
            '      return hostRequire("siyuan");',
            "    }",
            "    if (__cache[id]) {",
            "      return __cache[id].exports;",
            "    }",
            "    var factory = __modules[id];",
            "    if (!factory) {",
            "      return hostRequire(id);",
            "    }",
            "    var mod = { exports: {} };",
            "    __cache[id] = mod;",
            "    factory(__require, mod, mod.exports);",
            "    return mod.exports;",
            "  }",
            '  hostModule.exports = __require("./main");',
            "})(require, module, exports);",
            "",
        ]
    )
    return "\n".join(parts)


def build() -> None:
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Bundle index.js
    bundled = bundle_js()
    (DIST_DIR / "index.js").write_text(bundled, encoding="utf-8")

    # 2. Copy CSS, manifest, i18n, and READMEs
    shutil.copy2(SRC_DIR / "index.css", DIST_DIR / "index.css")
    shutil.copy2(ROOT / "plugin.json", DIST_DIR / "plugin.json")
    shutil.copytree(ROOT / "i18n", DIST_DIR / "i18n")
    for doc in ("README.md", "CHANGELOG.md", "LICENSE"):
        src_doc = ROOT / doc
        if src_doc.exists():
            shutil.copy2(src_doc, DIST_DIR / doc)

    # 3. Preserve custom icon.png / preview.png at repo root; generate fallback only if absent
    root_icon = ROOT / "icon.png"
    if not root_icon.exists():
        generate_icon_png(root_icon, size=160)
    shutil.copy2(root_icon, DIST_DIR / "icon.png")

    root_preview = ROOT / "preview.png"
    if not root_preview.exists():
        generate_preview_png(root_preview, width=640, height=400)
    shutil.copy2(root_preview, DIST_DIR / "preview.png")

    # 4. Create package.zip (files at zip root per SiYuan spec)
    if PACKAGE_ZIP.exists():
        PACKAGE_ZIP.unlink()
    with zipfile.ZipFile(PACKAGE_ZIP, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(DIST_DIR.rglob("*")):
            if file_path.is_file():
                arcname = file_path.relative_to(DIST_DIR).as_posix()
                zf.write(file_path, arcname)

    print(f"Built dist/ ({sum(1 for p in DIST_DIR.rglob('*') if p.is_file())} files)")
    print(f"Packaged {PACKAGE_ZIP.name} ({PACKAGE_ZIP.stat().st_size} bytes)")


if __name__ == "__main__":
    build()
