const { MAX_OUTPUT_CHARS } = require("./constants");

function truncateText(text) {
  if (!text || text.length <= MAX_OUTPUT_CHARS) return text || "";
  return text.slice(0, MAX_OUTPUT_CHARS) + "\n... [output truncated at " + MAX_OUTPUT_CHARS + " chars]";
}

function buildJsWorkerSource() {
  return `
    function formatArg(val) {
      if (typeof val === "string") return val;
      if (val === undefined) return "undefined";
      if (val === null) return "null";
      if (val instanceof Error) return val.stack || (val.name + ": " + val.message);
      if (typeof val === "bigint") return val.toString() + "n";
      if (typeof val === "function") return "[Function" + (val.name ? ": " + val.name : "") + "]";
      try {
        return JSON.stringify(val, (k, v) => (typeof v === "bigint" ? v.toString() + "n" : v), 2);
      } catch (_) {
        return String(val);
      }
    }

    self.onmessage = async (event) => {
      const msg = event.data || {};
      const out = [];
      const err = [];
      const stdinQueue = Array.isArray(msg.stdinLines) ? msg.stdinLines.slice() : [];
      const userArgs = Array.isArray(msg.args) ? msg.args.slice() : [];

      const pushOut = (...args) => out.push(args.map(formatArg).join(" "));
      const pushErr = (...args) => err.push(args.map(formatArg).join(" "));

      const customConsole = {
        log: pushOut,
        info: pushOut,
        debug: pushOut,
        dir: pushOut,
        table: pushOut,
        warn: pushErr,
        error: pushErr,
        assert: (cond, ...args) => {
          if (!cond) pushErr("Assertion failed:", ...(args.length ? args : [""]));
        }
      };

      const readline = () => (stdinQueue.length > 0 ? stdinQueue.shift() : "");
      const processShim = {
        argv: ["js-sandbox", "<siyuan-js>"].concat(userArgs),
        env: {}
      };

      let exitCode = 0;
      try {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const fn = new AsyncFunction("console", "args", "process", "stdinLines", "readline", msg.code || "");
        const ret = await fn(customConsole, userArgs, processShim, stdinQueue.slice(), readline);
        if (ret !== undefined && out.length === 0) {
          pushOut(ret);
        }
      } catch (e) {
        exitCode = 1;
        pushErr(e && e.stack ? e.stack : String(e));
      }

      self.postMessage({
        stdout: out.join("\\n"),
        stderr: err.join("\\n"),
        exitCode
      });
    };
  `;
}

function runJsViaWorker(code, config, opts) {
  const startTime = Date.now();
  return new Promise((resolve, reject) => {
    let worker;
    let blobUrl;
    try {
      const blob = new Blob([buildJsWorkerSource()], { type: "application/javascript" });
      blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
    } catch (err) {
      reject(err);
      return;
    }

    let settled = false;
    let timedOut = false;
    let aborted = false;

    const cleanup = () => {
      clearTimeout(timer);
      try { worker.terminate(); } catch (_) {}
      try { if (blobUrl) URL.revokeObjectURL(blobUrl); } catch (_) {}
      if (opts.signal) {
        try { opts.signal.removeEventListener("abort", onAbort); } catch (_) {}
      }
    };

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        engine: "js-worker",
        ok: payload.exitCode === 0 && !timedOut && !aborted,
        stdout: truncateText(payload.stdout),
        stderr: truncateText(payload.stderr),
        images: [],
        exitCode: typeof payload.exitCode === "number" ? payload.exitCode : 1,
        durationMs: Date.now() - startTime,
        timedOut,
        aborted
      });
    };

    const onAbort = () => {
      aborted = true;
      finish({ stdout: "", stderr: "", exitCode: 130 });
    };

    const timeoutMs = (config.timeoutSec || 30) * 1000;
    const timer = setTimeout(() => {
      timedOut = true;
      finish({ stdout: "", stderr: "", exitCode: 124 });
    }, timeoutMs);

    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener("abort", onAbort, { once: true });
    }

    worker.onmessage = (ev) => {
      finish(ev.data || { stdout: "", stderr: "", exitCode: 0 });
    };
    worker.onerror = (ev) => {
      finish({
        stdout: "",
        stderr: ev && ev.message ? ev.message : "JavaScript Worker error",
        exitCode: 1
      });
    };

    worker.postMessage({
      code,
      args: Array.isArray(opts.args) ? opts.args : [],
      stdinLines: Array.isArray(opts.stdinLines) ? opts.stdinLines : []
    });
  });
}

async function runJsViaMainThread(code, opts) {
  const startTime = Date.now();
  const out = [];
  const err = [];
  const stdinQueue = Array.isArray(opts.stdinLines) ? opts.stdinLines.slice() : [];
  const userArgs = Array.isArray(opts.args) ? opts.args.slice() : [];

  const formatArg = (val) => {
    if (typeof val === "string") return val;
    if (val === undefined) return "undefined";
    if (val === null) return "null";
    if (val instanceof Error) return val.stack || val.message;
    try {
      return JSON.stringify(val, null, 2);
    } catch (_) {
      return String(val);
    }
  };

  const pushOut = (...args) => out.push(args.map(formatArg).join(" "));
  const pushErr = (...args) => err.push(args.map(formatArg).join(" "));
  const customConsole = {
    log: pushOut,
    info: pushOut,
    debug: pushOut,
    dir: pushOut,
    table: pushOut,
    warn: pushErr,
    error: pushErr
  };
  const readline = () => (stdinQueue.length > 0 ? stdinQueue.shift() : "");
  const processShim = {
    argv: ["js-sandbox", "<siyuan-js>"].concat(userArgs),
    env: {}
  };

  let exitCode = 0;
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction("console", "args", "process", "stdinLines", "readline", code || "");
    const ret = await fn(customConsole, userArgs, processShim, stdinQueue.slice(), readline);
    if (ret !== undefined && out.length === 0) {
      pushOut(ret);
    }
  } catch (e) {
    exitCode = 1;
    pushErr(e && e.stack ? e.stack : String(e));
  }

  return {
    engine: "js-worker",
    ok: exitCode === 0,
    stdout: truncateText(out.join("\n")),
    stderr: truncateText(err.join("\n")),
    images: [],
    exitCode,
    durationMs: Date.now() - startTime,
    timedOut: false,
    aborted: false
  };
}

async function runJsSandbox(code, config, options) {
  const opts = options || {};
  try {
    return await runJsViaWorker(code, config, opts);
  } catch (_) {
    return await runJsViaMainThread(code, opts);
  }
}

module.exports = {
  runJsSandbox
};
