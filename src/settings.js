const { Setting, showMessage } = require("siyuan");
const { normalizeConfig } = require("./constants");
const { parseCustomLanguagesJson } = require("./languages");
const { testLocalPython, clearCachedPython } = require("./engine_local");
const { clearGenericCommandCache } = require("./engine_generic_local");

function createPluginSetting(plugin) {
  const i18n = plugin.i18n;
  const refs = {};

  const setting = new Setting({
    confirmCallback: async () => {
      const customRaw = refs.customLanguages ? refs.customLanguages.value.trim() : "[]";
      const customCheck = parseCustomLanguagesJson(customRaw);
      if (!customCheck.ok) {
        showMessage(i18n.settingsCustomLanguagesInvalid + customCheck.error, 5000, "error");
        return;
      }
      const next = normalizeConfig({
        engineMode: refs.engineMode.value,
        pythonPath: refs.pythonPath.value,
        workDir: refs.workDir.value,
        timeoutSec: Number(refs.timeoutSec.value),
        pyodideUrl: refs.pyodideUrl.value,
        pyodideFontUrl: refs.pyodideFontUrl.value,
        outputStyle: refs.outputStyle.value,
        stdoutFormat: refs.stdoutFormat.value,
        showMeta: refs.showMeta.checked,
        hideInputEcho: refs.hideInputEcho.checked,
        capturePlots: refs.capturePlots.checked,
        plotDpi: Number(refs.plotDpi.value),
        enableMultiLang: refs.enableMultiLang.checked,
        disabledLanguages: refs.disabledLanguages.value,
        customLanguages: customRaw || "[]"
      });
      clearCachedPython();
      clearGenericCommandCache();
      await plugin.updateConfig(next);
      showMessage(i18n.settingsSaved, 2500, "info");
    }
  });

  // 1. Engine mode
  setting.addItem({
    title: i18n.settingsEngineMode,
    description: i18n.settingsEngineModeDesc,
    createActionElement: () => {
      const sel = document.createElement("select");
      sel.className = "b3-select fn__size200";
      const options = [
        ["auto", i18n.engineModeAuto],
        ["local", i18n.engineModeLocal],
        ["pyodide", i18n.engineModePyodide]
      ];
      options.forEach(([val, label]) => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        sel.appendChild(opt);
      });
      sel.value = plugin.config.engineMode;
      refs.engineMode = sel;
      return sel;
    }
  });

  // 2. Local Python path + Test button
  setting.addItem({
    title: i18n.settingsPythonPath,
    description: i18n.settingsPythonPathDesc,
    direction: "column",
    createActionElement: () => {
      const wrap = document.createElement("div");
      wrap.className = "fn__block";

      const row = document.createElement("div");
      row.className = "sy-py-setting-row";

      const input = document.createElement("input");
      input.type = "text";
      input.className = "b3-text-field";
      input.placeholder = "auto";
      input.value = plugin.config.pythonPath;
      refs.pythonPath = input;

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "b3-button b3-button--outline fn__flex-shrink";
      btn.textContent = i18n.settingsTestPython;

      const resultEl = document.createElement("div");
      resultEl.className = "sy-py-setting-test-result";

      btn.addEventListener("click", async () => {
        btn.disabled = true;
        resultEl.className = "sy-py-setting-test-result";
        resultEl.textContent = "...";
        const res = await testLocalPython(input.value);
        btn.disabled = false;
        if (res.ok) {
          resultEl.className = "sy-py-setting-test-result sy-py-setting-test-result--ok";
          resultEl.textContent = i18n.settingsTestPythonOk + res.version + " (" + res.command + ")";
        } else {
          resultEl.className = "sy-py-setting-test-result sy-py-setting-test-result--err";
          resultEl.textContent = i18n.settingsTestPythonFail + res.error;
        }
      });

      row.appendChild(input);
      row.appendChild(btn);
      wrap.appendChild(row);
      wrap.appendChild(resultEl);
      return wrap;
    }
  });

  // 3. Working directory
  setting.addItem({
    title: i18n.settingsWorkDir,
    description: i18n.settingsWorkDirDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "b3-text-field fn__size200";
      input.placeholder = "";
      input.value = plugin.config.workDir;
      refs.workDir = input;
      return input;
    }
  });

  // 4. Timeout
  setting.addItem({
    title: i18n.settingsTimeout,
    description: i18n.settingsTimeoutDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "3";
      input.max = "600";
      input.className = "b3-text-field fn__size200";
      input.value = String(plugin.config.timeoutSec);
      refs.timeoutSec = input;
      return input;
    }
  });

  // 5. Pyodide CDN URL
  setting.addItem({
    title: i18n.settingsPyodideUrl,
    description: i18n.settingsPyodideUrlDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "b3-text-field fn__size200";
      input.value = plugin.config.pyodideUrl;
      refs.pyodideUrl = input;
      return input;
    }
  });

  // 5b. Pyodide CJK font URL
  setting.addItem({
    title: i18n.settingsPyodideFontUrl,
    description: i18n.settingsPyodideFontUrlDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "b3-text-field fn__size200";
      input.value = plugin.config.pyodideFontUrl || "";
      refs.pyodideFontUrl = input;
      return input;
    }
  });

  // 6. Output block style
  setting.addItem({
    title: i18n.settingsOutputStyle,
    description: i18n.settingsOutputStyleDesc,
    createActionElement: () => {
      const sel = document.createElement("select");
      sel.className = "b3-select fn__size200";
      const options = [
        ["callout", i18n.styleCallout],
        ["blockquote", i18n.styleBlockquote],
        ["code", i18n.styleCode]
      ];
      options.forEach(([val, label]) => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        sel.appendChild(opt);
      });
      sel.value = plugin.config.outputStyle;
      refs.outputStyle = sel;
      return sel;
    }
  });

  // 6b. Stdout rendering mode (auto / markdown / code)
  setting.addItem({
    title: i18n.settingsStdoutFormat,
    description: i18n.settingsStdoutFormatDesc,
    createActionElement: () => {
      const sel = document.createElement("select");
      sel.className = "b3-select fn__size200";
      const options = [
        ["auto", i18n.stdoutFormatAuto],
        ["markdown", i18n.stdoutFormatMarkdown],
        ["code", i18n.stdoutFormatCode]
      ];
      options.forEach(([val, label]) => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        sel.appendChild(opt);
      });
      sel.value = plugin.config.stdoutFormat;
      refs.stdoutFormat = sel;
      return sel;
    }
  });

  // 7. Show execution metadata
  setting.addItem({
    title: i18n.settingsShowMeta,
    description: i18n.settingsShowMetaDesc,
    createActionElement: () => {
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "b3-switch fn__flex-center";
      chk.checked = !!plugin.config.showMeta;
      refs.showMeta = chk;
      return chk;
    }
  });

  // 7b. Hide input echo
  setting.addItem({
    title: i18n.settingsHideInputEcho,
    description: i18n.settingsHideInputEchoDesc,
    createActionElement: () => {
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "b3-switch fn__flex-center";
      chk.checked = !!plugin.config.hideInputEcho;
      refs.hideInputEcho = chk;
      return chk;
    }
  });

  // 8. Auto capture plots
  setting.addItem({
    title: i18n.settingsCapturePlots,
    description: i18n.settingsCapturePlotsDesc,
    createActionElement: () => {
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "b3-switch fn__flex-center";
      chk.checked = !!plugin.config.capturePlots;
      refs.capturePlots = chk;
      return chk;
    }
  });

  // 9. Plot DPI
  setting.addItem({
    title: i18n.settingsPlotDpi,
    description: i18n.settingsPlotDpiDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "number";
      input.min = "72";
      input.max = "300";
      input.className = "b3-text-field fn__size200";
      input.value = String(plugin.config.plotDpi);
      refs.plotDpi = input;
      return input;
    }
  });

  // 10. Enable multi-language support
  setting.addItem({
    title: i18n.settingsEnableMultiLang,
    description: i18n.settingsEnableMultiLangDesc,
    createActionElement: () => {
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "b3-switch fn__flex-center";
      chk.checked = plugin.config.enableMultiLang !== false;
      refs.enableMultiLang = chk;
      return chk;
    }
  });

  // 11. Disabled languages list
  setting.addItem({
    title: i18n.settingsDisabledLanguages,
    description: i18n.settingsDisabledLanguagesDesc,
    createActionElement: () => {
      const input = document.createElement("input");
      input.type = "text";
      input.className = "b3-text-field fn__size200";
      input.placeholder = "bash,batch";
      input.value = plugin.config.disabledLanguages || "";
      refs.disabledLanguages = input;
      return input;
    }
  });

  // 12. Custom language commands JSON
  setting.addItem({
    title: i18n.settingsCustomLanguages,
    description: i18n.settingsCustomLanguagesDesc,
    direction: "column",
    createActionElement: () => {
      const ta = document.createElement("textarea");
      ta.className = "b3-text-field fn__block sy-py-dialog-textarea";
      ta.placeholder = '[{"id":"verilog","label":"Verilog","aliases":["verilog","v"],"ext":".v","commentPrefix":"//","compile":"iverilog -o {out} {file}","run":"vvp {out}"}]';
      ta.value = plugin.config.customLanguages || "[]";
      refs.customLanguages = ta;
      return ta;
    }
  });

  // Keep controls synced whenever settings dialog opens
  const originalOpen = setting.open.bind(setting);
  setting.open = (name) => {
    if (refs.engineMode) refs.engineMode.value = plugin.config.engineMode;
    if (refs.pythonPath) refs.pythonPath.value = plugin.config.pythonPath;
    if (refs.workDir) refs.workDir.value = plugin.config.workDir;
    if (refs.timeoutSec) refs.timeoutSec.value = String(plugin.config.timeoutSec);
    if (refs.pyodideUrl) refs.pyodideUrl.value = plugin.config.pyodideUrl;
    if (refs.pyodideFontUrl) refs.pyodideFontUrl.value = plugin.config.pyodideFontUrl || "";
    if (refs.outputStyle) refs.outputStyle.value = plugin.config.outputStyle;
    if (refs.stdoutFormat) refs.stdoutFormat.value = plugin.config.stdoutFormat;
    if (refs.showMeta) refs.showMeta.checked = !!plugin.config.showMeta;
    if (refs.hideInputEcho) refs.hideInputEcho.checked = !!plugin.config.hideInputEcho;
    if (refs.capturePlots) refs.capturePlots.checked = !!plugin.config.capturePlots;
    if (refs.plotDpi) refs.plotDpi.value = String(plugin.config.plotDpi);
    if (refs.enableMultiLang) refs.enableMultiLang.checked = plugin.config.enableMultiLang !== false;
    if (refs.disabledLanguages) refs.disabledLanguages.value = plugin.config.disabledLanguages || "";
    if (refs.customLanguages) refs.customLanguages.value = plugin.config.customLanguages || "[]";
    return originalOpen(name);
  };

  return setting;
}

module.exports = {
  createPluginSetting
};
