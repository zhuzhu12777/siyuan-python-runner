const { MAX_OUTPUT_CHARS } = require("./constants");
const { PYODIDE_RUNNER_PY } = require("./wrapper_py");

let workerState = {
  worker: null,
  url: null,
  readyPromise: null,
  busy: false,
  failed: false
};

let mainThreadState = {
  url: null,
  pyodidePromise: null,
  loadedFontUrl: null,
  loadedFontPath: ""
};

function codeNeedsCjkFont(code, config) {
  if (!config || !config.capturePlots) return false;
  if (!config.pyodideFontUrl || !String(config.pyodideFontUrl).trim()) return false;
  if (!/\b(matplotlib|pyplot|pylab|seaborn|plt)\b/.test(code || "")) return false;
  return /[\u3400-\u9FFF\uF900-\uFAFF]/.test(code || "");
}

function fontVirtualPathForUrl(url) {
  return /\.ttf(?:[?#]|$)/i.test(url || "") ? "/tmp/sy_cjk_font.ttf" : "/tmp/sy_cjk_font.otf";
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function truncateText(text) {
  if (!text || text.length <= MAX_OUTPUT_CHARS) return text || "";
  return text.slice(0, MAX_OUTPUT_CHARS) + "\n... [output truncated at " + MAX_OUTPUT_CHARS + " chars]";
}

function buildWorkerSource(pyodideUrl) {
  const runnerJson = JSON.stringify(PYODIDE_RUNNER_PY);
  const urlJson = JSON.stringify(pyodideUrl);
  return `
    const PYODIDE_URL = ${urlJson};
    const RUNNER_PY = ${runnerJson};
    let pyodide = null;
    let loadedFontUrl = null;
    let loadedFontPath = "";

    async function ensurePyodide() {
      if (pyodide) return pyodide;
      self.postMessage({ type: "status", status: "loading" });
      importScripts(PYODIDE_URL + "pyodide.js");
      pyodide = await loadPyodide({ indexURL: PYODIDE_URL });
      await pyodide.runPythonAsync(RUNNER_PY);
      return pyodide;
    }

    async function ensureCjkFont(py, fontUrl) {
      if (!fontUrl) return "";
      if (loadedFontUrl === fontUrl && loadedFontPath) return loadedFontPath;
      try {
        self.postMessage({ type: "status", status: "font" });
        const resp = await fetch(fontUrl);
        if (!resp.ok) return "";
        const buf = await resp.arrayBuffer();
        const vpath = /\\.ttf(?:[?#]|$)/i.test(fontUrl) ? "/tmp/sy_cjk_font.ttf" : "/tmp/sy_cjk_font.otf";
        py.FS.writeFile(vpath, new Uint8Array(buf));
        loadedFontUrl = fontUrl;
        loadedFontPath = vpath;
        return vpath;
      } catch (_) {
        return "";
      }
    }

    self.onmessage = async (event) => {
      const msg = event.data || {};
      if (msg.type === "init") {
        try {
          await ensurePyodide();
          self.postMessage({ type: "ready" });
        } catch (err) {
          self.postMessage({ type: "init_error", error: err && err.message ? err.message : String(err) });
        }
        return;
      }

      if (msg.type === "run") {
        try {
          const py = await ensurePyodide();
          self.postMessage({ type: "status", status: "packages" });
          try {
            await py.loadPackagesFromImports(msg.code);
          } catch (_) {
            // Let Python raise standard ModuleNotFoundError if package is unavailable
          }
          let optsObj = {};
          try { optsObj = JSON.parse(msg.optionsJson || "{}"); } catch (_) {}
          if (msg.cjkFontUrl) {
            const fp = await ensureCjkFont(py, msg.cjkFontUrl);
            if (fp) optsObj.cjkFontPath = fp;
          }
          self.postMessage({ type: "status", status: "running" });
          py.globals.set("_sy_user_code", msg.code);
          py.globals.set("_sy_options_json", JSON.stringify(optsObj));
          const rawJson = await py.runPythonAsync("_sy_run_code(_sy_user_code, _sy_options_json, None)");
          self.postMessage({ type: "result", id: msg.id, payload: JSON.parse(rawJson) });
        } catch (err) {
          self.postMessage({
            type: "result",
            id: msg.id,
            payload: {
              stdout: "",
              stderr: err && err.message ? err.message : String(err),
              images: [],
              exitCode: 1,
              aborted: false
            }
          });
        }
      }
    };
  `;
}

function terminateWorker() {
  if (workerState.worker) {
    try { workerState.worker.terminate(); } catch (_) {}
  }
  workerState.worker = null;
  workerState.readyPromise = null;
  workerState.busy = false;
}

function ensureWorker(pyodideUrl, onStatus) {
  if (workerState.failed) {
    return Promise.reject(new Error("WORKER_UNAVAILABLE"));
  }
  if (workerState.worker && workerState.url === pyodideUrl && workerState.readyPromise) {
    return workerState.readyPromise;
  }
  terminateWorker();
  workerState.url = pyodideUrl;

  workerState.readyPromise = new Promise((resolve, reject) => {
    let worker;
    let blobUrl;
    try {
      const blob = new Blob([buildWorkerSource(pyodideUrl)], { type: "application/javascript" });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      workerState.worker = worker;
    } catch (err) {
      workerState.failed = true;
      reject(err);
      return;
    }

    const cleanupBlob = () => {
      try { if (blobUrl) URL.revokeObjectURL(blobUrl); } catch (_) {}
    };

    const onInitMessage = (ev) => {
      const data = ev.data || {};
      if (data.type === "status" && data.status === "loading" && onStatus) {
        onStatus("loading");
      } else if (data.type === "ready") {
        worker.removeEventListener("message", onInitMessage);
        worker.removeEventListener("error", onInitError);
        cleanupBlob();
        resolve(worker);
      } else if (data.type === "init_error") {
        worker.removeEventListener("message", onInitMessage);
        worker.removeEventListener("error", onInitError);
        cleanupBlob();
        terminateWorker();
        workerState.failed = true;
        reject(new Error(data.error || "Worker init failed"));
      }
    };

    const onInitError = (err) => {
      worker.removeEventListener("message", onInitMessage);
      worker.removeEventListener("error", onInitError);
      cleanupBlob();
      terminateWorker();
      workerState.failed = true;
      reject(new Error(err && err.message ? err.message : "Worker error"));
    };

    worker.addEventListener("message", onInitMessage);
    worker.addEventListener("error", onInitError);
    worker.postMessage({ type: "init" });
  });

  return workerState.readyPromise;
}

function buildRunnerOptionsJson(config, opts) {
  return JSON.stringify({
    capturePlots: !!config.capturePlots,
    dpi: Number(config.plotDpi) || 150,
    args: Array.isArray(opts.args) ? opts.args : [],
    stdinLines: Array.isArray(opts.stdinLines) ? opts.stdinLines : [],
    hasStdinDirective: !!opts.hasStdinDirective,
    hideInputEcho: !!config.hideInputEcho
  });
}

async function runViaWorker(code, config, options) {
  const opts = options || {};
  const startTime = Date.now();
  const worker = await ensureWorker(config.pyodideUrl, opts.onStatus);

  if (workerState.busy) {
    terminateWorker();
    return runViaWorker(code, config, options);
  }
  workerState.busy = true;

  const runId = String(Date.now()) + "-" + Math.random().toString(36).slice(2);
  let timedOut = false;
  let aborted = false;

  return new Promise((resolve) => {
    let settled = false;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      if (opts.signal) {
        try { opts.signal.removeEventListener("abort", onAbort); } catch (_) {}
      }
      workerState.busy = false;
      const wasAborted = aborted || !!payload.aborted;
      const images = (payload.images || []).map((b64, i) => ({
        name: "fig_" + String(i + 1).padStart(3, "0") + ".png",
        bytes: base64ToUint8Array(b64)
      }));
      resolve({
        engine: "pyodide",
        ok: payload.exitCode === 0 && !timedOut && !wasAborted,
        stdout: truncateText(payload.stdout),
        stderr: truncateText(payload.stderr),
        images,
        exitCode: typeof payload.exitCode === "number" ? payload.exitCode : 1,
        durationMs: Date.now() - startTime,
        timedOut,
        aborted: wasAborted
      });
    };

    const onMessage = (ev) => {
      const data = ev.data || {};
      if (data.type === "status") {
        if (data.status === "running") {
          startExecTimer();
        }
        if (opts.onStatus) opts.onStatus(data.status);
      } else if (data.type === "result" && data.id === runId) {
        finish(data.payload || { stdout: "", stderr: "", images: [], exitCode: 1 });
      }
    };

    const onError = (err) => {
      terminateWorker();
      finish({
        stdout: "",
        stderr: err && err.message ? err.message : "Pyodide worker crashed",
        images: [],
        exitCode: 1
      });
    };

    const onAbort = () => {
      aborted = true;
      terminateWorker();
      finish({ stdout: "", stderr: "", images: [], exitCode: 130, aborted: true });
    };

    const timeoutMs = (config.timeoutSec || 30) * 1000;
    // Allow generous time for initial package/font downloads, then enforce exact timeoutSec once code starts running
    let timer = setTimeout(() => {
      timedOut = true;
      terminateWorker();
      finish({ stdout: "", stderr: "", images: [], exitCode: 124 });
    }, Math.max(timeoutMs, 180000));

    const startExecTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        terminateWorker();
        finish({ stdout: "", stderr: "", images: [], exitCode: 124 });
      }, timeoutMs);
    };

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.postMessage({
      type: "run",
      id: runId,
      code,
      cjkFontUrl: codeNeedsCjkFont(code, config) ? config.pyodideFontUrl : "",
      optionsJson: buildRunnerOptionsJson(config, opts)
    });
  });
}

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-sy-pyodide="' + src + '"]');
    if (existing) {
      if (typeof window.loadPyodide === "function") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Failed to load " + src)), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.setAttribute("data-sy-pyodide", src);
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Pyodide script from " + src));
    document.head.appendChild(script);
  });
}

