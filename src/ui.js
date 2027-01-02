const { showMessage } = require("siyuan");
const { SVG_PLAY, SVG_STOP, SVG_PARAMS, SVG_TRASH } = require("./constants");
const { resolveLanguageSpec } = require("./languages");
const { isLocalPythonAvailable, runLocalPython } = require("./engine_local");
const { runPyodide } = require("./engine_pyodide");
const { runJsSandbox } = require("./engine_js_worker");
const { runGenericLocal, pickFirstAvailableTemplate } = require("./engine_generic_local");
const { parseDirectives, upsertDirectivesInCode, detectInputHints } = require("./params");
const { openParamsDialog, openMissingArgsDialog, openLiveInputDialog } = require("./dialogs");
const {
  getCodeBlockSource,
  updateCodeBlockSource,
  uploadPngAssets,
  buildOutputSpec,
  upsertOutputBlock,
  deleteLinkedOutputBlock
} = require("./siyuan_api");

class PythonCodeBlockController {
  constructor(plugin) {
    this.plugin = plugin;
    this.runningTasks = new Map(); // blockId -> AbortController
    this.outputIdCache = new Map(); // codeBlockId -> outputBlockId
    this.lastTriggerAt = new Map(); // blockId -> timestamp (prevents double-fire)
    this.observer = null;
    this.scanTimer = null;
    this._onKeyDown = (ev) => this.handleKeyDown(ev);
  }

  get i18n() {
    return this.plugin.i18n;
  }

  get config() {
    return this.plugin.config;
  }

  getCodeBlockLangSpec(codeBlockEl) {
    if (!codeBlockEl || !codeBlockEl.classList || !codeBlockEl.classList.contains("code-block")) {
      return null;
    }
    const langEl = codeBlockEl.querySelector(".protyle-action .protyle-action__language");
    if (!langEl) return null;
    const lang = (langEl.textContent || "").trim().toLowerCase();
    return resolveLanguageSpec(lang, this.config);
  }

  removeInjectedControls(codeBlockEl) {
    const injected = codeBlockEl.querySelectorAll("[data-sy-py-control]");
    injected.forEach((el) => el.remove());
  }

  formatRunTooltip(langSpec) {
    if (langSpec && langSpec.label && this.i18n.runLang) {
      return this.i18n.runLang.replace("{lang}", langSpec.label);
    }
    return this.i18n.run;
  }

  updateButtonVisual(codeBlockEl, state, statusText, langSpec) {
    if (!codeBlockEl) return;
    const runBtn = codeBlockEl.querySelector('[data-sy-py-control="run"]');
    const badge = codeBlockEl.querySelector('[data-sy-py-control="badge"]');
    if (!runBtn) return;

    if (state === "running") {
      runBtn.classList.remove("sy-py-runner-btn--run");
      runBtn.classList.add("sy-py-runner-btn--running");
      runBtn.setAttribute("aria-label", this.i18n.stop);
      runBtn.innerHTML = SVG_STOP;
      if (badge) {
        badge.style.display = "inline-flex";
        badge.textContent = "";
        const spinner = document.createElement("span");
        spinner.className = "sy-py-runner-spinner";
        const label = document.createElement("span");
        label.textContent = statusText || this.i18n.running;
        badge.appendChild(spinner);
        badge.appendChild(label);
      }
    } else {
      const spec = langSpec || this.getCodeBlockLangSpec(codeBlockEl);
      runBtn.classList.remove("sy-py-runner-btn--running");
      runBtn.classList.add("sy-py-runner-btn--run");
      runBtn.setAttribute("aria-label", this.formatRunTooltip(spec));
      runBtn.innerHTML = SVG_PLAY;
      if (badge) {
        badge.style.display = "none";
        badge.textContent = "";
      }
    }
  }

