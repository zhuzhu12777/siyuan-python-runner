const { Dialog } = require("siyuan");
const { splitShellArgs } = require("./params");

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openParamsDialog(options) {
  const { argsRaw, stdinLines, outputFormat, i18n } = options;
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const dialog = new Dialog({
      title: i18n.dialogParamsTitle,
      width: "560px",
      content:
        '<div class="sy-py-dialog-body">' +
        '  <div class="sy-py-dialog-field">' +
        '    <label class="sy-py-dialog-label">' + escapeHtml(i18n.dialogArgsLabel) + "</label>" +
        '    <input type="text" class="b3-text-field fn__block sy-py-dialog-code-input" data-role="args" placeholder="' +
        escapeHtml(i18n.dialogArgsPlaceholder) + '" />' +
        "  </div>" +
        '  <div class="sy-py-dialog-field">' +
        '    <label class="sy-py-dialog-label">' + escapeHtml(i18n.dialogStdinLabel) + "</label>" +
        '    <textarea class="b3-text-field fn__block sy-py-dialog-textarea" data-role="stdin" placeholder="' +
        escapeHtml(i18n.dialogStdinPlaceholder) + '"></textarea>' +
        "  </div>" +
        '  <div class="sy-py-dialog-field">' +
        '    <label class="sy-py-dialog-label">' + escapeHtml(i18n.dialogOutputFormatLabel) + "</label>" +
        '    <select class="b3-select fn__block" data-role="output-format">' +
        '      <option value="">' + escapeHtml(i18n.stdoutFormatInherit) + "</option>" +
        '      <option value="auto">' + escapeHtml(i18n.stdoutFormatAuto) + "</option>" +
        '      <option value="markdown">' + escapeHtml(i18n.stdoutFormatMarkdown) + "</option>" +
        '      <option value="code">' + escapeHtml(i18n.stdoutFormatCode) + "</option>" +
        "    </select>" +
        "  </div>" +
        '  <div class="sy-py-dialog-error" data-role="error"></div>' +
        "</div>" +
        '<div class="sy-py-dialog-footer">' +
        '  <button type="button" class="b3-button b3-button--cancel" data-role="cancel">' +
        escapeHtml(i18n.dialogCancel) + "</button>" +
        '  <button type="button" class="b3-button b3-button--outline" data-role="save">' +
        escapeHtml(i18n.dialogSaveOnly) + "</button>" +
        '  <button type="button" class="b3-button b3-button--text" data-role="save-run">' +
        escapeHtml(i18n.dialogSaveAndRun) + "</button>" +
        "</div>",
      destroyCallback: () => {
        done({ action: "cancel" });
      }
    });

    const el = dialog.element;
    const argsInput = el.querySelector('[data-role="args"]');
    const stdinInput = el.querySelector('[data-role="stdin"]');
    const outFmtSelect = el.querySelector('[data-role="output-format"]');
    const errEl = el.querySelector('[data-role="error"]');
    const cancelBtn = el.querySelector('[data-role="cancel"]');
    const saveBtn = el.querySelector('[data-role="save"]');
    const saveRunBtn = el.querySelector('[data-role="save-run"]');

    argsInput.value = argsRaw || "";
    stdinInput.value = Array.isArray(stdinLines) && stdinLines.length > 0 ? stdinLines.join("\n") : "";
    if (outFmtSelect) {
      outFmtSelect.value = outputFormat || "";
    }

    const submit = (action) => {
      const parsed = splitShellArgs(argsInput.value);
      if (!parsed.ok) {
        errEl.textContent = i18n.invalidArgsQuotes + parsed.error;
        argsInput.focus();
        return;
      }
      const rawStdin = stdinInput.value.replace(/\r\n/g, "\n");
      const nextStdinLines = rawStdin.length > 0 ? rawStdin.split("\n") : [];
      done({
        action,
        argsRaw: argsInput.value.trim(),
        argsList: parsed.args,
        stdinLines: nextStdinLines,
        outputFormat: outFmtSelect ? outFmtSelect.value : ""
      });
      dialog.destroy();
    };

    cancelBtn.addEventListener("click", () => {
      done({ action: "cancel" });
      dialog.destroy();
    });
    saveBtn.addEventListener("click", () => submit("save"));
    saveRunBtn.addEventListener("click", () => submit("save_and_run"));
    argsInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        submit("save_and_run");
      }
    });

    setTimeout(() => argsInput.focus(), 30);
  });
}