async function ensureMainThreadPyodide(pyodideUrl, onStatus) {
  if (mainThreadState.pyodidePromise && mainThreadState.url === pyodideUrl) {
    return mainThreadState.pyodidePromise;
  }
  mainThreadState.url = pyodideUrl;
  mainThreadState.pyodidePromise = (async () => {
    if (onStatus) onStatus("loading");
    await loadScriptOnce(pyodideUrl + "pyodide.js");
    if (typeof window.loadPyodide !== "function") {
      throw new Error("window.loadPyodide is not available after loading pyodide.js");
    }
    const py = await window.loadPyodide({ indexURL: pyodideUrl });
    await py.runPythonAsync(PYODIDE_RUNNER_PY);
    return py;
  })();

  try {
    return await mainThreadState.pyodidePromise;
  } catch (err) {
    mainThreadState.pyodidePromise = null;
    throw err;
  }
}

function buildBrowserPromptMessage(promptText, stdoutSoFar) {
  const tailLines = (stdoutSoFar || "").trimEnd().split("\n").slice(-16).join("\n");
  const cleanPrompt = (promptText || "").trim() || "请输入内容:";
  if (tailLines) {
    const trimmedTail = tailLines.length > 900 ? "...\n" + tailLines.slice(-900) : tailLines;
    return trimmedTail + "\n\n" + cleanPrompt;
  }
  return cleanPrompt;
}

