const { MAX_OUTPUT_CHARS } = require("./constants");
const { splitShellArgs } = require("./params");

const resolvedCommandCache = new Map();

function getNodeRuntime() {
  try {
    const nodeRequire =
      (typeof window !== "undefined" && typeof window.require === "function" && window.require) ||
      (typeof globalThis !== "undefined" && typeof globalThis.require === "function" && globalThis.require);
    if (!nodeRequire) return null;
    const cp = nodeRequire("child_process");
    const fs = nodeRequire("fs");
    const os = nodeRequire("os");
    const path = nodeRequire("path");
    if (!cp || !fs || !os || !path) return null;
    return { cp, fs, os, path };
  } catch (_) {
    return null;
  }
}

function appendLimited(bufObj, chunk) {
  if (!chunk || bufObj.truncated) return;
  const remaining = MAX_OUTPUT_CHARS - bufObj.text.length;
  if (chunk.length <= remaining) {
    bufObj.text += chunk;
  } else {
    bufObj.text += chunk.slice(0, Math.max(0, remaining)) + "\n... [output truncated at " + MAX_OUTPUT_CHARS + " chars]";
    bufObj.truncated = true;
  }
}

function expandTemplate(templateStr, vars) {
  const parsed = splitShellArgs(templateStr);
  if (!parsed.ok || parsed.args.length === 0) {
    throw new Error("Invalid command template: " + templateStr);
  }
  const expanded = parsed.args.map((tok) =>
    tok
      .replace(/\{file\}/g, () => vars.file)
      .replace(/\{dir\}/g, () => vars.dir)
      .replace(/\{out\}/g, () => vars.out)
      .replace(/\{name\}/g, () => vars.name)
  );
  return {
    cmd: expanded[0],
    args: expanded.slice(1)
  };
}

function formatExitCodeDiagnostic(exitCode, isWin) {
  const unsigned = exitCode >>> 0;
  const hex = "0x" + unsigned.toString(16).toUpperCase().padStart(8, "0");
  let hint = "";
  if (isWin && unsigned >= 0xC0000000) {
    if (unsigned === 0xC0000135) {
      hint = " (STATUS_DLL_NOT_FOUND: 缺少依赖的运行时 DLL，请检查编译器/工具链的 bin 目录是否已加入系统 PATH)";
    } else if (unsigned === 0xC0000142) {
      hint = " (STATUS_DLL_INIT_FAILED: 运行时 DLL 初始化失败)";
    } else if (unsigned === 0xC0000005) {
      hint = " (STATUS_ACCESS_VIOLATION: 内存访问冲突)";
    } else if (unsigned === 0xC0000022) {
      hint = " (STATUS_ACCESS_DENIED: 可执行文件被拒绝运行，可能被 Windows Defender / 杀毒软件拦截)";
    }
    return "Process exited with code " + exitCode + " (" + hex + ")" + hint;
  }
  return "Process exited with code " + exitCode;
}

