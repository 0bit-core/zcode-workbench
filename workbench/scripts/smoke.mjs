// MCP stdio smoke test for the workbench server.
// Usage: node scripts/smoke.mjs
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const child = spawn(process.execPath, [join(root, "dist", "server.mjs")], {
  cwd: root,
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, WORKBENCH_YOLO_ROOT: process.env.WORKBENCH_YOLO_ROOT || process.cwd() },
});

const pending = new Map();
const stderr = [];
let nextId = 1;

createInterface({ input: child.stdout }).on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    console.error("[smoke] non-JSON stdout:", line.slice(0, 200));
    return;
  }
  if (message.id != null && pending.has(message.id)) {
    const { resolve, reject, timer } = pending.get(message.id);
    clearTimeout(timer);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
  }
});

child.stderr.on("data", (chunk) => stderr.push(String(chunk)));
child.on("exit", (code) => {
  if (code !== 0) console.error("[smoke] server exited with", code, stderr.join(""));
});

function call(method, params, timeout = 30000) {
  const id = nextId++;
  const payload = { jsonrpc: "2.0", id, method, params };
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, timeout);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify(payload) + "\n");
  });
}

function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
}

function assert(condition, label) {
  if (condition) console.log(`  ok   ${label}`);
  else {
    console.error(`  FAIL ${label}`);
    process.exitCode = 1;
  }
}

try {
  const init = await call("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "workbench-smoke", version: "0.1.0" },
  });
  console.log("initialize:", init.serverInfo?.name, init.serverInfo?.version, "protocol", init.protocolVersion);

  notify("notifications/initialized");

  const tools = await call("tools/list", {});
  const names = (tools.tools || []).map((t) => t.name);
  console.log("tools:", names.join(", "));
  assert(names.includes("open_workbench"), "tools/list has open_workbench");
  assert(names.includes("get_snapshot"), "tools/list has get_snapshot");
  const openTool = tools.tools.find((t) => t.name === "open_workbench");
  assert(openTool?._meta?.ui?.resourceUri === "ui://workbench/panel.html", "open_workbench ui metadata");
  assert(openTool?._meta?.["openai/ui"]?.preferredModelDisplayMode === "fullscreen", "open_workbench auto-open metadata");

  const snap = await call("tools/call", { name: "get_snapshot", arguments: {} }, 45000);
  const data = snap.structuredContent;
  console.log("snapshot keys:", Object.keys(data || {}).join(", "), "| json bytes:", Buffer.byteLength(JSON.stringify(data || {}), "utf8"));
  assert(data && data.agents && data.training && data.system, "snapshot has agents/training/system");
  console.log(
    "  agents:",
    `activeSubagents=${data.agents.activeSubagents}`,
    `subagents=${data.agents.subagents.length}`,
    `sessions=${data.agents.sessions.length}`,
    `background=${data.agents.background.length}`
  );
  console.log(
    "  training:",
    `root=${data.training.projectRoot}`,
    `exists=${data.training.exists}`,
    `runs=${data.training.runs.length}`,
    `latest=${data.training.latest?.exp ?? "none"}` +
      (data.training.latest ? ` epoch=${data.training.latest.epoch}/${data.training.latest.totalEpochs} mAP50=${data.training.latest.mAP50}` : "")
  );
  console.log("  system:", `cpu=${data.system.cpu}%`, `procs=${data.system.processes.length}`, `gpu=${data.system.gpu?.name ?? "n/a"}:${data.system.gpu?.util ?? "?"}%`);
  assert(Array.isArray(data.agents.subagents), "agents.subagents is an array");
  assert(typeof data.training.exists === "boolean", "training.exists is boolean");
  assert(Array.isArray(data.system.processes), "system.processes is an array");

  const open = await call("tools/call", { name: "open_workbench", arguments: {} }, 45000);
  assert(open.structuredContent?.ts > 0, "open_workbench returns a snapshot");
  console.log("  summary:", open.content?.[0]?.text);

  const resources = await call("resources/list", {});
  const uris = (resources.resources || []).map((r) => r.uri);
  assert(uris.includes("ui://workbench/panel.html"), "resources/list has panel.html");

  const panel = await call("resources/read", { uri: "ui://workbench/panel.html" });
  const html = panel.contents?.[0]?.text || "";
  console.log("panel:", panel.contents?.[0]?.mimeType, `${(html.length / 1024).toFixed(0)} KB`);
  assert(panel.contents?.[0]?.mimeType === "text/html;profile=mcp-app", "panel mime type");
  assert(html.includes('id="app"') && html.includes("工作台"), "panel HTML looks rendered");
} catch (error) {
  console.error("smoke failed:", error.message);
  process.exitCode = 1;
} finally {
  child.stdin.end();
  setTimeout(() => child.kill(), 200);
}
