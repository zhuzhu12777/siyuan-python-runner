const { MAX_OUTPUT_CHARS } = require("./constants");
const { LOCAL_RUNNER_PY } = require("./wrapper_py");

let cachedAutoPython = null;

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

function isLocalPythonAvailable() {
  return getNodeRuntime() !== null;
}

function parsePythonCommand(pythonPath) {
  let trimmed = (pythonPath || "").trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  if (!trimmed || trimmed.toLowerCase() === "auto") {
    return null;
  }
  // Support Windows launcher shorthand "py -3" or "py -3.11"
  if (/^py\s+-\d+(\.\d+)?$/i.test(trimmed)) {
    const parts = trimmed.split(/\s+/);
    return { cmd: parts[0], prefixArgs: parts.slice(1) };
  }
  return { cmd: trimmed, prefixArgs: [] };
}

function probeCandidate(cp, candidate) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let child;
    try {
      child = cp.spawn(candidate.cmd, candidate.prefixArgs.concat(["--version"]), {
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true
      });
    } catch (err) {
      resolve({ ok: false, error: err && err.message ? err.message : String(err) });
      return;
    }

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch (_) {}
        resolve({ ok: false, error: "timeout" });
      }
    }, 5000);

    child.stdout.on("data", (chunk) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString("utf8"); });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ ok: false, error: err && err.message ? err.message : String(err) });
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const text = (stdout || stderr).trim();
        if (code === 0 && /python/i.test(text)) {
          resolve({ ok: true, version: text, candidate });
        } else {
          resolve({ ok: false, error: text || ("exit code " + code) });
        }
      }
    });
  });
}

async function resolvePythonCommand(pythonPath) {
  const rt = getNodeRuntime();
  if (!rt) {
    throw new Error("LOCAL_UNAVAILABLE");
  }
  const explicit = parsePythonCommand(pythonPath);
  if (explicit) {
    return explicit;
  }
  if (cachedAutoPython) {
    return cachedAutoPython;
  }

  const isWin = typeof process !== "undefined" && process.platform === "win32";
  const candidates = isWin
    ? [
        { cmd: "python", prefixArgs: [] },
        { cmd: "py", prefixArgs: ["-3"] },
        { cmd: "python3", prefixArgs: [] }
      ]
    : [
        { cmd: "python3", prefixArgs: [] },
        { cmd: "python", prefixArgs: [] }
      ];

  for (const cand of candidates) {
    const res = await probeCandidate(rt.cp, cand);
    if (res.ok) {
      cachedAutoPython = cand;
      return cand;
    }
  }
  throw new Error("Python executable not found in PATH (tried python3 / python / py -3). Please configure Python path in plugin settings.");
}

