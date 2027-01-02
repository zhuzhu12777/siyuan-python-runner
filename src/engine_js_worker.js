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

      // Track pending setTimeout timers so un-awaited async functions (e.g. main();)
      // finish just like Node.js before the worker posts output and exits.
      const nativeSetTimeout = self.setTimeout.bind(self);
      const nativeClearTimeout = self.clearTimeout.bind(self);
      const activeTimers = new Set();
      let idleResolver = null;
      let exitCode = 0;

      const checkIdle = () => {
        if (activeTimers.size === 0 && idleResolver) {
          const r = idleResolver;
          idleResolver = null;
          r();
        }
      };

      self.setTimeout = (fn, delay, ...cbArgs) => {
        const id = nativeSetTimeout(() => {
          activeTimers.delete(id);
          try {
            if (typeof fn === "function") {
              const res = fn(...cbArgs);
              if (res && typeof res.then === "function") {
                res.catch((e) => {
                  exitCode = 1;
                  pushErr(e && e.stack ? e.stack : String(e));
                });
              }
            }
          } catch (e) {
            exitCode = 1;
            pushErr(e && e.stack ? e.stack : String(e));
          } finally {
            Promise.resolve().then(() => nativeSetTimeout(checkIdle, 0));
          }
        }, delay);
        activeTimers.add(id);
        return id;
      };

      self.clearTimeout = (id) => {
        activeTimers.delete(id);
        nativeClearTimeout(id);
        checkIdle();
      };

      const onUnhandledRejection = (ev) => {
        exitCode = 1;
        const reason = ev && ev.reason;
        pushErr(reason && reason.stack ? reason.stack : String(reason));
      };
      self.addEventListener("unhandledrejection", onUnhandledRejection);

      const readline = () => (stdinQueue.length > 0 ? stdinQueue.shift() : "");
      const processShim = {
        argv: ["js-sandbox", "<siyuan-js>"].concat(userArgs),
        env: {}
      };

      try {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const fn = new AsyncFunction("console", "args", "process", "stdinLines", "readline", msg.code || "");
        const ret = await fn(customConsole, userArgs, processShim, stdinQueue.slice(), readline);
        // Drain pending setTimeout callbacks & microtasks
        while (activeTimers.size > 0) {
          await new Promise((resolve) => {
            idleResolver = resolve;
          });
          await new Promise((resolve) => nativeSetTimeout(resolve, 0));
        }
        // One extra macrotask turn for trailing Promise .then() chains
        await new Promise((resolve) => nativeSetTimeout(resolve, 0));
        if (ret !== undefined && out.length === 0) {
          pushOut(ret);
        }
      } catch (e) {
        exitCode = 1;
        pushErr(e && e.stack ? e.stack : String(e));
      } finally {
        self.removeEventListener("unhandledrejection", onUnhandledRejection);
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

  const nativeSetTimeout = window.setTimeout.bind(window);
  const nativeClearTimeout = window.clearTimeout.bind(window);
  const activeTimers = new Set();
  let idleResolver = null;
  const checkIdle = () => {
    if (activeTimers.size === 0 && idleResolver) {
      const r = idleResolver;
      idleResolver = null;
      r();
    }
  };
  const trackedSetTimeout = (fn, delay, ...cbArgs) => {
    const id = nativeSetTimeout(() => {
      activeTimers.delete(id);
      try {
        if (typeof fn === "function") fn(...cbArgs);
      } catch (e) {
        pushErr(e && e.stack ? e.stack : String(e));
      } finally {
        Promise.resolve().then(() => nativeSetTimeout(checkIdle, 0));
      }
    }, delay);
    activeTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id) => {
    activeTimers.delete(id);
    nativeClearTimeout(id);
    checkIdle();
  };

  let exitCode = 0;
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    const fn = new AsyncFunction(
      "console",
      "args",
      "process",
      "stdinLines",
      "readline",
      "setTimeout",
      "clearTimeout",
      code || ""
    );
    const ret = await fn(
      customConsole,
      userArgs,
      processShim,
      stdinQueue.slice(),
      readline,
      trackedSetTimeout,
      trackedClearTimeout
    );
    while (activeTimers.size > 0) {
      await new Promise((resolve) => { idleResolver = resolve; });
      await new Promise((resolve) => nativeSetTimeout(resolve, 0));
    }
    await new Promise((resolve) => nativeSetTimeout(resolve, 0));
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
