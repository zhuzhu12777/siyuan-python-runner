const CONFIG_FILE = "config.json";
const ATTR_OUTPUT_FOR = "custom-py-output-for";
const ATTR_OUTPUT_STATUS = "custom-py-output-status";
const MAX_OUTPUT_CHARS = 200000;

const PYTHON_LANGS = new Set(["python", "py", "python3", "py3"]);

const DEFAULT_CONFIG = {
  engineMode: "auto", // "auto" | "local" | "pyodide"
  pythonPath: "auto",
  workDir: "",
  timeoutSec: 30,
  pyodideUrl: "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/",
  pyodideFontUrl: "https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf",
  outputStyle: "callout", // "callout" | "blockquote" | "code"
  stdoutFormat: "auto", // "auto" | "markdown" | "code"
  showMeta: true,
  hideInputEcho: false,
  capturePlots: true,
  plotDpi: 150,
  enableMultiLang: true,
  disabledLanguages: "",
  customLanguages: "[]"
};

const SVG_PLAY =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.8v10.4c0 .6.65.97 1.17.66l8.33-5.2a.78.78 0 0 0 0-1.32L5.17 2.14A.78.78 0 0 0 4 2.8z"/></svg>';

const SVG_STOP =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.4"/></svg>';

const SVG_PARAMS =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.25a.75.75 0 0 1 .75-.75h5.6a2.25 2.25 0 0 1 4.3 0h.6a.75.75 0 0 1 0 1.5h-.6a2.25 2.25 0 0 1-4.3 0h-5.6A.75.75 0 0 1 2 4.25zm8.5-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5zM2 11.75a.75.75 0 0 1 .75-.75h.6a2.25 2.25 0 0 1 4.3 0h5.6a.75.75 0 0 1 0 1.5h-5.6a2.25 2.25 0 0 1-4.3 0h-.6a.75.75 0 0 1-.75-.75zm3.5-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5z"/></svg>';

const SVG_TRASH =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.2 2h3.6c.44 0 .8.36.8.8V3.5h2.6a.6.6 0 1 1 0 1.2h-.65l-.68 8.35A1.4 1.4 0 0 1 10.48 14H5.52a1.4 1.4 0 0 1-1.39-1.25L3.45 4.7H2.8a.6.6 0 1 1 0-1.2h2.6v-.7c0-.44.36-.8.8-.8zm.4 1.5h2.8v-.3H6.6v.3zM4.66 4.7l.65 7.95c.02.1.1.15.21.15h4.96c.11 0 .19-.06.21-.15l.65-7.95H4.66z"/></svg>';

function normalizeConfig(raw) {
  const cfg = Object.assign({}, DEFAULT_CONFIG, raw || {});
  if (!["auto", "local", "pyodide"].includes(cfg.engineMode)) {
    cfg.engineMode = DEFAULT_CONFIG.engineMode;
  }
  if (!["callout", "blockquote", "code"].includes(cfg.outputStyle)) {
    cfg.outputStyle = DEFAULT_CONFIG.outputStyle;
  }
  if (!["auto", "markdown", "code"].includes(cfg.stdoutFormat)) {
    cfg.stdoutFormat = DEFAULT_CONFIG.stdoutFormat;
  }
  cfg.pythonPath = typeof cfg.pythonPath === "string" && cfg.pythonPath.trim()
    ? cfg.pythonPath.trim()
    : "auto";
  cfg.workDir = typeof cfg.workDir === "string" ? cfg.workDir.trim() : "";
  const timeout = Number(cfg.timeoutSec);
  cfg.timeoutSec = Number.isFinite(timeout) ? Math.min(600, Math.max(3, Math.round(timeout))) : 30;
  let pyUrl = typeof cfg.pyodideUrl === "string" && cfg.pyodideUrl.trim()
    ? cfg.pyodideUrl.trim()
    : DEFAULT_CONFIG.pyodideUrl;
  if (!pyUrl.endsWith("/")) pyUrl += "/";
  cfg.pyodideUrl = pyUrl;
  cfg.pyodideFontUrl = typeof cfg.pyodideFontUrl === "string"
    ? cfg.pyodideFontUrl.trim()
    : DEFAULT_CONFIG.pyodideFontUrl;
  cfg.showMeta = cfg.showMeta !== false;
  cfg.hideInputEcho = cfg.hideInputEcho === true;
  cfg.capturePlots = cfg.capturePlots !== false;
  const dpi = Number(cfg.plotDpi);
  cfg.plotDpi = Number.isFinite(dpi) ? Math.min(300, Math.max(72, Math.round(dpi))) : 150;
  cfg.enableMultiLang = cfg.enableMultiLang !== false;
  cfg.disabledLanguages = typeof cfg.disabledLanguages === "string" ? cfg.disabledLanguages.trim() : "";
  if (typeof cfg.customLanguages === "string") {
    cfg.customLanguages = cfg.customLanguages.trim() || "[]";
  } else if (Array.isArray(cfg.customLanguages)) {
    cfg.customLanguages = JSON.stringify(cfg.customLanguages, null, 2);
  } else {
    cfg.customLanguages = "[]";
  }
  return cfg;
}

module.exports = {
  CONFIG_FILE,
  ATTR_OUTPUT_FOR,
  ATTR_OUTPUT_STATUS,
  MAX_OUTPUT_CHARS,
  PYTHON_LANGS,
  DEFAULT_CONFIG,
  SVG_PLAY,
  SVG_STOP,
  SVG_PARAMS,
  SVG_TRASH,
  normalizeConfig
};