function openMissingArgsDialog(options) {
  const { i18n } = options;
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const dialog = new Dialog({
      title: i18n.dialogMissingArgsTitle,
      width: "540px",
      content:
        '<div class="sy-py-dialog-body">' +
        '  <div class="sy-py-dialog-hint">' + escapeHtml(i18n.dialogMissingArgsHint) + "</div>" +
        '  <div class="sy-py-dialog-field">' +
        '    <label class="sy-py-dialog-label">' + escapeHtml(i18n.dialogArgsLabel) + "</label>" +
        '    <input type="text" class="b3-text-field fn__block sy-py-dialog-code-input" data-role="args" placeholder="' +
        escapeHtml(i18n.dialogArgsPlaceholder) + '" />' +
        "  </div>" +
        '  <label class="sy-py-dialog-checkbox">' +
        '    <input type="checkbox" data-role="remember" checked />' +
        "    <span>" + escapeHtml(i18n.dialogRememberArgs) + "</span>" +
        "  </label>" +
        '  <div class="sy-py-dialog-error" data-role="error"></div>' +
        "</div>" +
        '<div class="sy-py-dialog-footer">' +
        '  <button type="button" class="b3-button b3-button--cancel" data-role="cancel">' +
        escapeHtml(i18n.dialogCancel) + "</button>" +
        '  <button type="button" class="b3-button b3-button--text" data-role="run">' +
        escapeHtml(i18n.dialogRunNow) + "</button>" +
        "</div>",
      destroyCallback: () => {
        done({ action: "cancel" });
      }
    });

    const el = dialog.element;
    const argsInput = el.querySelector('[data-role="args"]');
    const rememberChk = el.querySelector('[data-role="remember"]');
    const errEl = el.querySelector('[data-role="error"]');
    const cancelBtn = el.querySelector('[data-role="cancel"]');
    const runBtn = el.querySelector('[data-role="run"]');

    const submit = () => {
      const parsed = splitShellArgs(argsInput.value);
      if (!parsed.ok) {
        errEl.textContent = i18n.invalidArgsQuotes + parsed.error;
        argsInput.focus();
        return;
      }
      done({
        action: "run",
        argsRaw: argsInput.value.trim(),
        argsList: parsed.args,
        saveDirective: !!rememberChk.checked
      });
      dialog.destroy();
    };

    cancelBtn.addEventListener("click", () => {
      done({ action: "cancel" });
      dialog.destroy();
    });
    runBtn.addEventListener("click", submit);
    argsInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        submit();
      }
    });

    setTimeout(() => argsInput.focus(), 30);
  });
}

function openLiveInputDialog(options) {
  const { prompt, stdoutSoFar, signal, i18n } = options;
  return new Promise((resolve) => {
    let settled = false;
    let dialog = null;

    const cleanup = () => {
      if (signal) {
        try { signal.removeEventListener("abort", onAbort); } catch (_) {}
      }
    };

    const done = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const onAbort = () => {
      done({ action: "abort" });
      if (dialog) {
        try { dialog.destroy(); } catch (_) {}
      }
    };

    if (signal && signal.aborted) {
      done({ action: "abort" });
      return;
    }

    const previewText = (stdoutSoFar || "").slice(-6000);
    const hasPreview = previewText.trim().length > 0;
    const promptDisplay = (prompt && prompt.trim()) ? prompt.trim() : i18n.dialogLivePromptDefault;

    dialog = new Dialog({
      title: i18n.dialogLiveInputTitle,
      width: hasPreview ? "680px" : "520px",
      content:
        '<div class="sy-py-dialog-body">' +
        (hasPreview
          ? '<div class="sy-py-dialog-field">' +
            '  <label class="sy-py-dialog-label">' + escapeHtml(i18n.dialogLiveOutputPreview) + "</label>" +
            '  <pre class="sy-py-dialog-preview" data-role="preview"></pre>' +
            "</div>"
          : "") +
        '  <div class="sy-py-dialog-field">' +
        '    <div class="sy-py-dialog-prompt" data-role="prompt"></div>' +
        '    <input type="text" class="b3-text-field fn__block sy-py-dialog-code-input" data-role="value" placeholder="' +
        escapeHtml(i18n.dialogLiveInputPlaceholder) + '" />' +
        "  </div>" +
        '  <label class="sy-py-dialog-checkbox">' +
        '    <input type="checkbox" data-role="remember" />' +
        "    <span>" + escapeHtml(i18n.dialogRememberStdin) + "</span>" +
        "  </label>" +
        "</div>" +
        '<div class="sy-py-dialog-footer sy-py-dialog-footer--split">' +
        '  <button type="button" class="b3-button b3-button--cancel" data-role="abort">' +
        escapeHtml(i18n.dialogAbortRun) + "</button>" +
        '  <div class="sy-py-dialog-footer-group">' +
        '    <button type="button" class="b3-button b3-button--outline" data-role="eof">' +
        escapeHtml(i18n.dialogSendEof) + "</button>" +
        '    <button type="button" class="b3-button b3-button--text" data-role="send">' +
        escapeHtml(i18n.dialogSendInput) + "</button>" +
        "  </div>" +
        "</div>",
      destroyCallback: () => {
        done({ action: "abort" });
      }
    });

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    const el = dialog.element;
    const previewEl = el.querySelector('[data-role="preview"]');
    const promptEl = el.querySelector('[data-role="prompt"]');
    const valueInput = el.querySelector('[data-role="value"]');
    const rememberChk = el.querySelector('[data-role="remember"]');
    const abortBtn = el.querySelector('[data-role="abort"]');
    const eofBtn = el.querySelector('[data-role="eof"]');
    const sendBtn = el.querySelector('[data-role="send"]');

    if (previewEl) {
      previewEl.textContent = previewText;
      setTimeout(() => {
        previewEl.scrollTop = previewEl.scrollHeight;
      }, 20);
    }
    promptEl.textContent = promptDisplay;

    const sendValue = () => {
      done({
        action: "value",
        value: valueInput.value,
        saveToStdin: !!rememberChk.checked
      });
      dialog.destroy();
    };

    sendBtn.addEventListener("click", sendValue);
    eofBtn.addEventListener("click", () => {
      done({ action: "eof" });
      dialog.destroy();
    });
    abortBtn.addEventListener("click", () => {
      done({ action: "abort" });
      dialog.destroy();
    });
    valueInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.isComposing) {
        ev.preventDefault();
        sendValue();
      }
    });

    setTimeout(() => valueInput.focus(), 30);
  });
}

module.exports = {
  openParamsDialog,
  openMissingArgsDialog,
  openLiveInputDialog
};
