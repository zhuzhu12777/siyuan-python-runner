// Pluggable language registry for Python + Multi-Language Code Runner.
// Built-in specs cover common interpreted and compiled languages, and users can
// add or override languages via config.customLanguages JSON.

const BUILTIN_LANGUAGES = [
  {
    id: "python",
    label: "Python",
    aliases: ["python", "py", "python3", "py3"],
    ext: ".py",
    commentPrefix: "#",
    kind: "python",
    webSupported: true
  },
  {
    id: "javascript",
    label: "JavaScript",
    aliases: ["javascript", "js", "mjs", "cjs", "node"],
    ext: ".js",
    commentPrefix: "//",
    kind: "javascript",
    webSupported: true,
    runCandidates: ["node {file}"]
  },
  {
    id: "typescript",
    label: "TypeScript",
    aliases: ["typescript", "ts"],
    ext: ".ts",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    runCandidates: [
      "tsx {file}",
      "ts-node {file}",
      "bun run {file}",
      "deno run --allow-all {file}",
      "node --experimental-strip-types {file}"
    ]
  },
  {
    id: "shell",
    label: "Shell",
    aliases: ["bash", "sh", "shell", "zsh"],
    ext: ".sh",
    commentPrefix: "#",
    kind: "generic",
    webSupported: false,
    runCandidates: ["bash {file}", "sh {file}"]
  },
  {
    id: "powershell",
    label: "PowerShell",
    aliases: ["powershell", "ps1", "pwsh"],
    ext: ".ps1",
    commentPrefix: "#",
    kind: "generic",
    webSupported: false,
    runCandidates: [
      "pwsh -NoProfile -File {file}",
      "powershell -NoProfile -ExecutionPolicy Bypass -File {file}"
    ]
  },
  {
    id: "batch",
    label: "Batch",
    aliases: ["bat", "cmd", "dos"],
    ext: ".bat",
    commentPrefix: "::",
    kind: "generic",
    webSupported: false,
    runCandidates: ["cmd /c {file}"]
  },
  {
    id: "c",
    label: "C",
    aliases: ["c"],
    ext: ".c",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    compileCandidates: [
      "gcc -O2 -Wall {file} -o {out} -lm",
      "clang -O2 -Wall {file} -o {out} -lm",
      "cc -O2 {file} -o {out} -lm"
    ],
    runCandidates: ["{out}"]
  },
  {
    id: "cpp",
    label: "C++",
    aliases: ["cpp", "c++", "cxx", "cc"],
    ext: ".cpp",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    compileCandidates: [
      "g++ -std=c++17 -O2 -Wall {file} -o {out}",
      "clang++ -std=c++17 -O2 -Wall {file} -o {out}",
      "c++ -std=c++17 -O2 {file} -o {out}"
    ],
    runCandidates: ["{out}"]
  },
  {
    id: "go",
    label: "Go",
    aliases: ["go", "golang"],
    ext: ".go",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    runCandidates: ["go run {file}"]
  },
  {
    id: "rust",
    label: "Rust",
    aliases: ["rust", "rs"],
    ext: ".rs",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    compileCandidates: ["rustc {file} -o {out}"],
    runCandidates: ["{out}"]
  },
  {
    id: "java",
    label: "Java",
    aliases: ["java"],
    ext: ".java",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    javaSingleFile: true,
    runCandidates: ["java {file}"]
  },
  {
    id: "ruby",
    label: "Ruby",
    aliases: ["ruby", "rb"],
    ext: ".rb",
    commentPrefix: "#",
    kind: "generic",
    webSupported: false,
    runCandidates: ["ruby {file}"]
  },
  {
    id: "php",
    label: "PHP",
    aliases: ["php"],
    ext: ".php",
    commentPrefix: "//",
    kind: "generic",
    webSupported: false,
    runCandidates: ["php {file}"]
  },
  {
    id: "lua",
    label: "Lua",
    aliases: ["lua"],
    ext: ".lua",
    commentPrefix: "--",
    kind: "generic",
    webSupported: false,
    runCandidates: ["lua {file}", "luajit {file}"]
  },
  {
    id: "perl",
    label: "Perl",
    aliases: ["perl", "pl"],
    ext: ".pl",
    commentPrefix: "#",
    kind: "generic",
    webSupported: false,
    runCandidates: ["perl {file}"]
  },
  {
    id: "r",
    label: "R",
    aliases: ["r", "rscript"],
    ext: ".R",
    commentPrefix: "#",
    kind: "generic",
    webSupported: false,
    runCandidates: ["Rscript {file}"]
  }
];

