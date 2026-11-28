// Workbench MCP server: collects local agent/training/system state and serves the panel.
// Runs as a ZCode plugin MCP server (stdio). Read-only against the machine.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, readdir, stat, open } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);

const PANEL_URI = "ui://workbench/panel.html";
const HTML_MIME = "text/html;profile=mcp-app";
const SURFACE_ID = "workbench";
const PANEL_META = { ui: { prefersBorder: false } };
const PANEL_FILE = join(dirname(fileURLToPath(import.meta.url)), "ui", "panel.html");

const HOME = homedir();
const ZCODE_CLI = join(HOME, ".zcode", "cli");
const AGENTS_DIR = join(ZCODE_CLI, "agents");
const ROLLOUT_DIR = join(ZCODE_CLI, "rollout");
const EXEC_DIR = join(ZCODE_CLI, "exec");
const PLUGIN_DATA = process.env.ZCODE_PLUGIN_DATA || "";
// Default: the ZCode project directory. Override with WORKBENCH_YOLO_ROOT,
// or a config.json in ZCODE_PLUGIN_DATA: {"yoloRoot": "D:/path/to/project"}.
const DEFAULT_YOLO_ROOT = process.cwd();

// ---------------------------------------------------------------- utilities

const now = () => Date.now();

function truncate(value, max) {
  const s = String(value ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

async function statSafe(path) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

async function readJsonSafe(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function listDirs(path) {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => ({ name: e.name, path: join(path, e.name) }));
  } catch {
    return [];
  }
}

function parseCsv(text) {
  const clean = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function rowsToObjects(rows) {
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj = {};
    header.forEach((h, i) => {
      obj[h] = (r[i] ?? "").trim();
    });
    return obj;
  });
}

function num(value) {
  const n = Number.parseFloat(String(value ?? "").replace(/[^\d.eE+-]/g, ""));
  return Number.isFinite(n) ? n : null;
}

function tailText(text, max = 240) {
  return truncate(String(text ?? "").slice(-max), max);
}

// ---------------------------------------------------------------- system