async function runViaMainThread(code, config, options) {
  const opts = options || {};
  const startTime = Date.now();
  let waitingForUserMs = 0;
  const py = await ensureMainThreadPyodide(config.pyodideUrl, opts.onStatus);

  if (opts.signal && opts.signal.aborted) {
    return {
      engine: "pyodide",
      ok: false,
      stdout: "",
      stderr: "",
      images: [],
      exitCode: 130,
      durationMs: Date.now() - startTime,
      timedOut: false,
      aborted: true
    };
  }

  if (opts.onStatus) opts.onStatus("packages");
  try {
    await py.loadPackagesFromImports(code);
  } catch (_) {}

  let cjkFontPath = "";
  if (codeNeedsCjkFont(code, config)) {
    const fontUrl = config.pyodideFontUrl;
    if (mainThreadState.loadedFontUrl === fontUrl && mainThreadState.loadedFontPath) {
      cjkFontPath = mainThreadState.loadedFontPath;
    } else {
      try {
        if (opts.onStatus) opts.onStatus("font");
        const resp = await fetch(fontUrl);
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          const vpath = fontVirtualPathForUrl(fontUrl);
          py.FS.writeFile(vpath, new Uint8Array(buf));
          mainThreadState.loadedFontUrl = fontUrl;
          mainThreadState.loadedFontPath = vpath;
          cjkFontPath = vpath;
        }
      } catch (_) {}
    }
  }

  if (opts.onStatus) opts.onStatus("running");

  const promptBridge = (promptText, stdoutSoFar) => {
    if (typeof opts.onPartialOutput === "function" && stdoutSoFar) {
      try {
        opts.onPartialOutput({
          engine: "pyodide",
          stdout: truncateText(stdoutSoFar),
          stderr: "",
          durationMs: Math.max(0, Date.now() - startTime - waitingForUserMs)
        });
      } catch (_) {}
    }
    const t0 = Date.now();
    const message = buildBrowserPromptMessage(promptText, stdoutSoFar);
    const val = window.prompt(message, "");
    waitingForUserMs += Date.now() - t0;
    if (val === null) {
      return JSON.stringify({ action: "abort" });
    }
    return JSON.stringify({ action: "value", value: val });
  };

  const runOptsObj = JSON.parse(buildRunnerOptionsJson(config, opts));
  if (cjkFontPath) runOptsObj.cjkFontPath = cjkFontPath;
  py.globals.set("_sy_user_code", code);
  py.globals.set("_sy_options_json", JSON.stringify(runOptsObj));
  py.globals.set("_sy_prompt_cb", promptBridge);

  let rawJson;
  try {
    rawJson = await py.runPythonAsync("_sy_run_code(_sy_user_code, _sy_options_json, _sy_prompt_cb)");
  } finally {
    try { py.globals.delete("_sy_prompt_cb"); } catch (_) {}
  }

  const payload = JSON.parse(rawJson);
  const wasAborted = !!payload.aborted;
  const images = (payload.images || []).map((b64, i) => ({
    name: "fig_" + String(i + 1).padStart(3, "0") + ".png",
    bytes: base64ToUint8Array(b64)
  }));

  return {
    engine: "pyodide",
    ok: payload.exitCode === 0 && !wasAborted,
    stdout: truncateText(payload.stdout),
    stderr: truncateText(payload.stderr),
    images,
    exitCode: typeof payload.exitCode === "number" ? payload.exitCode : 1,
    durationMs: Math.max(0, Date.now() - startTime - waitingForUserMs),
    timedOut: false,
    aborted: wasAborted
  };
}

async function runPyodide(code, config, options) {
  const opts = options || {};
  // Scripts that may call live input() run on main thread so synchronous window.prompt works
  // without requiring COOP/COEP SharedArrayBuffer headers.
  if (opts.allowLivePrompt) {
    return await runViaMainThread(code, config, opts);
  }
  try {
    return await runViaWorker(code, config, opts);
  } catch (err) {
    if (workerState.failed) {
      return await runViaMainThread(code, config, opts);
    }
    throw err;
  }
}

function disposePyodide() {
  terminateWorker();
}

module.exports = {
  runPyodide,
  disposePyodide
};
