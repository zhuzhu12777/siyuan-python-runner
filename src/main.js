const { Plugin } = require("siyuan");
const { CONFIG_FILE, normalizeConfig } = require("./constants");
const { createPluginSetting } = require("./settings");
const { PythonCodeBlockController } = require("./ui");
const { disposePyodide } = require("./engine_pyodide");

class SiyuanPythonRunnerPlugin extends Plugin {
  async onload() {
    const saved = await this.loadData(CONFIG_FILE);
    this.config = normalizeConfig(saved);

    this.setting = createPluginSetting(this);
    this.controller = new PythonCodeBlockController(this);

    this._onProtyleLoaded = (ev) => {
      const el = ev && ev.detail && ev.detail.protyle && ev.detail.protyle.wysiwyg
        ? ev.detail.protyle.wysiwyg.element
        : ev && ev.detail && ev.detail.element
        ? ev.detail.element
        : document;
      this.controller.scanRoot(el);
    };

    this.eventBus.on("loaded-protyle-static", this._onProtyleLoaded);
    this.eventBus.on("loaded-protyle-dynamic", this._onProtyleLoaded);
    this.eventBus.on("switch-protyle", this._onProtyleLoaded);

    this.addCommand({
      langKey: "shortcutRun",
      hotkey: "⌘↩",
      editorCallback: () => {
        this.controller.runCodeBlockAtSelection();
      }
    });

    this.controller.startObserving();
  }

  async updateConfig(nextConfig) {
    this.config = normalizeConfig(nextConfig);
    await this.saveData(CONFIG_FILE, this.config);
    if (this.controller) {
      this.controller.scanRoot(document);
    }
  }

  onunload() {
    if (this._onProtyleLoaded) {
      this.eventBus.off("loaded-protyle-static", this._onProtyleLoaded);
      this.eventBus.off("loaded-protyle-dynamic", this._onProtyleLoaded);
      this.eventBus.off("switch-protyle", this._onProtyleLoaded);
    }
    if (this.controller) {
      this.controller.stopObserving();
    }
    disposePyodide();
  }
}

module.exports = SiyuanPythonRunnerPlugin;