const PS_EXE =
  process.env.SystemRoot && existsSync(join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"))
    ? join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : "powershell.exe";

const PS_SCRIPT = [
  "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8",
  "$ErrorActionPreference='SilentlyContinue'",
  "$cpu=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average",
  "$os=Get-CimInstance Win32_OperatingSystem",
  "$procs=@(Get-CimInstance Win32_Process -Filter \"Name='python.exe' OR Name='pythonw.exe' OR Name='node.exe'\" | ForEach-Object { [pscustomobject]@{ pid=[int]$_.ProcessId; name=$_.Name; cmd=$_.CommandLine; ws=[int64]$_.WorkingSetSize } })",
  "[pscustomobject]@{ cpu=[int]$cpu; memTotalKB=[int64]$os.TotalVisibleMemorySize; memFreeKB=[int64]$os.FreePhysicalMemory; procs=$procs } | ConvertTo-Json -Compress -Depth 5",
].join("; ");

let sysCache = { at: 0, data: null };

async function runPowerShell() {
  const { stdout } = await execFileP(PS_EXE, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS_SCRIPT], {
    timeout: 5000,
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

const NVIDIA_CANDIDATES = [
  "nvidia-smi",
  join(process.env.SystemRoot || "C:\\Windows", "System32", "nvidia-smi.exe"),
  "C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe",
];

async function runNvidiaSmi(args) {
  let lastError = null;
  for (const cmd of NVIDIA_CANDIDATES) {
    try {
      const { stdout } = await execFileP(cmd, args, { timeout: 2500, windowsHide: true, maxBuffer: 1024 * 1024 });
      return stdout.trim();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("nvidia-smi not found");
}

async function collectGpu() {
  try {
    const out = await runNvidiaSmi([
      "--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw",
      "--format=csv,noheader,nounits",
    ]);
    if (!out) return { available: false, error: "nvidia-smi 无输出" };
    const gpus = out.split(/\r?\n/).filter(Boolean).map((line) => {
      const [name, util, memUsed, memTotal, temp, power] = line.split(",").map((s) => s.trim());
      return {
        name: name || "GPU",
        util: num(util),
        memUsedMB: num(memUsed),
        memTotalMB: num(memTotal),
        tempC: num(temp),
        powerW: num(power),
      };
    });
    const gpu = gpus[0] || null;
    return gpu ? { available: true, count: gpus.length, ...gpu } : { available: false, error: "未解析到 GPU" };
  } catch (error) {
    return { available: false, error: truncate(error?.message || String(error), 120) };
  }
}

function classifyProcess(name, cmd) {
  const lower = `${name} ${cmd}`.toLowerCase();
  if (/yolo|ultralytics|train\.py|tools\/train|tools\\train/.test(lower)) return "training";
  if (/jupyter|ipykernel/.test(lower)) return "jupyter";
  if (/zcode|mcp|modelcontextprotocol/.test(lower)) return "zcode";
  if (/python/.test(lower)) return "python";
  return "other";
}

async function collectSystem(force = false) {
  if (!force && sysCache.data && now() - sysCache.at < 4000) return sysCache.data;
  const [psResult, gpuResult] = await Promise.allSettled([runPowerShell(), collectGpu()]);
  const data = {
    collectedAt: now(),
    cpu: null,
    mem: null,
    gpu: gpuResult.status === "fulfilled" ? gpuResult.value : { available: false, error: "GPU 查询失败" },
    processes: [],
    error: null,
  };
  if (psResult.status === "fulfilled") {
    const raw = psResult.value || {};
    data.cpu = Number.isFinite(raw.cpu) ? Math.round(raw.cpu) : null;
    if (raw.memTotalKB > 0) {
      const totalKB = Number(raw.memTotalKB);
      const freeKB = Number(raw.memFreeKB || 0);
      const usedKB = Math.max(0, totalKB - freeKB);
      data.mem = { totalMB: Math.round(totalKB / 1024), usedMB: Math.round(usedKB / 1024), pct: Math.round((usedKB / totalKB) * 100) };
    }
    const procs = Array.isArray(raw.procs) ? raw.procs : raw.procs ? [raw.procs] : [];
    data.processes = procs
      .map((p) => ({
        pid: Number(p.pid),
        name: truncate(p.name, 40),
        memMB: p.ws ? Math.round(Number(p.ws) / 1048576) : null,
        cmd: truncate(p.cmd, 160),
        kind: classifyProcess(p.name || "", p.cmd || ""),
      }))
      .filter((p) => Number.isFinite(p.pid))
      .sort((a, b) => (b.memMB || 0) - (a.memMB || 0))
      .slice(0, 15);
  } else {
    data.error = truncate(psResult.reason?.message || String(psResult.reason), 160);
  }
  sysCache = { at: now(), data };
  return data;
}

// ---------------------------------------------------------------- agents

async function collectAgents(currentSessionId) {
  const ts = now();
  const sessions = [];
  try {
    const rolloutFiles = await readdir(ROLLOUT_DIR);
    for (const file of rolloutFiles) {
      if (!file.startsWith("model-io-sess_") || !file.endsWith(".jsonl")) continue;
      const full = join(ROLLOUT_DIR, file);
      const st = await statSafe(full);
      if (!st) continue;
      const id = file.slice("model-io-sess_".length, -".jsonl".length);
      if (id.startsWith("subagent_")) continue;
      sessions.push({ id, mtime: st.mtimeMs, active: ts - st.mtimeMs < 120000, current: id === currentSessionId });
    }
  } catch {
    // rollout dir missing; ignore
  }
  sessions.sort((a, b) => b.mtime - a.mtime);

  const allAgents = [];
  for (const session of await listDirs(AGENTS_DIR)) {
    for (const dir of await listDirs(session.path)) {
      if (!dir.name.startsWith("agent_")) continue;
      const meta = await readJsonSafe(join(dir.path, "metadata.json"));
      const outStat = await statSafe(join(dir.path, "output.txt"));
      const updated = Date.parse(meta?.updatedAt || "") || outStat?.mtimeMs || 0;
      if (ts - updated > 7 * 24 * 3600 * 1000) continue;
      const age = ts - updated;
      const declaredRunning = meta?.status === "running";
      // A stale "running" status must not count as active: some old subagents never
      // got their metadata finalized. Trust recent file activity, and give a declared
      // running agent a 30-minute grace window for long tool calls.
      const alive = age < 5 * 60 * 1000 || (declaredRunning && age < 30 * 60 * 1000);
      const status = declaredRunning ? (age < 30 * 60 * 1000 ? "running" : "stale") : meta?.status || (alive ? "running" : "unknown");
      allAgents.push({
        id: meta?.agentId || dir.name,
        shortId: (meta?.agentId || dir.name).replace(/^agent_/, "").slice(0, 8),
        profile: meta?.profileId || "agent",
        description: truncate(meta?.description || meta?.prompt || "", 96),
        status,
        session: session.name,
        currentSession: session.name === currentSessionId,
        createdAt: meta?.createdAt || null,
        updatedAt: meta?.updatedAt || (outStat ? new Date(outStat.mtimeMs).toISOString() : null),
        updatedMs: updated,
        durationMs: Number.isFinite(meta?.totalDurationMs) ? meta.totalDurationMs : null,
        tokens: Number.isFinite(meta?.totalTokens) ? meta.totalTokens : null,
        toolUses: Number.isFinite(meta?.totalToolUseCount) ? meta.totalToolUseCount : null,
        active: alive,
      });
    }
  }
  allAgents.sort((a, b) => b.updatedMs - a.updatedMs);

  const background = [];
  for (const dir of await listDirs(EXEC_DIR)) {
    if (dir.name === "bash-startup") continue;
    let files = [];
    try {
      files = await readdir(dir.path);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!/-(stdout|stderr)\.log$/.test(file)) continue;
      const st = await statSafe(join(dir.path, file));
      if (!st || ts - st.mtimeMs > 30 * 60 * 1000) continue;
      background.push({
        session: dir.name,
        file,
        call: file.replace(/-(stdout|stderr)\.log$/, ""),
        mtime: st.mtimeMs,
        size: st.size,
        active: ts - st.mtimeMs < 60000,
      });
    }
  }
  const seen = new Set();
  const backgroundRecent = background
    .sort((a, b) => b.mtime - a.mtime)
    .filter((item) => {
      const key = `${item.session}:${item.call}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 6);

  return {
    collectedAt: ts,
    currentSessionId: currentSessionId || null,
    activeSubagents: allAgents.filter((a) => a.active).length,
    activeSessions: sessions.filter((s) => s.active).length,
    backgroundActive: backgroundRecent.filter((b) => b.active).length,
    subagents: allAgents.slice(0, 10),
    sessions: sessions.slice(0, 6),
    background: backgroundRecent,
    error: null,
  };
}

// ---------------------------------------------------------------- training

let datasetCache = { at: 0, root: "", data: null };

async function loadYoloRoot() {
  let root = process.env.WORKBENCH_YOLO_ROOT || DEFAULT_YOLO_ROOT;
  if (PLUGIN_DATA) {
    const config = await readJsonSafe(join(PLUGIN_DATA, "config.json"));
    if (config && typeof config.yoloRoot === "string" && config.yoloRoot.trim()) root = config.yoloRoot.trim();
  }
  return root;
}

function parseArgsYaml(text) {
  const args = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (value === "" || value === "null" || value === "~") continue;
    value = value.replace(/^['"]|['"]$/g, "");
    const n = Number(value);
    args[match[1]] = Number.isFinite(n) && String(n) === value ? n : value;
  }
  return args;
}

async function countFiles(dir, limit = 20000) {
  let total = 0;
  const stack = [dir];
  while (stack.length && total < limit) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) stack.push(join(current, entry.name));
      else if (entry.isFile()) total += 1;
    }
  }
  return total;
}

async function collectDataset(root, ts) {
  if (datasetCache.data && datasetCache.root === root && ts - datasetCache.at < 30000) return datasetCache.data;
  const base = join(root, "datasets");
  const images = {};
  const labels = {};
  for (const split of ["train", "val", "test"]) {
    images[split] = await countFiles(join(base, "images", split));
    labels[split] = await countFiles(join(base, "labels", split));
  }
  const data = {
    images,
    labels,
    totalImages: images.train + images.val + images.test,
    totalLabels: labels.train + labels.val + labels.test,
  };
  datasetCache = { at: ts, root, data };
  return data;
}

async function collectTraining() {
  const ts = now();
  const root = await loadYoloRoot();
  const result = {
    collectedAt: ts,
    projectRoot: root,
    exists: existsSync(root),
    runsDirExists: false,
    runs: [],
    latest: null,
    experiments: null,
    dataset: null,
    trainingProcess: null,
    error: null,
  };
  if (!result.exists) {
    result.error = "项目目录不存在";
    return result;
  }
  const trainDir = join(root, "runs", "train");
  result.runsDirExists = existsSync(trainDir);

  for (const dir of await listDirs(trainDir)) {
    const resultsPath = join(dir.path, "results.csv");
    const st = await statSafe(resultsPath);
    if (!st) continue;
    let rows = [];
    try {
      rows = rowsToObjects(parseCsv(await readFile(resultsPath, "utf8")));
    } catch {
      continue;
    }
    if (!rows.length) continue;
    const last = rows[rows.length - 1];
    const args = await readFile(join(dir.path, "args.yaml"), "utf8")
      .then(parseArgsYaml)
      .catch(() => ({}));
    const bestStat = await statSafe(join(dir.path, "weights", "best.pt"));
    const lastStat = await statSafe(join(dir.path, "weights", "last.pt"));
    const history = rows.slice(-60).map((r) => ({
      epoch: num(r.epoch),
      mAP50: num(r["metrics/mAP50(B)"]),
      mAP50_95: num(r["metrics/mAP50-95(B)"]),
    }));
    const run = {
      exp: dir.name,
      mtime: st.mtimeMs,
      updatedAt: new Date(st.mtimeMs).toISOString(),
      active: ts - st.mtimeMs < 180000,
      epoch: num(last.epoch),
      totalEpochs: num(args.epochs) || null,
      elapsedSec: num(last.time),
      mAP50: num(last["metrics/mAP50(B)"]),
      mAP50_95: num(last["metrics/mAP50-95(B)"]),
      precision: num(last["metrics/precision(B)"]),
      recall: num(last["metrics/recall(B)"]),
      history,
      args: {
        model: args.model || null,
        imgsz: num(args.imgsz),
        batch: num(args.batch),
        lr0: num(args.lr0),
        data: args.data || null,
        freeze: args.freeze ?? null,
      },
      weights: {
        bestMB: bestStat ? Math.round((bestStat.size / 1048576) * 10) / 10 : null,
        bestAt: bestStat ? new Date(bestStat.mtimeMs).toISOString() : null,
        lastMB: lastStat ? Math.round((lastStat.size / 1048576) * 10) / 10 : null,
      },
    };
    result.runs.push(run);
  }
  result.runs.sort((a, b) => b.mtime - a.mtime);
  result.runs = result.runs.slice(0, 6);
  result.latest = result.runs[0] || null;

  try {
    const expRows = rowsToObjects(parseCsv(await readFile(join(root, "experiments.csv"), "utf8")));
    const realRows = expRows.filter((r) => (r.exp_id || "").trim() && !String(r["结论与下一步"] || "").includes("示例行"));
    result.experiments = {
      rows: realRows.length,
      totalRows: expRows.length,
      last: realRows.slice(-3).map((r) => ({
        expId: r.exp_id || "",
        date: r["日期"] || "",
        change: truncate(r["模型与改动"] || "", 60),
        mAP50: num(r.mAP50),
        mAP50_95: num(r["mAP50-95"]),
      })),
    };
  } catch {
    result.experiments = { rows: 0, totalRows: 0, last: [] };
  }

  try {
    result.dataset = await collectDataset(root, ts);
  } catch {
    result.dataset = null;
  }

  return result;
}

// ---------------------------------------------------------------- snapshot

let snapshotCache = { at: 0, key: "", data: null };

async function buildSnapshot(extra) {
  const meta = extra?._meta || {};
  const sessionId = meta.session_id || meta["com.zcode/request-context"]?.session_id || null;
  const ts = now();
  const key = sessionId || "";
  if (snapshotCache.data && snapshotCache.key === key && ts - snapshotCache.at < 1200) return snapshotCache.data;

  const [agents, training, system] = await Promise.allSettled([
    collectAgents(sessionId),
    collectTraining(),
    collectSystem(),
  ]);
  const snapshot = {
    ts,
    plugin: { name: "workbench", version: "0.1.1", surface: SURFACE_ID },
    agents:
      agents.status === "fulfilled"
        ? agents.value
        : { collectedAt: ts, subagents: [], sessions: [], background: [], activeSubagents: 0, activeSessions: 0, backgroundActive: 0, error: truncate(agents.reason?.message || String(agents.reason), 160) },
    training:
      training.status === "fulfilled"
        ? training.value
        : { collectedAt: ts, projectRoot: null, exists: false, runs: [], latest: null, experiments: null, dataset: null, error: truncate(training.reason?.message || String(training.reason), 160) },
    system:
      system.status === "fulfilled"
        ? system.value
        : { collectedAt: ts, cpu: null, mem: null, gpu: { available: false }, processes: [], error: truncate(system.reason?.message || String(system.reason), 160) },
  };
  snapshotCache = { at: ts, key, data: snapshot };
  const trainingProcess = (snapshot.system.processes || []).find((p) => p.kind === "training") || null;
  if (snapshot.training) {
    snapshot.training.trainingProcess = trainingProcess;
    if (trainingProcess && snapshot.training.latest) snapshot.training.latest.active = true;
  }
  return snapshot;
}

function summaryText(snapshot) {
  const agents = snapshot.agents || {};
  const training = snapshot.training || {};
  const system = snapshot.system || {};
  const parts = [];
  parts.push(`${agents.activeSubagents || 0} 个活动子代理`);
  if (training.latest) {
    const latest = training.latest;
    const epoch = latest.epoch != null ? ` epoch ${latest.epoch}${latest.totalEpochs ? "/" + latest.totalEpochs : ""}` : "";
    const map = latest.mAP50 != null ? `，mAP50 ${(latest.mAP50 * 100).toFixed(1)}%` : "";
    parts.push(`训练 ${latest.exp}${epoch}${map}`);
  } else {
    parts.push("暂无训练运行");
  }
  if (system.gpu?.available) parts.push(`GPU ${system.gpu.util ?? "?"}%`);
  if (system.cpu != null) parts.push(`CPU ${system.cpu}%`);
  return `工作台已打开：${parts.join("，")}。面板仅在 ZCode 桌面端本地会话可见。`;
}

// ---------------------------------------------------------------- MCP server

const server = new McpServer(
  { name: "workbench", version: "0.1.1" },
  { capabilities: { resources: { subscribe: true, listChanged: true } } }
);

server.registerTool(
  "open_workbench",
  {
    title: "打开工作台",
    description:
      "Open the ZCode workbench side panel: live agent tasks, YOLO training runs and system processes. Call this when the user asks to open the workbench / dashboard, or to watch training or agent progress.",
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: PANEL_URI, surface: SURFACE_ID, visibility: ["model", "app"] },
      "openai/ui": { preferredModelDisplayMode: "fullscreen" },
    },
  },
  async (_args, extra) => {
    const snapshot = await buildSnapshot(extra);
    return {
      content: [{ type: "text", text: summaryText(snapshot) }],
      structuredContent: snapshot,
    };
  }
);

server.registerTool(
  "get_snapshot",
  {
    title: "工作台快照",
    description:
      "Return the current workbench snapshot: active subagents, YOLO training progress, GPU/CPU/memory and running python/node processes. Used by the workbench panel for polling.",
    annotations: { readOnlyHint: true },
    _meta: {
      ui: { resourceUri: PANEL_URI, surface: SURFACE_ID, visibility: ["model", "app"] },
    },
  },
  async (_args, extra) => {
    const snapshot = await buildSnapshot(extra);
    return {
      content: [{ type: "text", text: "工作台快照已生成。" }],
      structuredContent: snapshot,
    };
  }
);

server.registerResource(
  "panel",
  PANEL_URI,
  { mimeType: HTML_MIME, _meta: PANEL_META },
  async () => ({
    contents: [
      {
        uri: PANEL_URI,
        mimeType: HTML_MIME,
        _meta: PANEL_META,
        text: await readFile(PANEL_FILE, "utf8"),
      },
    ],
  })
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error("[workbench] MCP server ready");