async function testLocalPython(pythonPath) {
  const rt = getNodeRuntime();
  if (!rt) {
    return { ok: false, error: "Not running in Electron desktop environment." };
  }
  cachedAutoPython = null;
  try {
    const cand = await resolvePythonCommand(pythonPath);
    const res = await probeCandidate(rt.cp, cand);
    if (res.ok) {
      const cmdStr = [cand.cmd].concat(cand.prefixArgs).join(" ");
      return { ok: true, version: res.version, command: cmdStr };
    }
    return { ok: false, error: res.error || "Unknown error" };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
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

async function runLocalPython(code, config, options) {
  const opts = options || {};
  const rt = getNodeRuntime();
  if (!rt) {
    throw new Error("LOCAL_UNAVAILABLE");
  }

  const { cp, fs, os, path } = rt;
  const startTime = Date.now();
  const cand = await resolvePythonCommand(config.pythonPath);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sy-py-"));
  const plotDir = path.join(tmpDir, "plots");
  const scriptPath = path.join(tmpDir, "script.py");
  const runnerPath = path.join(tmpDir, "_runner.py");
  const configPath = path.join(tmpDir, "_config.json");
  const token = "__SYPY_" + Math.random().toString(36).slice(2) + Date.now().toString(36) + "__";

  fs.mkdirSync(plotDir, { recursive: true });
  fs.writeFileSync(scriptPath, code, "utf8");
  fs.writeFileSync(runnerPath, LOCAL_RUNNER_PY, "utf8");
  fs.writeFileSync(
    configPath,
    JSON.stringify({
      userScript: scriptPath,
      plotDir,
      capturePlots: !!config.capturePlots,
      dpi: Number(config.plotDpi) || 150,
      args: Array.isArray(opts.args) ? opts.args : [],
      stdinLines: Array.isArray(opts.stdinLines) ? opts.stdinLines : [],
      hasStdinDirective: !!opts.hasStdinDirective,
      hideInputEcho: !!config.hideInputEcho,
      token
    }),
    "utf8"
  );

  let cwd = tmpDir;
  if (config.workDir) {
    try {
      if (fs.existsSync(config.workDir) && fs.statSync(config.workDir).isDirectory()) {
        cwd = config.workDir;
      }
    } catch (_) {}
  }

  const env = Object.assign({}, typeof process !== "undefined" ? process.env : {}, {
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    MPLBACKEND: "Agg"
  });

  const args = cand.prefixArgs.concat(["-u", runnerPath, configPath]);

  const stdoutBuf = { text: "", truncated: false };
  const stderrBuf = { text: "", truncated: false };
  let timedOut = false;
  let aborted = false;
  let waitingForUserMs = 0;

  try {
    const exitCode = await new Promise((resolve) => {
      let settled = false;
      let child;
      let timer = null;
      let remainingTimeoutMs = (config.timeoutSec || 30) * 1000;
      let timerStartedAt = 0;
      let pendingOut = "";
      let inputChain = Promise.resolve();
      const markerPrefix = token + ":INPUT:";

      try {
        child = cp.spawn(cand.cmd, args, {
          cwd,
          env,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true
        });
      } catch (err) {
        appendLimited(stderrBuf, (err && err.message ? err.message : String(err)) + "\n");
        resolve(1);
        return;
      }

      const killChild = () => {
        try {
          child.kill("SIGTERM");
        } catch (_) {}
        setTimeout(() => {
          try {
            if (!child.killed) child.kill("SIGKILL");
          } catch (_) {}
        }, 800);
      };

      const startTimer = () => {
        if (settled || timer !== null) return;
        timerStartedAt = Date.now();
        timer = setTimeout(() => {
          timer = null;
          if (!settled) {
            timedOut = true;
            killChild();
          }
        }, Math.max(500, remainingTimeoutMs));
      };

      const pauseTimer = () => {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
          const elapsed = Date.now() - timerStartedAt;
          remainingTimeoutMs = Math.max(1000, remainingTimeoutMs - elapsed);
        }
      };

      startTimer();

      const onAbort = () => {
        if (!settled) {
          aborted = true;
          pauseTimer();
          killChild();
        }
      };

      if (opts.signal) {
        if (opts.signal.aborted) {
          onAbort();
        } else {
          opts.signal.addEventListener("abort", onAbort, { once: true });
        }
      }

      const cleanupListeners = () => {
        pauseTimer();
        if (opts.signal) {
          try { opts.signal.removeEventListener("abort", onAbort); } catch (_) {}
        }
      };

      const dispatchInputRequest = (promptText) => {
        inputChain = inputChain.then(async () => {
          if (settled || aborted || timedOut) return;
          pauseTimer();
          const waitStart = Date.now();
          if (opts.onStatus) opts.onStatus("waiting_input");

          // Flush current stdout/stderr to the SiYuan output block immediately
          // so interactive REPL results are visible in the note after every command.
          if (typeof opts.onPartialOutput === "function" && (stdoutBuf.text || stderrBuf.text)) {
            try {
              await opts.onPartialOutput({
                engine: "local",
                stdout: stdoutBuf.text,
                stderr: stderrBuf.text,
                durationMs: Math.max(0, Date.now() - startTime - waitingForUserMs)
              });
            } catch (_) {}
          }

          let reply;
          try {
            if (typeof opts.onInputRequest === "function") {
              reply = await opts.onInputRequest({
                prompt: promptText,
                stdoutSoFar: stdoutBuf.text
              });
            } else {
              reply = { action: "eof" };
            }
          } catch (_) {
            reply = { action: "abort" };
          }

          waitingForUserMs += Date.now() - waitStart;
          if (settled || timedOut) return;

          if (!reply || reply.action === "abort" || (opts.signal && opts.signal.aborted)) {
            aborted = true;
            try {
              child.stdin.write(JSON.stringify({ action: "abort" }) + "\n");
            } catch (_) {}
            killChild();
            return;
          }

          if (opts.onStatus) opts.onStatus("running");
          startTimer();
          try {
            if (reply.action === "eof") {
              child.stdin.write(JSON.stringify({ action: "eof" }) + "\n");
            } else {
              child.stdin.write(JSON.stringify({ action: "value", value: String(reply.value || "") }) + "\n");
            }
          } catch (_) {}
        });
      };

      const drainPendingOut = (flushAll) => {
        while (true) {
          const idx = pendingOut.indexOf(markerPrefix);
          if (idx === -1) break;
          const nl = pendingOut.indexOf("\n", idx);
          if (nl === -1) {
            // Marker line incomplete; flush safe text before marker (keep 1 char for possible leading '\n')
            const safeEnd = Math.max(0, idx - 1);
            if (safeEnd > 0) {
              appendLimited(stdoutBuf, pendingOut.slice(0, safeEnd));
              pendingOut = pendingOut.slice(safeEnd);
            }
            return;
          }
          let before = pendingOut.slice(0, idx);
          if (before.endsWith("\n")) {
            before = before.slice(0, -1);
          }
          appendLimited(stdoutBuf, before);
          const jsonStr = pendingOut.slice(idx + markerPrefix.length, nl);
          pendingOut = pendingOut.slice(nl + 1);

          let promptText = "";
          try {
            const parsed = JSON.parse(jsonStr);
            promptText = parsed && typeof parsed.prompt === "string" ? parsed.prompt : "";
          } catch (_) {}
          dispatchInputRequest(promptText);
        }

        if (flushAll) {
          appendLimited(stdoutBuf, pendingOut);
          pendingOut = "";
        } else {
          const keep = markerPrefix.length + 2;
          if (pendingOut.length > keep) {
            appendLimited(stdoutBuf, pendingOut.slice(0, pendingOut.length - keep));
            pendingOut = pendingOut.slice(pendingOut.length - keep);
          }
        }
      };

      child.stdout.on("data", (chunk) => {
        pendingOut += chunk.toString("utf8");
        drainPendingOut(false);
      });
      child.stderr.on("data", (chunk) => appendLimited(stderrBuf, chunk.toString("utf8")));

      child.on("error", (err) => {
        if (!settled) {
          settled = true;
          cleanupListeners();
          drainPendingOut(true);
          appendLimited(stderrBuf, (err && err.message ? err.message : String(err)) + "\n");
          resolve(1);
        }
      });

      child.on("close", (codeVal) => {
        if (!settled) {
          settled = true;
          cleanupListeners();
          drainPendingOut(true);
          resolve(typeof codeVal === "number" ? codeVal : (timedOut || aborted ? 130 : 1));
        }
      });
    });

    const images = [];
    if (config.capturePlots && fs.existsSync(plotDir)) {
      const files = fs
        .readdirSync(plotDir)
        .filter((f) => f.endsWith(".png"))
        .sort();
      for (const file of files) {
        const full = path.join(plotDir, file);
        const buf = fs.readFileSync(full);
        images.push({
          name: file,
          bytes: new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))
        });
      }
    }

    return {
      engine: "local",
      ok: exitCode === 0 && !timedOut && !aborted,
      stdout: stdoutBuf.text,
      stderr: stderrBuf.text,
      images,
      exitCode,
      durationMs: Math.max(0, Date.now() - startTime - waitingForUserMs),
      timedOut,
      aborted
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      try { fs.rmdirSync(tmpDir, { recursive: true }); } catch (_2) {}
    }
  }
}

function clearCachedPython() {
  cachedAutoPython = null;
}

module.exports = {
  isLocalPythonAvailable,
  testLocalPython,
  runLocalPython,
  clearCachedPython
};
