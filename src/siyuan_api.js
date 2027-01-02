const { ATTR_OUTPUT_FOR, ATTR_OUTPUT_STATUS } = require("./constants");

// Use native fetch directly instead of siyuan.fetchSyncPost so harmless internal probes
// (e.g., checking whether a cached block still exists) never trigger SiYuan's global
// "block not found" error toast in the top-right corner.
async function apiPost(endpoint, payload) {
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {})
  });
  return await resp.json();
}

function stripZeroWidth(str) {
  return (str || "").replace(/\u200b/g, "").replace(/\r\n/g, "\n");
}

function extractTextFromCodeElement(codeBlockEl) {
  if (!codeBlockEl) return "";
  const contentEl =
    codeBlockEl.querySelector('.hljs > [contenteditable="true"]') ||
    codeBlockEl.querySelector('[contenteditable="true"]') ||
    codeBlockEl.querySelector(".hljs");
  if (!contentEl) return "";

  const clone = contentEl.cloneNode(true);
  const lineNums = clone.querySelectorAll(".protyle-linenumber__rows");
  lineNums.forEach((n) => n.remove());
  const brs = clone.querySelectorAll("br");
  brs.forEach((br) => br.replaceWith("\n"));

  let text = stripZeroWidth(clone.textContent || "");
  if (text.endsWith("\n") && !text.endsWith("\n\n")) {
    text = text.slice(0, -1);
  }
  return text;
}

function parseKramdownCodeBlock(kramdown) {
  if (!kramdown) return "";
  const cleaned = stripZeroWidth(kramdown).trim();
  const match = cleaned.match(/^(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\n\1(?:\s*\{:[\s\S]*\})?$/);
  if (match) {
    return match[2];
  }
  return "";
}

async function updateCodeBlockSource(codeBlockId, codeBlockEl, newCode) {
  if (!codeBlockId) return false;
  let lang = "python";
  if (codeBlockEl) {
    const langEl = codeBlockEl.querySelector(".protyle-action .protyle-action__language");
    if (langEl && langEl.textContent && langEl.textContent.trim()) {
      lang = langEl.textContent.trim();
    }
  }
  const md = makeCodeFence(newCode, lang);
  const res = await apiPost("/api/block/updateBlock", {
    id: codeBlockId,
    dataType: "markdown",
    data: md
  });
  return !!(res && res.code === 0);
}

async function getCodeBlockSource(codeBlockEl, blockId) {
  const domCode = extractTextFromCodeElement(codeBlockEl);
  if (domCode.trim()) {
    return domCode;
  }
  if (!blockId) return "";
  try {
    const res = await apiPost("/api/block/getBlockKramdown", { id: blockId });
    if (res && res.code === 0 && res.data && res.data.kramdown) {
      return parseKramdownCodeBlock(res.data.kramdown);
    }
  } catch (_) {}
  return domCode;
}

async function blockExists(blockId) {
  if (!blockId) return false;
  try {
    const res = await apiPost("/api/block/getBlockKramdown", { id: blockId });
    return !!(res && res.code === 0 && res.data && res.data.id);
  } catch (_) {
    return false;
  }
}

async function findLinkedOutputBlockIds(codeBlockId, codeBlockEl, outputIdCache) {
  if (!codeBlockId) return [];
  const candidateIds = new Set();

  if (outputIdCache && outputIdCache.has(codeBlockId)) {
    const cachedId = outputIdCache.get(codeBlockId);
    if (cachedId) candidateIds.add(cachedId);
  }

  if (codeBlockEl) {
    let sibling = codeBlockEl.nextElementSibling;
    let steps = 0;
    while (sibling && steps < 5) {
      const linked = sibling.getAttribute(ATTR_OUTPUT_FOR);
      if (linked === codeBlockId) {
        const sid = sibling.getAttribute("data-node-id");
        if (sid) candidateIds.add(sid);
      }
      sibling = sibling.nextElementSibling;
      steps += 1;
    }
  }

  try {
    const safeId = String(codeBlockId).replace(/[^a-zA-Z0-9_-]/g, "");
    const stmt =
      "SELECT block_id FROM attributes WHERE name = '" +
      ATTR_OUTPUT_FOR +
      "' AND value = '" +
      safeId +
      "' LIMIT 10";
    const res = await apiPost("/api/query/sql", { stmt });
    if (res && res.code === 0 && Array.isArray(res.data)) {
      for (const row of res.data) {
        if (row && row.block_id) {
          candidateIds.add(row.block_id);
        }
      }
    }
  } catch (_) {}

  const alive = [];
  for (const id of candidateIds) {
    if (await blockExists(id)) {
      alive.push(id);
    } else if (outputIdCache && outputIdCache.get(codeBlockId) === id) {
      outputIdCache.delete(codeBlockId);
    }
  }
  return alive;
}

function formatTimestamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
}