function resolveBinary(cp, binaryCmd) {
  if (binaryCmd === "{out}") {
    return Promise.resolve({ ok: true, resolvedPath: "{out}", isWinBatch: false });
  }
  if (resolvedCommandCache.has(binaryCmd)) {
    return Promise.resolve(resolvedCommandCache.get(binaryCmd));
  }
  const isWin = typeof process !== "undefined" && process.platform === "win32";
  const rt = getNodeRuntime();

  // Explicit path provided
  if (binaryCmd.includes("/") || binaryCmd.includes("\\")) {
    const exists = !!(rt && rt.fs.existsSync(binaryCmd));
    const entry = {
      ok: exists,
      resolvedPath: binaryCmd,
      isWinBatch: isWin && /\.(cmd|bat)$/i.test(binaryCmd)
    };
    resolvedCommandCache.set(binaryCmd, entry);
    return Promise.resolve(entry);
  }

  const checker = isWin ? "where" : "which";
  return new Promise((resolve) => {
    let settled = false;
    let out = "";
    let child;
    try {
      child = cp.spawn(checker, [binaryCmd], {
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true
      });
    } catch (_) {
      const fail = { ok: false, resolvedPath: null, isWinBatch: false };
      resolvedCommandCache.set(binaryCmd, fail);
      resolve(fail);
      return;
    }

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch (_) {}
        resolve({ ok: false, resolvedPath: null, isWinBatch: false });
      }
    }, 3000);

    child.stdout.on("data", (chunk) => { out += chunk.toString("utf8"); });
    child.on("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const fail = { ok: false, resolvedPath: null, isWinBatch: false };
        resolvedCommandCache.set(binaryCmd, fail);
        resolve(fail);
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const lines = out
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
      if (code !== 0 || lines.length === 0) {
          if (isWin && binaryCmd.toLowerCase() === "bash" && rt) {
            const gitBashPaths = [
              "C:\\Program Files\\Git\\bin\\bash.exe",
              "C:\\Program Files (x86)\\Git\\bin\\bash.exe"
            ];
            const foundGitBash = gitBashPaths.find((p) => {
              try { return rt.fs.existsSync(p); } catch (_) { return false; }
            });
            if (foundGitBash) {
              const entry = { ok: true, resolvedPath: foundGitBash, isWinBatch: false };
              resolvedCommandCache.set(binaryCmd, entry);
              resolve(entry);
              return;
            }
          }
          const fail = { ok: false, resolvedPath: null, isWinBatch: false };
          resolvedCommandCache.set(binaryCmd, fail);
          resolve(fail);
          return;
        }
        let picked = null;
        if (isWin) {
          // On Windows, prefer .exe/.com (direct spawn), then .cmd/.bat (via cmd /c),
          // and skip extensionless POSIX shell shims that cause `spawn ... ENOENT`.
          picked =
            lines.find((p) => /\.(exe|com)$/i.test(p)) ||
            lines.find((p) => /\.(cmd|bat)$/i.test(p)) ||
            null;
          // For `bash` on Windows, prefer Git Bash over unconfigured System32 WSL stub if present
          if (
            binaryCmd.toLowerCase() === "bash" &&
            (!picked || /\\system32\\bash\.exe$/i.test(picked)) &&
            rt
          ) {
            const gitBashPaths = [
              "C:\\Program Files\\Git\\bin\\bash.exe",
              "C:\\Program Files (x86)\\Git\\bin\\bash.exe"
            ];
            const foundGitBash = gitBashPaths.find((p) => {
              try { return rt.fs.existsSync(p); } catch (_) { return false; }
            });
            if (foundGitBash) {
              picked = foundGitBash;
            }
          }
        } else {
          picked = lines[0];
        }
        const entry = picked
          ? { ok: true, resolvedPath: picked, isWinBatch: isWin && /\.(cmd|bat)$/i.test(picked) }
          : { ok: false, resolvedPath: null, isWinBatch: false };
        resolvedCommandCache.set(binaryCmd, entry);
        resolve(entry);
      }
    });
  });
}

async function pickFirstAvailableTemplate(cp, candidates) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  for (const tpl of candidates) {
    const parsed = splitShellArgs(tpl);
    if (!parsed.ok || parsed.args.length === 0) continue;
    const bin = parsed.args[0];
    const info = await resolveBinary(cp, bin);
    if (info && info.ok) {
      return { template: tpl, binary: info };
    }
  }
  return null;
}

function buildSpawnInvocation(expanded, binaryInfo) {
  let cmd = binaryInfo && binaryInfo.resolvedPath && binaryInfo.resolvedPath !== "{out}"
    ? binaryInfo.resolvedPath
    : expanded.cmd;
  let args = expanded.args;
  if (binaryInfo && binaryInfo.isWinBatch) {
    // Launch .cmd/.bat shims (e.g. tsx.cmd, ts-node.cmd) via cmd.exe without shell-quoting bugs
    return {
      cmd: (typeof process !== "undefined" && process.env && process.env.ComSpec) || "cmd.exe",
      args: ["/d", "/c", cmd].concat(args)
    };
  }
  return { cmd, args };
}

function spawnStep(cp, cmd, args, stepOpts) {
  return new Promise((resolve) => {
    const stdoutBuf = { text: "", truncated: false };
    const stderrBuf = { text: "", truncated: false };
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let child;

    try {
      child = cp.spawn(cmd, args, {
        cwd: stepOpts.cwd,
        env: stepOpts.env,
        stdio: [stepOpts.stdinText !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
        windowsHide: true
      });
    } catch (err) {
      appendLimited(stderrBuf, (err && err.message ? err.message : String(err)) + "\n");
      resolve({ exitCode: 1, stdout: "", stderr: stderrBuf.text, timedOut: false, aborted: false });
      return;
    }

    const killChild = () => {
      try { child.kill("SIGTERM"); } catch (_) {}
      setTimeout(() => {
        try { if (!child.killed) child.kill("SIGKILL"); } catch (_) {}
      }, 800);
    };

    const timer = setTimeout(() => {
      if (!settled) {
        timedOut = true;
        killChild();
      }
    }, Math.max(500, stepOpts.timeoutMs));

    const onAbort = () => {
      if (!settled) {
        aborted = true;
        killChild();
      }
    };

    if (stepOpts.signal) {
      if (stepOpts.signal.aborted) {
        onAbort();
      } else {
        stepOpts.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    const cleanup = () => {
      clearTimeout(timer);
      if (stepOpts.signal) {
        try { stepOpts.signal.removeEventListener("abort", onAbort); } catch (_) {}
      }
    };

    if (stepOpts.stdinText !== undefined && child.stdin) {
      child.stdin.on("error", () => {});
      try {
        if (stepOpts.stdinText.length > 0) {
          child.stdin.write(stepOpts.stdinText, "utf8");
        }
        child.stdin.end();
      } catch (_) {}
    }

    child.stdout.on("data", (chunk) => appendLimited(stdoutBuf, chunk.toString("utf8")));
    child.stderr.on("data", (chunk) => appendLimited(stderrBuf, chunk.toString("utf8")));

    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        cleanup();
        appendLimited(stderrBuf, (err && err.message ? err.message : String(err)) + "\n");
        resolve({ exitCode: 1, stdout: stdoutBuf.text, stderr: stderrBuf.text, timedOut, aborted });
      }
    });

    child.on("close", (codeVal) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve({
          exitCode: typeof codeVal === "number" ? codeVal : (timedOut || aborted ? 130 : 1),
          stdout: stdoutBuf.text,
          stderr: stderrBuf.text,
          timedOut,
          aborted
        });
      }
    });
  });
}