  enhanceCodeBlock(codeBlockEl) {
    if (!codeBlockEl || !codeBlockEl.isConnected) return;
    const langSpec = this.getCodeBlockLangSpec(codeBlockEl);
    const existingRun = codeBlockEl.querySelector('[data-sy-py-control="run"]');

    if (!langSpec) {
      if (existingRun) {
        this.removeInjectedControls(codeBlockEl);
      }
      return;
    }

    const blockId = codeBlockEl.getAttribute("data-node-id");
    if (!blockId) return;

    if (existingRun) {
      const isRunning = this.runningTasks.has(blockId);
      this.updateButtonVisual(codeBlockEl, isRunning ? "running" : "idle", null, langSpec);
      return;
    }

    const actionBar = codeBlockEl.querySelector(".protyle-action");
    if (!actionBar) return;

    const badge = document.createElement("span");
    badge.className = "sy-py-runner-status-badge";
    badge.setAttribute("data-sy-py-control", "badge");
    badge.setAttribute("contenteditable", "false");
    badge.style.display = "none";

    const runBtn = document.createElement("span");
    runBtn.className = "protyle-icon b3-tooltips__nw b3-tooltips sy-py-runner-btn sy-py-runner-btn--run";
    runBtn.setAttribute("data-sy-py-control", "run");
    runBtn.setAttribute("contenteditable", "false");
    runBtn.setAttribute("aria-label", this.formatRunTooltip(langSpec));
    runBtn.innerHTML = SVG_PLAY;

    const paramsBtn = document.createElement("span");
    paramsBtn.className = "protyle-icon b3-tooltips__nw b3-tooltips sy-py-runner-btn sy-py-runner-btn--params";
    paramsBtn.setAttribute("data-sy-py-control", "params");
    paramsBtn.setAttribute("contenteditable", "false");
    paramsBtn.setAttribute("aria-label", this.i18n.params);
    paramsBtn.innerHTML = SVG_PARAMS;

    const clearBtn = document.createElement("span");
    clearBtn.className = "protyle-icon b3-tooltips__nw b3-tooltips sy-py-runner-btn sy-py-runner-btn--clear";
    clearBtn.setAttribute("data-sy-py-control", "clear");
    clearBtn.setAttribute("contenteditable", "false");
    clearBtn.setAttribute("aria-label", this.i18n.clearOutput);
    clearBtn.innerHTML = SVG_TRASH;

    const stopEvent = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    runBtn.addEventListener("mousedown", stopEvent);
    paramsBtn.addEventListener("mousedown", stopEvent);
    clearBtn.addEventListener("mousedown", stopEvent);

    runBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.handleRunOrStop(codeBlockEl);
    });

    paramsBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.handleConfigureParams(codeBlockEl);
    });

    clearBtn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.handleClearOutput(codeBlockEl);
    });

    const copyBtn = actionBar.querySelector(".protyle-action__copy");
    if (copyBtn) {
      actionBar.insertBefore(badge, copyBtn);
      actionBar.insertBefore(runBtn, copyBtn);
      actionBar.insertBefore(paramsBtn, copyBtn);
      actionBar.insertBefore(clearBtn, copyBtn);
    } else {
      actionBar.appendChild(badge);
      actionBar.appendChild(runBtn);
      actionBar.appendChild(paramsBtn);
      actionBar.appendChild(clearBtn);
    }

    if (this.runningTasks.has(blockId)) {
      this.updateButtonVisual(codeBlockEl, "running", null, langSpec);
    }
  }

  scanRoot(root) {
    const scope = root && typeof root.querySelectorAll === "function" ? root : document;
    const blocks = scope.querySelectorAll(".protyle-wysiwyg .code-block");
    blocks.forEach((el) => this.enhanceCodeBlock(el));
  }

  scheduleScan(root) {
    if (this.scanTimer) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      this.scanRoot(root || document);
    }, 120);
  }

  startObserving() {
    this.scanRoot(document);
    document.addEventListener("keydown", this._onKeyDown, true);
    if (this.observer) return;
    this.observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.target && m.target.nodeType === 1 && m.target.hasAttribute && m.target.hasAttribute("data-sy-py-control")) {
          continue;
        }
        if (
          m.type === "characterData" &&
          m.target.parentElement &&
          m.target.parentElement.classList &&
          m.target.parentElement.classList.contains("protyle-action__language")
        ) {
          this.scheduleScan(document);
          return;
        }
        if (m.addedNodes && m.addedNodes.length > 0) {
          for (const node of m.addedNodes) {
            if (node.nodeType !== 1) continue;
            if (node.hasAttribute && node.hasAttribute("data-sy-py-control")) continue;
            if (
              (node.classList && node.classList.contains("code-block")) ||
              (node.querySelector && node.querySelector(".code-block"))
            ) {
              this.scheduleScan(document);
              return;
            }
          }
        }
      }
    });
    this.observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  stopObserving() {
    document.removeEventListener("keydown", this._onKeyDown, true);
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.runningTasks.forEach((ctrl) => {
      try { ctrl.abort(); } catch (_) {}
    });
    this.runningTasks.clear();
    document.querySelectorAll("[data-sy-py-control]").forEach((el) => el.remove());
  }

  resolvePythonEngine() {
    const mode = this.config.engineMode || "auto";
    const localOk = isLocalPythonAvailable();
    if (mode === "local") {
      if (!localOk) {
        throw new Error(this.i18n.localNotAvailable);
      }
      return "local";
    }
    if (mode === "pyodide") {
      return "pyodide";
    }
    return localOk ? "local" : "pyodide";
  }

  async resolveJsEngine(langSpec) {
    if (!isLocalPythonAvailable()) {
      return "js-worker";
    }
    try {
      const nodeRequire =
        (typeof window !== "undefined" && typeof window.require === "function" && window.require) ||
        (typeof globalThis !== "undefined" && typeof globalThis.require === "function" && globalThis.require);
      const cp = nodeRequire && nodeRequire("child_process");
      if (cp && (await pickFirstAvailableTemplate(cp, langSpec.runCandidates))) {
        return "local-generic";
      }
    } catch (_) {}
    return "js-worker";
  }

  async handleConfigureParams(codeBlockEl) {
    const blockId = codeBlockEl && codeBlockEl.getAttribute("data-node-id");
    const langSpec = this.getCodeBlockLangSpec(codeBlockEl);
    if (!blockId || !langSpec) return;

    const code = await getCodeBlockSource(codeBlockEl, blockId);
    const directives = parseDirectives(code);

    const dialogRes = await openParamsDialog({
      argsRaw: directives.argsRaw,
      stdinLines: directives.stdinLines,
      outputFormat: directives.outputFormat,
      i18n: this.i18n
    });
    if (!dialogRes || dialogRes.action === "cancel") {
      return;
    }

    const updatedCode = upsertDirectivesInCode(code, {
      commentPrefix: langSpec.commentPrefix || "#",
      updateArgs: true,
      argsRaw: dialogRes.argsRaw,
      updateStdin: true,
      stdinLines: dialogRes.stdinLines,
      updateOutputFormat: true,
      outputFormat: dialogRes.outputFormat
    });

    await updateCodeBlockSource(blockId, codeBlockEl, updatedCode);
    if (dialogRes.action === "save") {
      showMessage(this.i18n.paramsSaved, 2200, "info");
      return;
    }

    const latestEl =
      document.querySelector('.protyle-wysiwyg .code-block[data-node-id="' + blockId + '"]') || codeBlockEl;
    await this.executeCodeBlock(latestEl, blockId, updatedCode, langSpec, {
      skipMissingArgsPrompt: true,
      overrideArgsRaw: dialogRes.argsRaw,
      overrideArgsList: dialogRes.argsList,
      overrideStdinLines: dialogRes.stdinLines,
      overrideHasStdin: dialogRes.stdinLines.length > 0,
      overrideOutputFormat: dialogRes.outputFormat
    });
  }

  async handleRunOrStop(codeBlockEl) {
    const blockId = codeBlockEl && codeBlockEl.getAttribute("data-node-id");
    const langSpec = this.getCodeBlockLangSpec(codeBlockEl);
    if (!blockId || !langSpec) return;

    const now = Date.now();
    const last = this.lastTriggerAt.get(blockId) || 0;
    if (now - last < 180) {
      return;
    }
    this.lastTriggerAt.set(blockId, now);

    // If already running, stop it
    if (this.runningTasks.has(blockId)) {
      const activeCtrl = this.runningTasks.get(blockId);
      try { activeCtrl.abort(); } catch (_) {}
      return;
    }

    const code = await getCodeBlockSource(codeBlockEl, blockId);
    if (!code || !code.trim()) {
      showMessage(this.i18n.emptyCode, 2500, "info");
      return;
    }

    await this.executeCodeBlock(codeBlockEl, blockId, code, langSpec, {});
  }

  async executeCodeBlock(codeBlockEl, blockId, initialCode, langSpec, runOpts) {
    let code = initialCode;
    const directives = parseDirectives(code);
    if (directives.argsError && !runOpts.overrideArgsList) {
      showMessage(this.i18n.invalidArgsQuotes + directives.argsError, 4500, "error");
      return;
    }

    const hints = detectInputHints(code, langSpec.id);
    let argsRaw = runOpts.overrideArgsRaw !== undefined ? runOpts.overrideArgsRaw : directives.argsRaw;
    let argsList = runOpts.overrideArgsList !== undefined ? runOpts.overrideArgsList : directives.argsList;
    let stdinLines = runOpts.overrideStdinLines !== undefined ? runOpts.overrideStdinLines : directives.stdinLines;
    let hasStdinDirective =
      runOpts.overrideHasStdin !== undefined ? runOpts.overrideHasStdin : directives.hasStdinDirective;
    const outputFormat =
      runOpts.overrideOutputFormat !== undefined ? runOpts.overrideOutputFormat : directives.outputFormat;

    // First-time prompt when Python script uses argparse / sys.argv and has no # @args directive yet
    if (
      langSpec.kind === "python" &&
      !runOpts.skipMissingArgsPrompt &&
      hints.usesArgs &&
      !directives.hasArgsDirective
    ) {
      const askRes = await openMissingArgsDialog({ i18n: this.i18n });
      if (!askRes || askRes.action !== "run") {
        return;
      }
      argsRaw = askRes.argsRaw;
      argsList = askRes.argsList;
      if (askRes.saveDirective) {
        code = upsertDirectivesInCode(code, {
          commentPrefix: langSpec.commentPrefix || "#",
          updateArgs: true,
          argsRaw
        });
        await updateCodeBlockSource(blockId, codeBlockEl, code);
      }
    }

    let engine;
    try {
      if (langSpec.kind === "python") {
        engine = this.resolvePythonEngine();
      } else if (langSpec.kind === "javascript") {
        engine = await this.resolveJsEngine(langSpec);
      } else {
        if (!isLocalPythonAvailable()) {
          throw new Error((this.i18n.desktopOnlyLanguage || "{lang} requires Desktop").replace("{lang}", langSpec.label));
        }
        engine = "local-generic";
      }
    } catch (err) {
      showMessage(err && err.message ? err.message : String(err), 5000, "error");
      return;
    }

    const abortController = new AbortController();
    this.runningTasks.set(blockId, abortController);
    this.updateButtonVisual(codeBlockEl, "running", this.i18n.running, langSpec);

    const stdinToAppend = [];
    let outputFlushChain = Promise.resolve();
    let lastFlushedSnapshot = "";

    const onPartialOutput = (partial) => {
      const snapshot = (partial.stdout || "") + "\0" + (partial.stderr || "");
      if (!snapshot || snapshot === lastFlushedSnapshot) {
        return outputFlushChain;
      }
      lastFlushedSnapshot = snapshot;
      outputFlushChain = outputFlushChain.then(async () => {
        try {
          const partialResult = {
            engine: partial.engine || engine,
            langLabel: langSpec.label,
            ok: true,
            running: true,
            stdout: partial.stdout || "",
            stderr: partial.stderr || "",
            images: [],
            exitCode: 0,
            durationMs: partial.durationMs || 0,
            timedOut: false,
            aborted: false,
            argsRaw,
            outputFormat
          };
          const outputSpec = buildOutputSpec(partialResult, [], [], this.config, this.i18n);
          const curEl =
            document.querySelector('.protyle-wysiwyg .code-block[data-node-id="' + blockId + '"]') || codeBlockEl;
          await upsertOutputBlock(blockId, curEl, outputSpec, "running", this.outputIdCache);
        } catch (_) {}
      });
      return outputFlushChain;
    };

    const onStatus = (phase) => {
      const currentEl =
        document.querySelector('.protyle-wysiwyg .code-block[data-node-id="' + blockId + '"]') || codeBlockEl;
      if (phase === "loading") {
        this.updateButtonVisual(currentEl, "running", this.i18n.loadingPyodide, langSpec);
      } else if (phase === "packages") {
        this.updateButtonVisual(currentEl, "running", this.i18n.installingPackages, langSpec);
      } else if (phase === "font") {
        this.updateButtonVisual(currentEl, "running", this.i18n.loadingFont || this.i18n.loadingPyodide, langSpec);
      } else if (phase === "compiling") {
        this.updateButtonVisual(currentEl, "running", this.i18n.compiling, langSpec);
      } else if (phase === "waiting_input") {
        this.updateButtonVisual(currentEl, "running", this.i18n.waitingInput, langSpec);
      } else {
        this.updateButtonVisual(currentEl, "running", this.i18n.running, langSpec);
      }
    };

    const onInputRequest = async ({ prompt, stdoutSoFar }) => {
      const reply = await openLiveInputDialog({
        prompt,
        stdoutSoFar,
        signal: abortController.signal,
        i18n: this.i18n
      });
      if (reply && reply.action === "value" && reply.saveToStdin) {
        stdinToAppend.push(reply.value);
      }
      return reply;
    };

    try {
      let result;
      if (engine === "local") {
        result = await runLocalPython(code, this.config, {
          signal: abortController.signal,
          onStatus,
          onPartialOutput,
          args: argsList,
          stdinLines,
          hasStdinDirective,
          onInputRequest
        });
      } else if (engine === "pyodide") {
        result = await runPyodide(code, this.config, {
          signal: abortController.signal,
          onStatus,
          onPartialOutput,
          args: argsList,
          stdinLines,
          hasStdinDirective,
          allowLivePrompt: hints.usesInput
        });
      } else if (engine === "js-worker") {
        result = await runJsSandbox(code, this.config, {
          signal: abortController.signal,
          args: argsList,
          stdinLines
        });
      } else {
        result = await runGenericLocal(code, langSpec, this.config, {
          signal: abortController.signal,
          onStatus,
          args: argsList,
          stdinLines
        });
        // Fallback to built-in JS Worker sandbox if local node binary fails to spawn (e.g. ENOENT)
        if (
          langSpec.kind === "javascript" &&
          !result.ok &&
          /ENOENT|not found in PATH/i.test(result.stderr || "")
        ) {
          result = await runJsSandbox(code, this.config, {
            signal: abortController.signal,
            args: argsList,
            stdinLines
          });
        }
      }

      await outputFlushChain;
      result.argsRaw = argsRaw;
      result.outputFormat = outputFormat;
      result.langLabel = langSpec.label;

      const { uploaded, errors: uploadErrors } = await uploadPngAssets(result.images);
      const statusAttr = result.timedOut || result.aborted ? "stopped" : result.ok ? "ok" : "error";
      const outputSpec = buildOutputSpec(result, uploaded, uploadErrors, this.config, this.i18n);

      const latestEl =
        document.querySelector('.protyle-wysiwyg .code-block[data-node-id="' + blockId + '"]') || codeBlockEl;
      await upsertOutputBlock(blockId, latestEl, outputSpec, statusAttr, this.outputIdCache);

      if (stdinToAppend.length > 0) {
        let nextCode = code;
        for (const line of stdinToAppend) {
          nextCode = upsertDirectivesInCode(nextCode, {
            commentPrefix: langSpec.commentPrefix || "#",
            appendStdinLine: line
          });
        }
        await updateCodeBlockSource(blockId, latestEl, nextCode);
      }

      if (result.aborted) {
        showMessage(this.i18n.stoppedByUser, 2500, "info");
      } else if (result.timedOut) {
        showMessage(this.i18n.timedOut, 4000, "error");
      } else if (!result.ok) {
        showMessage(this.i18n.runFailed, 3000, "error");
      }
    } catch (err) {
      showMessage(this.i18n.runFailed + ": " + (err && err.message ? err.message : String(err)), 5000, "error");
    } finally {
      this.runningTasks.delete(blockId);
      const latestEl =
        document.querySelector('.protyle-wysiwyg .code-block[data-node-id="' + blockId + '"]') || codeBlockEl;
      this.updateButtonVisual(latestEl, "idle", null, langSpec);
    }
  }

  async handleClearOutput(codeBlockEl) {
    const blockId = codeBlockEl && codeBlockEl.getAttribute("data-node-id");
    if (!blockId) return;
    try {
      const deleted = await deleteLinkedOutputBlock(blockId, codeBlockEl, this.outputIdCache);
      showMessage(deleted ? this.i18n.outputCleared : this.i18n.noOutputToClear, 2500, "info");
    } catch (err) {
      showMessage(err && err.message ? err.message : String(err), 4000, "error");
    }
  }

  findActiveSupportedCodeBlock(eventTarget) {
    let node = eventTarget && eventTarget.nodeType === 1 ? eventTarget : null;
    let codeBlockEl = node && node.closest ? node.closest(".code-block") : null;
    if (!codeBlockEl) {
      const sel = window.getSelection();
      let anchor = sel && sel.rangeCount > 0 ? sel.anchorNode : null;
      if (anchor && anchor.nodeType === 3) {
        anchor = anchor.parentElement;
      }
      codeBlockEl = anchor && anchor.closest ? anchor.closest(".code-block") : null;
    }
    if (!codeBlockEl || !this.getCodeBlockLangSpec(codeBlockEl)) {
      return null;
    }
    return codeBlockEl;
  }

  handleKeyDown(ev) {
    if (!ev || ev.isComposing || ev.repeat) return;
    if (ev.key !== "Enter") return;
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey) return;

    const codeBlockEl = this.findActiveSupportedCodeBlock(ev.target);
    if (!codeBlockEl) return;

    ev.preventDefault();
    ev.stopPropagation();
    if (typeof ev.stopImmediatePropagation === "function") {
      ev.stopImmediatePropagation();
    }
    this.handleRunOrStop(codeBlockEl);
  }

  runCodeBlockAtSelection() {
    const codeBlockEl = this.findActiveSupportedCodeBlock(null);
    if (!codeBlockEl) {
      showMessage(this.i18n.notInSupportedBlock, 2500, "info");
      return;
    }
    this.handleRunOrStop(codeBlockEl);
  }
}

module.exports = {
  PythonCodeBlockController
};