function parseCustomLanguagesJson(raw) {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (!str) return { ok: true, items: [] };
  let parsed;
  try {
    parsed = JSON.parse(str);
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : "Invalid JSON", items: [] };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, error: "Custom languages config must be a JSON array", items: [] };
  }

  const items = [];
  for (let i = 0; i < parsed.length; i++) {
    const entry = parsed[i];
    if (!entry || typeof entry !== "object") {
      return { ok: false, error: "Entry #" + (i + 1) + " must be an object", items: [] };
    }
    const id = String(entry.id || entry.lang || "").trim().toLowerCase();
    const runStr = typeof entry.run === "string" ? entry.run.trim() : "";
    const runArr = Array.isArray(entry.runCandidates)
      ? entry.runCandidates.map((s) => String(s).trim()).filter(Boolean)
      : runStr
      ? [runStr]
      : [];
    if (!id) {
      return { ok: false, error: "Entry #" + (i + 1) + " is missing 'id'", items: [] };
    }
    if (runArr.length === 0) {
      return { ok: false, error: "Entry '" + id + "' is missing 'run' command", items: [] };
    }
    const aliases = Array.isArray(entry.aliases) && entry.aliases.length > 0
      ? entry.aliases.map((a) => String(a).trim().toLowerCase()).filter(Boolean)
      : [id];
    if (!aliases.includes(id)) aliases.unshift(id);

    const compileStr = typeof entry.compile === "string" ? entry.compile.trim() : "";
    const compileArr = Array.isArray(entry.compileCandidates)
      ? entry.compileCandidates.map((s) => String(s).trim()).filter(Boolean)
      : compileStr
      ? [compileStr]
      : undefined;

    let ext = typeof entry.ext === "string" && entry.ext.trim() ? entry.ext.trim() : "." + id;
    if (!ext.startsWith(".")) ext = "." + ext;

    items.push({
      id,
      label: String(entry.label || id).trim(),
      aliases,
      ext,
      commentPrefix: typeof entry.commentPrefix === "string" && entry.commentPrefix.trim()
        ? entry.commentPrefix.trim()
        : "#",
      kind: "generic",
      webSupported: false,
      compileCandidates: compileArr,
      runCandidates: runArr,
      isCustom: true
    });
  }
  return { ok: true, items };
}

function parseDisabledSet(disabledStr) {
  const set = new Set();
  if (!disabledStr || typeof disabledStr !== "string") return set;
  disabledStr
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .forEach((s) => set.add(s));
  return set;
}

function resolveLanguageSpec(langTag, config) {
  const normalized = (langTag || "").trim().toLowerCase();
  if (!normalized) return null;

  const cfg = config || {};
  const disabled = parseDisabledSet(cfg.disabledLanguages);

  // Check custom languages first (allows overriding built-in language commands)
  if (cfg.enableMultiLang !== false) {
    const customParsed = parseCustomLanguagesJson(cfg.customLanguages);
    if (customParsed.ok) {
      for (const spec of customParsed.items) {
        if (spec.aliases.includes(normalized)) {
          if (disabled.has(spec.id) || disabled.has(normalized)) return null;
          return spec;
        }
      }
    }
  }

  for (const spec of BUILTIN_LANGUAGES) {
    if (spec.aliases.includes(normalized)) {
      if (spec.id !== "python" && cfg.enableMultiLang === false) {
        return null;
      }
      if (disabled.has(spec.id) || disabled.has(normalized)) {
        return null;
      }
      return spec;
    }
  }

  return null;
}

module.exports = {
  BUILTIN_LANGUAGES,
  parseCustomLanguagesJson,
  resolveLanguageSpec
};