function detectJavaClassName(code) {
  const m = (code || "").match(/\bpublic\s+(?:final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
  return m ? m[1] : "Main";
}

async function runGenericLocal(code, langSpec, config, options) {
  const opts = options || {};
  const rt = getNodeRuntime();
  if (!rt) {
    throw new Error("LOCAL_UNAVAILABLE");
  }

  const { cp, fs, os, path } = rt;
  const startTime = Date.now();
  const isWin = typeof process !== "undefined" && process.platform === "win32";
  const totalTimeoutMs = (config.timeoutSec || 30) * 1000;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sy-run-"));
  const baseName = langSpec.javaSingleFile ? detectJavaClassName(code) : "main";
  const filePath = path.join(tmpDir, baseName + (langSpec.ext || ".txt"));
  const outPath = path.join(tmpDir, isWin ? "program.exe" : "program");

  fs.writeFileSync(filePath, code, "utf8");

  let cwd = tmpDir;
  if (config.workDir) {
    try {
      if (fs.existsSync(config.workDir) && fs.statSync(config.workDir).isDirectory()) {
        cwd = config.workDir;
      }
    } catch (_) {}
  }

  const env = Object.assign({}, typeof process !== "undefined" ? process.env : {});
  if (!isWin && !env.LANG) {
    env.LANG = "C.UTF-8";
  }

  const vars = {
    file: filePath,
    dir: tmpDir,
    out: outPath,
    name: baseName
  };

  try {
    let compileStderr = "";

    // Step 1: Compile step (for C / C++ / Rust / custom compiled languages)
    if (Array.isArray(langSpec.compileCandidates) && langSpec.compileCandidates.length > 0) {
      const pickedCompile = await pickFirstAvailableTemplate(cp, langSpec.compileCandidates);
      if (!pickedCompile) {
        const tried = langSpec.compileCandidates.map((t) => t.split(/\s+/)[0]).join(" / ");
        return {
          engine: "local-generic",
          ok: false,
          stdout: "",
          stderr: "Compiler not found in PATH for " + langSpec.label + " (tried: " + tried + ").",
          images: [],
          exitCode: 127,
          durationMs: Date.now() - startTime,
          timedOut: false,
          aborted: false
        };
      }

      if (opts.onStatus) opts.onStatus("compiling");
      const compiled = buildSpawnInvocation(expandTemplate(pickedCompile.template, vars), pickedCompile.binary);
      // On Windows GNU target (x86_64-pc-windows-gnu), direct `rustc` does not read ~/.cargo/config.toml
      // and can mix MSVCRT Rust objects with a UCRT gcc from PATH (e.g. Strawberry Perl), causing 0xC0000005.
      // Passing `-C link-self-contained=yes` avoids external UCRT/MSVCRT mismatch without affecting MSVC/Linux/macOS.
      if (
        isWin &&
        langSpec.id === "rust" &&
        !langSpec.isCustom &&
        !compiled.args.some((a) => a.includes("link-self-contained"))
      ) {
        if (await isWindowsRustGnuTarget(cp, compiled.cmd, env)) {
          compiled.args = ["-C", "link-self-contained=yes"].concat(compiled.args);
        }
      }
      const compRes = await spawnStep(cp, compiled.cmd, compiled.args, {
        cwd,
        env,
        timeoutMs: totalTimeoutMs,
        signal: opts.signal
      });
      if (compRes.exitCode !== 0 || compRes.timedOut || compRes.aborted) {
        return {
          engine: "local-generic",
          ok: false,
          stdout: compRes.stdout,
          stderr: compRes.stderr || ("Compilation failed with exit code " + compRes.exitCode),
          images: [],
          exitCode: compRes.exitCode,
          durationMs: Date.now() - startTime,
          timedOut: compRes.timedOut,
          aborted: compRes.aborted
        };
      }
      compileStderr = compRes.stderr || "";
    }

    // Step 2: Run step
    const pickedRun = await pickFirstAvailableTemplate(cp, langSpec.runCandidates);
    if (!pickedRun) {
      const tried = (langSpec.runCandidates || []).map((t) => t.split(/\s+/)[0]).join(" / ");
      return {
        engine: "local-generic",
        ok: false,
        stdout: "",
        stderr: "Runtime not found in PATH for " + langSpec.label + " (tried: " + tried + ").",
        images: [],
        exitCode: 127,
        durationMs: Date.now() - startTime,
        timedOut: false,
        aborted: false
      };
    }

    if (opts.onStatus) opts.onStatus("running");
    const runExpanded = expandTemplate(pickedRun.template, vars);
    const userArgs = Array.isArray(opts.args) ? opts.args : [];
    const runInv = buildSpawnInvocation(
      { cmd: runExpanded.cmd, args: runExpanded.args.concat(userArgs) },
      pickedRun.binary
    );
    const stdinLines = Array.isArray(opts.stdinLines) ? opts.stdinLines : [];
    const stdinText = stdinLines.length > 0 ? stdinLines.join("\n") + "\n" : "";
    const remainingMs = Math.max(1000, totalTimeoutMs - (Date.now() - startTime));

    let runRes = await spawnStep(cp, runInv.cmd, runInv.args, {
      cwd,
      env,
      timeoutMs: remainingMs,
      signal: opts.signal,
      stdinText
    });

    // On Windows, freshly compiled executables in %TEMP% can briefly hit EBUSY/EACCES
    // while antivirus/Defender scans them; retry once after a short delay.
    if (
      isWin &&
      runRes.exitCode !== 0 &&
      !runRes.timedOut &&
      !runRes.aborted &&
      /EBUSY|EACCES|ETXTBSY/i.test(runRes.stderr || "")
    ) {
      await new Promise((r) => setTimeout(r, 200));
      runRes = await spawnStep(cp, runInv.cmd, runInv.args, {
        cwd,
        env,
        timeoutMs: Math.max(1000, totalTimeoutMs - (Date.now() - startTime)),
        signal: opts.signal,
        stdinText
      });
    }

    const errParts = [];
    if (compileStderr.trim()) errParts.push(compileStderr.trim());
    if ((runRes.stderr || "").trim()) errParts.push((runRes.stderr || "").trim());
    if (runRes.exitCode !== 0 && !runRes.timedOut && !runRes.aborted && errParts.length === 0) {
      errParts.push(formatExitCodeDiagnostic(runRes.exitCode, isWin));
    }
    const combinedErr = errParts.join("\n");

    return {
      engine: "local-generic",
      ok: runRes.exitCode === 0 && !runRes.timedOut && !runRes.aborted,
      stdout: runRes.stdout,
      stderr: combinedErr,
      images: [],
      exitCode: runRes.exitCode,
      durationMs: Date.now() - startTime,
      timedOut: runRes.timedOut,
      aborted: runRes.aborted
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      try { fs.rmdirSync(tmpDir, { recursive: true }); } catch (_2) {}
    }
  }
}

let cachedRustWinGnu = null;

function isWindowsRustGnuTarget(cp, rustcCmd, env) {
  if (cachedRustWinGnu !== null) {
    return Promise.resolve(cachedRustWinGnu);
  }
  return new Promise((resolve) => {
    let settled = false;
    let out = "";
    let child;
    try {
      child = cp.spawn(rustcCmd, ["-vV"], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
        windowsHide: true
      });
    } catch (_) {
      cachedRustWinGnu = false;
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch (_) {}
        resolve(false);
      }
    }, 3000);
    child.stdout.on("data", (chunk) => { out += chunk.toString("utf8"); });
    child.on("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        cachedRustWinGnu = false;
        resolve(false);
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const match = code === 0 && /^host:\s*\S+-windows-gnu\s*$/im.test(out);
        cachedRustWinGnu = match;
        resolve(match);
      }
    });
  });
}

function clearGenericCommandCache() {
  resolvedCommandCache.clear();
  cachedRustWinGnu = null;
}

module.exports = {
  runGenericLocal,
  pickFirstAvailableTemplate,
  clearGenericCommandCache
};