function formatCompactStamp(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    String(date.getFullYear()) +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

async function uploadPngAssets(images) {
  if (!Array.isArray(images) || images.length === 0) {
    return { uploaded: [], errors: [] };
  }
  const uploaded = [];
  const errors = [];
  const stamp = formatCompactStamp(new Date());
  const rand = Math.random().toString(36).slice(2, 7);

  for (let i = 0; i < images.length; i++) {
    const img = images[i];
    const filename = "py-plot-" + stamp + "-" + rand + "-" + (i + 1) + ".png";
    try {
      const formData = new FormData();
      formData.append("assetsDirPath", "/assets/");
      const blob = new Blob([img.bytes], { type: "image/png" });
      formData.append("file[]", blob, filename);

      const resp = await fetch("/api/asset/upload", {
        method: "POST",
        body: formData
      });
      const json = await resp.json();
      if (json && json.code === 0 && json.data && json.data.succMap) {
        const assetPath = json.data.succMap[filename] || Object.values(json.data.succMap)[0];
        if (assetPath) {
          uploaded.push({ name: "plot-" + (i + 1), path: assetPath });
        } else {
          errors.push("Upload succeeded without asset path for " + filename);
        }
      } else {
        errors.push((json && json.msg) || "HTTP upload error");
      }
    } catch (err) {
      errors.push(err && err.message ? err.message : String(err));
    }
  }

  return { uploaded, errors };
}

function makeCodeFence(text, lang) {
  const body = (text || "").replace(/\n+$/, "");
  let maxRun = 2;
  const matches = body.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  const fence = "`".repeat(maxRun + 1);
  return fence + (lang || "text") + "\n" + body + "\n" + fence;
}

function looksLikeMarkdown(text) {
  if (!text) return false;
  // Detect Markdown headings (`## Title`), Markdown tables (`| --- | --- |`), or bold bullet lists (`- **Key**:`)
  if (/^#{1,6}\s+\S/m.test(text)) return true;
  if (/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/m.test(text)) return true;
  if (/^\s*[-*+]\s+\*\*[^*]+\*\*/m.test(text)) return true;
  return false;
}

function resolveStdoutFormat(stdout, overrideFormat, configFormat) {
  const mode = overrideFormat || configFormat || "auto";
  if (mode === "markdown") return "markdown";
  if (mode === "code") return "code";
  return looksLikeMarkdown(stdout) ? "markdown" : "code";
}

function buildOutputSpec(result, uploadedAssets, uploadErrors, config, i18n) {
  const stdout = (result.stdout || "").replace(/\n+$/, "");
  let stderr = (result.stderr || "").replace(/\n+$/, "");
  if (result.timedOut) {
    stderr = (stderr ? stderr + "\n" : "") + i18n.timedOut + " (" + config.timeoutSec + "s)";
  } else if (result.aborted) {
    stderr = (stderr ? stderr + "\n" : "") + i18n.stoppedByUser;
  }
  if (uploadErrors && uploadErrors.length > 0) {
    stderr = (stderr ? stderr + "\n" : "") + i18n.assetUploadFailed + uploadErrors.join("; ");
  }

  const hasStdout = stdout.length > 0;
  const hasStderr = stderr.length > 0;
  const hasImages = Array.isArray(uploadedAssets) && uploadedAssets.length > 0;
  const effectiveStdoutFmt = resolveStdoutFormat(stdout, result.outputFormat, config.stdoutFormat);

  // Pure single code block mode (only when stdout stays in code format and no images/meta)
  if (
    config.outputStyle === "code" &&
    effectiveStdoutFmt === "code" &&
    !hasImages &&
    !config.showMeta &&
    !(hasStdout && hasStderr)
  ) {
    const singleText = hasStderr ? stderr : hasStdout ? stdout : i18n.noOutput;
    return {
      containerMd: makeCodeFence(singleText, "text"),
      childrenMd: [],
      removePlaceholderChild: false
    };
  }

  let headerLine = "";
  let removePlaceholderChild = false;

  if (config.showMeta) {
    const statusIcon = result.running
      ? "⏳"
      : result.timedOut || result.aborted
      ? "⏹"
      : result.ok
      ? "✅"
      : "❌";
    const statusLabel = result.running
      ? i18n.statusRunning || i18n.running
      : result.timedOut || result.aborted
      ? i18n.statusStopped
      : result.ok
      ? i18n.statusOk
      : i18n.statusError;
    const langLabel = result.langLabel || "Python";
    let engineLabel;
    if (result.engine === "local") {
      engineLabel = i18n.engineLocal;
    } else if (result.engine === "pyodide") {
      engineLabel = i18n.enginePyodide;
    } else if (result.engine === "js-worker") {
      engineLabel = i18n.engineJsWorker || "JS Sandbox";
    } else {
      engineLabel = (i18n.engineLocalLang || "Local {lang}").replace("{lang}", langLabel);
    }
    const titleText = (i18n.outputTitleLang || "{lang} Output").replace("{lang}", langLabel);
    const secStr = ((result.durationMs || 0) / 1000).toFixed(2) + "s";
    const timeStr = formatTimestamp(new Date());
    const argsBadge =
      !config.hideInputEcho && result.argsRaw
        ? " · `args: " + String(result.argsRaw).replace(/`/g, "'").slice(0, 120) + "`"
        : "";

    if (config.outputStyle === "callout") {
      headerLine =
        "**" +
        statusIcon +
        " " +
        titleText +
        "** · `" +
        engineLabel +
        "` · `" +
        statusLabel +
        "` · `" +
        secStr +
        "` · `" +
        timeStr +
        "`" +
        argsBadge;
    } else {
      headerLine = statusIcon + " `" + engineLabel + "` · `" + secStr + "` · `" + timeStr + "`" + argsBadge;
    }
  } else {
    headerLine = "\u200b";
    removePlaceholderChild = true;
  }

  // Child blocks are appended directly inside the NodeBlockquote via /api/block/appendBlock
  // WITHOUT `> ` line prefixes, so blank lines, `>`, `===`, or `i3c-hci>` inside stdout
  // NEVER break or split the code fence in SiYuan's Lute Markdown parser.
  const childrenMd = [];

  if (hasStdout) {
    if (effectiveStdoutFmt === "markdown") {
      childrenMd.push(stdout);
    } else {
      childrenMd.push(makeCodeFence(stdout, "text"));
    }
  }

  if (hasStderr) {
    if (hasStdout || config.outputStyle === "callout") {
      childrenMd.push("**" + i18n.stderrTitle + "**");
    }
    childrenMd.push(makeCodeFence(stderr, "text"));
  }

  if (hasImages) {
    for (const a of uploadedAssets) {
      childrenMd.push("![" + a.name + "](" + a.path + ")");
    }
  }

  if (!hasStdout && !hasStderr && !hasImages) {
    if (removePlaceholderChild) {
      headerLine = "*" + i18n.noOutput + "*";
      removePlaceholderChild = false;
    } else {
      childrenMd.push("*" + i18n.noOutput + "*");
    }
  }

  return {
    containerMd: "> " + headerLine,
    childrenMd,
    removePlaceholderChild
  };
}

function extractInsertedId(res) {
  const tx = res && Array.isArray(res.data) ? res.data[0] : null;
  const ops = tx && Array.isArray(tx.doOperations) ? tx.doOperations : [];
  const insertOp = ops.find((op) => op && op.id) || ops[0];
  return insertOp && insertOp.id ? insertOp.id : null;
}

async function upsertOutputBlock(codeBlockId, codeBlockEl, outputSpec, status, outputIdCache) {
  const existingIds = await findLinkedOutputBlockIds(codeBlockId, codeBlockEl, outputIdCache);

  // 1. Insert ONE guaranteed single top-level block (blockquote header or pure code block)
  const insRes = await apiPost("/api/block/insertBlock", {
    previousID: codeBlockId,
    dataType: "markdown",
    data: outputSpec.containerMd
  });
  if (!insRes || insRes.code !== 0) {
    throw new Error((insRes && insRes.msg) || "Failed to insert output block");
  }

  const targetId = extractInsertedId(insRes);
  if (!targetId) {
    throw new Error("insertBlock did not return a block id");
  }

  // 2. Append all child blocks (stdout code block, stderr, images) cleanly inside the container
  if (Array.isArray(outputSpec.childrenMd) && outputSpec.childrenMd.length > 0) {
    let placeholderChildId = null;
    if (outputSpec.removePlaceholderChild) {
      try {
        const chRes = await apiPost("/api/block/getChildBlocks", { id: targetId });
        if (chRes && chRes.code === 0 && Array.isArray(chRes.data) && chRes.data.length > 0) {
          placeholderChildId = chRes.data[0].id;
        }
      } catch (_) {}
    }

    for (const childMd of outputSpec.childrenMd) {
      await apiPost("/api/block/appendBlock", {
        parentID: targetId,
        dataType: "markdown",
        data: childMd
      });
    }

    if (placeholderChildId) {
      try {
        await apiPost("/api/block/deleteBlock", { id: placeholderChildId });
      } catch (_) {}
    }
  }

  // 3. Tag the container block with custom attributes
  await apiPost("/api/attr/setBlockAttrs", {
    id: targetId,
    attrs: {
      [ATTR_OUTPUT_FOR]: codeBlockId,
      [ATTR_OUTPUT_STATUS]: status
    }
  });
  if (outputIdCache) {
    outputIdCache.set(codeBlockId, targetId);
  }

  // 4. Cleanly delete all previously linked output blocks (atomically removes container + children)
  for (const oldId of existingIds) {
    if (oldId && oldId !== targetId) {
      try {
        await apiPost("/api/block/deleteBlock", { id: oldId });
      } catch (_) {}
    }
  }

  return targetId;
}

async function deleteLinkedOutputBlock(codeBlockId, codeBlockEl, outputIdCache) {
  const existingIds = await findLinkedOutputBlockIds(codeBlockId, codeBlockEl, outputIdCache);
  if (existingIds.length === 0) {
    return false;
  }
  let anyDeleted = false;
  for (const id of existingIds) {
    try {
      const res = await apiPost("/api/block/deleteBlock", { id });
      if (res && res.code === 0) {
        anyDeleted = true;
      }
    } catch (_) {}
  }
  if (outputIdCache) {
    outputIdCache.delete(codeBlockId);
  }
  return anyDeleted;
}

module.exports = {
  apiPost,
  extractTextFromCodeElement,
  parseKramdownCodeBlock,
  getCodeBlockSource,
  updateCodeBlockSource,
  findLinkedOutputBlockIds,
  uploadPngAssets,
  buildOutputSpec,
  upsertOutputBlock,
  deleteLinkedOutputBlock
};
