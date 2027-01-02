// Parser & writer for top-of-block parameter directives (@args / @stdin / @output)
// supporting multiple comment syntaxes (#, //, --, ::, ;) plus Python input hint detection.

const ARGS_RE = /^\s*(?:#|\/\/|--|::|;)\s*@args\b(?::[ \t]?|[ \t]+)?(.*)$/i;
const STDIN_RE = /^\s*(?:#|\/\/|--|::|;)\s*@stdin\b(?::[ \t]?|[ \t]+)?(.*)$/i;
const OUTPUT_RE = /^\s*(?:#|\/\/|--|::|;)\s*@output\b(?::[ \t]?|[ \t]+)?(.*)$/i;
const SHEBANG_RE = /^#!/;
const ENCODING_RE = /^\s*#.*coding[:=]\s*[-\w.]+/i;
const PHP_OPEN_RE = /^\s*<\?php\s*$/i;

function splitShellArgs(raw) {
  const str = (raw || "").trim();
  if (!str) {
    return { ok: true, args: [] };
  }

  const args = [];
  let cur = "";
  let hasToken = false;
  let quote = null;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === "\\") {
        if (i + 1 < str.length) {
          const nxt = str[i + 1];
          if (nxt === '"' || nxt === "\\" || nxt === "$" || nxt === "`") {
            cur += nxt;
            i += 1;
          } else {
            cur += ch;
          }
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(cur);
        cur = "";
        hasToken = false;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }

    if (ch === "\\") {
      hasToken = true;
      if (i + 1 < str.length) {
        cur += str[i + 1];
        i += 1;
      } else {
        cur += ch;
      }
      continue;
    }

    cur += ch;
    hasToken = true;
  }

  if (quote !== null) {
    return {
      ok: false,
      error: quote === "'" ? "unclosed single quote (')" : 'unclosed double quote (")',
      args: []
    };
  }

  if (hasToken) {
    args.push(cur);
  }
  return { ok: true, args };
}

function scanHeaderSection(lines) {
  let idx = 0;
  const prelude = [];
  if (idx < lines.length && SHEBANG_RE.test(lines[idx])) {
    prelude.push(lines[idx]);
    idx += 1;
  }
  if (idx < lines.length && ENCODING_RE.test(lines[idx])) {
    prelude.push(lines[idx]);
    idx += 1;
  }
  if (idx < lines.length && PHP_OPEN_RE.test(lines[idx])) {
    prelude.push(lines[idx]);
    idx += 1;
  }

  let hasArgsDirective = false;
  let argsRaw = "";
  let hasStdinDirective = false;
  const stdinLines = [];
  let hasOutputDirective = false;
  let outputFormat = "";
  let directiveEndIdx = idx;

  while (idx < lines.length) {
    const line = lines[idx];
    if (line.trim() === "") {
      idx += 1;
      continue;
    }
    const mArgs = line.match(ARGS_RE);
    if (mArgs) {
      hasArgsDirective = true;
      argsRaw = (mArgs[1] || "").trim();
      idx += 1;
      directiveEndIdx = idx;
      continue;
    }
    const mStdin = line.match(STDIN_RE);
    if (mStdin) {
      hasStdinDirective = true;
      stdinLines.push(mStdin[1] || "");
      idx += 1;
      directiveEndIdx = idx;
      continue;
    }
    const mOut = line.match(OUTPUT_RE);
    if (mOut) {
      const val = (mOut[1] || "").trim().toLowerCase();
      if (val === "md" || val === "markdown") {
        hasOutputDirective = true;
        outputFormat = "markdown";
      } else if (val === "code" || val === "text" || val === "plain") {
        hasOutputDirective = true;
        outputFormat = "code";
      } else if (val === "auto") {
        hasOutputDirective = true;
        outputFormat = "auto";
      }
      idx += 1;
      directiveEndIdx = idx;
      continue;
    }
    break;
  }

  return {
    prelude,
    directiveEndIdx,
    hasArgsDirective,
    argsRaw,
    hasStdinDirective,
    stdinLines,
    hasOutputDirective,
    outputFormat
  };
}

function parseDirectives(code) {
  const normalized = (code || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const header = scanHeaderSection(lines);
  const argsParsed = splitShellArgs(header.argsRaw);
  return {
    hasArgsDirective: header.hasArgsDirective,
    argsRaw: header.argsRaw,
    argsList: argsParsed.ok ? argsParsed.args : [],
    argsError: argsParsed.ok ? null : argsParsed.error,
    hasStdinDirective: header.hasStdinDirective,
    stdinLines: header.stdinLines,
    hasOutputDirective: header.hasOutputDirective,
    outputFormat: header.outputFormat
  };
}

function upsertDirectivesInCode(code, updates) {
  const opts = updates || {};
  const prefix = (opts.commentPrefix || "#").trim();
  const normalized = (code || "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const header = scanHeaderSection(lines);

  let nextHasArgs = header.hasArgsDirective;
  let nextArgsRaw = header.argsRaw;
  if (opts.updateArgs) {
    if (opts.removeArgs) {
      nextHasArgs = false;
      nextArgsRaw = "";
    } else {
      nextHasArgs = true;
      nextArgsRaw = (opts.argsRaw || "").trim();
    }
  }

  let nextStdinLines = header.stdinLines.slice();
  if (opts.updateStdin) {
    nextStdinLines = Array.isArray(opts.stdinLines) ? opts.stdinLines.slice() : [];
  }
  if (typeof opts.appendStdinLine === "string") {
    nextStdinLines.push(opts.appendStdinLine);
  }

  let nextOutputFormat = header.hasOutputDirective ? header.outputFormat : "";
  if (opts.updateOutputFormat) {
    nextOutputFormat = opts.outputFormat || "";
  }

  const outHeader = header.prelude.slice();
  if (nextHasArgs) {
    outHeader.push(nextArgsRaw ? prefix + " @args: " + nextArgsRaw : prefix + " @args:");
  }
  if (nextOutputFormat) {
    outHeader.push(prefix + " @output: " + nextOutputFormat);
  }
  for (const sLine of nextStdinLines) {
    outHeader.push(sLine.length > 0 ? prefix + " @stdin: " + sLine : prefix + " @stdin:");
  }

  const bodyLines = lines.slice(header.directiveEndIdx);
  while (bodyLines.length > 0 && bodyLines[0].trim() === "" && outHeader.length === 0) {
    bodyLines.shift();
  }

  return outHeader.concat(bodyLines).join("\n");
}

function stripPythonStringsAndComments(code) {
  const src = code || "";
  const out = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === "#") {
      while (i < n && src[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const triple = src.slice(i, i + 3) === ch + ch + ch;
      const delim = triple ? ch + ch + ch : ch;
      i += delim.length;
      while (i < n) {
        if (src[i] === "\\") {
          i += 2;
          continue;
        }
        if (triple) {
          if (src.slice(i, i + 3) === delim) {
            i += 3;
            break;
          }
          i += 1;
        } else {
          if (src[i] === ch || src[i] === "\n") {
            i += 1;
            break;
          }
          i += 1;
        }
      }
      out.push(" ");
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join("");
}

function detectInputHints(code, langId) {
  if (langId && langId !== "python") {
    return { usesArgs: false, usesInput: false };
  }
  const stripped = stripPythonStringsAndComments(code);
  return {
    usesArgs: /\bargparse\b|\bsys\.argv\b/.test(stripped),
    usesInput: /\binput\s*\(|\bsys\.stdin\b/.test(stripped)
  };
}

module.exports = {
  splitShellArgs,
  parseDirectives,
  upsertDirectivesInCode,
  stripPythonStringsAndComments,
  detectInputHints
};
