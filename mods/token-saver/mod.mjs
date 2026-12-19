const encoder = new TextEncoder();
const bytes = (text) => encoder.encode(text).length;
// Local lookup only. Never reuse a colliding reference for different text.
function digest(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return (value >>> 0).toString(36);
}
const key = (scope) => JSON.stringify([scope.projectId, scope.conversationId]);

// Remove only whitespace outside JSON strings. Parsing and serializing can change large integers.
function compactJson(text) {
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  return text.replace(/"(?:[^"\\]|\\.)*"|},\s*(?=\{)|\s+/g, (part) => {
    if (part.startsWith('"')) return part;
    return part.startsWith("}") ? "},\n" : "";
  });
}

export function compress(block, options, id) {
  const { tool, text, command = "" } = block;
  if (block.isError || text.length < 512 || options.analyze) return text;
  let output = text;
  if (
    options.json !== false &&
    /^(bash|list_threads|list_collaborations|mcp__.+)$/.test(tool) &&
    /^\s*[[{]/.test(text)
  )
    output = compactJson(text);
  const compactedJson = output !== text;
  if (
    !compactedJson &&
    tool === "bash" &&
    /^(?:npm|pnpm|yarn|node|vitest|jest|cargo|pytest|go)\s/.test(command) &&
    !/[;&|<>\n]/.test(command) &&
    /\b(?:test|build|install|ci|vitest|jest|pytest)\b/.test(command)
  ) {
    const lines = output.split("\n");
    const kept = [];
    let prefix = "";
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const marker = options.build !== false && line.match(/^(?:[✓✔]|PASS) +(?=\S)/)?.[0];
      if (marker && marker === prefix) kept.push(line.slice(marker.length));
      else if (marker) kept.push("[以下连续通过记录，省略相同前缀] " + line);
      else {
        if (prefix) kept.push("[通过记录结束]");
        kept.push(line);
      }
      prefix = marker || "";
      let j = i;
      if (options.repeat !== false && line.trim()) while (lines[j + 1] === line) j++;
      if (j - i >= 3) {
        kept.push("[上行另重复 " + (j - i) + " 次]");
        i = j;
      }
    }
    if (prefix) kept.push("[通过记录结束]");
    output = kept.join("\n");
  }
  if (options.large && tool === "web_search" && output.length > 12000) {
    const sections = output.split(/\n(?=\d+\. )/);
    if (sections.length > 1)
      output = sections.map((s) => (s.length > 1200 ? s.slice(0, 1200) + "…" : s)).join("\n");
  }
  if (output === text) return text;
  if (tool === "web_search")
    output += '\n[缺少信息时优先 read(path="saver://' + id + '/search?q=关键词")，按原文关键词查找]';
  if (compactedJson) output += "\n[JSON 全部记录与字段均已保留，仅精简空白。无需取回原文核对内容。]";
  output += '\n[Token Saver · 原文 read(path="saver://' + id + '/0")]';
  return bytes(output) + 256 < bytes(text) ? output : text;
}

export function register(on, $) {
  // Rebuild from request history on every preparation. No tool output in Mod storage.
  const cache = new Map();
  let size = 0;
  // Reuse the existing read tool without adding a schema to every model request.
  on("tool.call", { tool: "read" }, (event, next) => {
    const path = event.arguments.path;
    if (typeof path !== "string" || !path.startsWith("saver://")) return next();
    const search = /^saver:\/\/([a-z0-9]+-[a-z0-9]+)\/search\?q=(.+)$/.exec(path);
    if (search) {
      const source = cache.get(key(event.scope) + search[1]);
      let query;
      try {
        query = decodeURIComponent(search[2]).trim();
      } catch {
        query = "";
      }
      if (!source || !query || query.length > 128)
        return { action: "result", isError: true, outputText: "引用失效或关键词无效" };
      const excerpts = [];
      let start = 0;
      while (excerpts.length < 6) {
        const index = source.indexOf(query, start);
        if (index < 0) break;
        start = index + query.length + 200;
        excerpts.push(source.slice(Math.max(0, index - 200), start));
      }
      return {
        action: "result",
        outputText:
          (excerpts.join("\n…\n") || "没有匹配片段") + "\n[最多六段，完整原文 saver://" + search[1] + "/0]",
      };
    }
    const match = /^saver:\/\/([a-z0-9]+-[a-z0-9]+)\/(\d+)$/.exec(path);
    const original = match && cache.get(key(event.scope) + match[1]);
    const offset = Number(match?.[2]);
    if (!original || !Number.isSafeInteger(offset) || offset >= original.length)
      return { action: "result", isError: true, outputText: "引用已经失效或页码无效，请从历史查看原文。" };
    let end = Math.min(original.length, offset + 4000);
    if (/[\uD800-\uDBFF]/.test(original[end - 1])) end--;
    const more = end < original.length ? "\n[下一页 saver://" + match[1] + "/" + end + "]" : "";
    return { action: "result", outputText: original.slice(offset, end) + more };
  });
  on("tool.context", async ({ blocks, scope }, next) => {
    const { replacements } = await next();
    const result = { ...replacements };
    const options = $.storage.get(scope, "options").value ?? {};
    const stats = $.storage.get(scope, "stats").value ?? { days: {} };
    const date = new Date().toISOString().slice(0, 10);
    const day = (stats.days[date] ??= {});
    for (const [i, block] of blocks.entries()) {
      if (i in result) continue;
      const { tool, text } = block;
      const group = [
        "bash",
        "web_search",
        "read",
        "read_skill",
        "list_threads",
        "list_collaborations",
      ].includes(tool)
        ? tool
        : tool.startsWith("mcp__")
          ? "MCP"
          : "其他";
      const row = (day[group] ??= { total: 0, saved: 0, count: 0, hits: 0, large: 0 });
      const n = bytes(text);
      row.total += n;
      row.count++;
      if (n >= 8192) row.large++;
      if (n < 512 || n > 512 * 1024 || block.isError || options.analyze) continue;
      const id = block.timestamp.toString(36) + "-" + digest(block.callId + "\n" + text);
      const output = compress(block, options, id);
      if (output === text) continue;
      const ref = key(scope) + id;
      if (cache.has(ref) && cache.get(ref) !== text) continue;
      if (!cache.has(ref)) {
        cache.set(ref, text);
        size += n;
        while (size > 16 * 1024 * 1024) {
          const oldest = cache.keys().next().value;
          size -= bytes(cache.get(oldest));
          cache.delete(oldest);
        }
      }
      result[i] = output;
      row.hits++;
      row.saved += n - bytes(output);
    }
    for (const old of Object.keys(stats.days).sort().slice(0, -30)) delete stats.days[old];
    $.storage.set(scope, "stats", stats);
    return { replacements: result };
  });
}
