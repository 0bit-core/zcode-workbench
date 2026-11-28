import { build, transform } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const MINUTE = 60 * 1000;
const now = Date.now();

const mock = {
  ts: now,
  plugin: { name: "workbench", version: "0.1.0", surface: "workbench" },
  agents: {
    collectedAt: now - 4000,
    currentSessionId: "sess_demo_0001",
    activeSubagents: 1,
    activeSessions: 2,
    backgroundActive: 1,
    subagents: [
      {
        id: "agent_demo_0001",
        shortId: "demo0001",
        profile: "Explore",
        description: "Investigate MCP Apps UI SDK",
        status: "running",
        session: "sess_demo_0001",
        currentSession: true,
        updatedAt: new Date(now - 12000).toISOString(),
        updatedMs: now - 12000,
        durationMs: 942847,
        tokens: 18690815,
        toolUses: 310,
        active: true,
      },
      {
        id: "agent_demo_0002",
        shortId: "demo0002",
        profile: "Explore",
        description: "Explore workspace and config",
        status: "completed",
        session: "sess_demo_0001",
        currentSession: true,
        updatedAt: new Date(now - 8 * MINUTE).toISOString(),
        updatedMs: now - 8 * MINUTE,
        durationMs: 168277,
        tokens: 1835120,
        toolUses: 102,
        active: false,
      },
    ],
    sessions: [
      { id: "sess_demo_0001", mtime: now - 30000, active: true, current: true },
      { id: "sess_demo_0002", mtime: now - 3 * 60 * MINUTE, active: false, current: false },
    ],
    background: [
      { session: "sess_demo_0001", file: "call_00_demo-stdout.log", call: "call_00_demo", mtime: now - 40000, size: 18234, active: true },
    ],
    error: null,
  },
  training: {
    collectedAt: now - 1000,
    projectRoot: "D:\\projects\\demo_yolo",
    exists: true,
    runsDirExists: true,
    latest: {
      exp: "exp_1125_yolov8n_640_baseline_v1",
      mtime: now - 15000,
      updatedAt: new Date(now - 15000).toISOString(),
      active: true,
      epoch: 42,
      totalEpochs: 100,
      elapsedSec: 5400,
      mAP50: 0.623,
      mAP50_95: 0.401,
      precision: 0.712,
      recall: 0.588,
      history: Array.from({ length: 32 }, (_, i) => ({
        epoch: i + 11,
        mAP50: 0.08 + (i / 31) * 0.54 + Math.sin(i / 3) * 0.012,
        mAP50_95: 0.04 + (i / 31) * 0.36,
      })),
      args: { model: "yolov8n.pt", imgsz: 640, batch: 16, lr0: 0.01, data: "data.yaml", freeze: null },
      weights: { bestMB: 6.2, bestAt: new Date(now - 2 * MINUTE).toISOString(), lastMB: 6.2 },
    },
    runs: [],
    experiments: {
      rows: 1,
      totalRows: 3,
      last: [{ expId: "exp_1125_yolov8n_640_baseline_v1", date: "2026-11-25", change: "YOLOv8n baseline, 640", mAP50: 0.623, mAP50_95: 0.401 }],
    },
    dataset: { images: { train: 350, val: 100, test: 50 }, labels: { train: 350, val: 100, test: 50 }, totalImages: 500, totalLabels: 500 },
    trainingProcess: { pid: 12345, name: "python.exe", memMB: 3120, kind: "training", cmd: "python -m ultralytics train model=yolov8n.pt data=demo.yaml" },
    error: null,
  },
  system: {
    collectedAt: now - 1200,
    cpu: 37,
    mem: { totalMB: 32612, usedMB: 18420, pct: 56 },
    gpu: { available: true, count: 1, name: "NVIDIA GeForce RTX 5060", util: 88, memUsedMB: 6214, memTotalMB: 8151, tempC: 67, powerW: 96.4 },
    processes: [
      { pid: 12345, name: "python.exe", memMB: 3120, cmd: "python -m ultralytics train model=yolov8n.pt data=demo.yaml epochs=100 imgsz=640", kind: "training" },
      { pid: 8100, name: "node.exe", memMB: 420, cmd: "zcode mcp plugin:workbench:workbench", kind: "zcode" },
      { pid: 5302, name: "python.exe", memMB: 190, cmd: "jupyter-server --no-browser", kind: "jupyter" },
    ],
    error: null,
  },
};

async function main() {
  await mkdir(join(dist, "ui"), { recursive: true });
  await mkdir(join(root, "dev"), { recursive: true });

  const serverResult = await build({
    entryPoints: [join(root, "src", "server", "main.mjs")],
    outfile: join(dist, "server.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    legalComments: "none",
    logLevel: "warning",
    banner: { js: "// workbench plugin server — bundled, no runtime node_modules required" },
  });
  if (serverResult.errors.length) throw new Error("server build failed");

  const panelResult = await build({
    entryPoints: [join(root, "src", "ui", "main.js")],
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    target: "es2022",
    minify: true,
    legalComments: "none",
    logLevel: "warning",
  });
  const js = panelResult.outputFiles[0].text;
  const cssSource = await readFile(join(root, "src", "ui", "style.css"), "utf8");
  const css = (await transform(cssSource, { loader: "css", minify: true, logLevel: "warning" })).code;
  const template = await readFile(join(root, "src", "ui", "panel.html"), "utf8");

  const inline = (html) =>
    html
      .replace("/*__STYLE__*/", () => css)
      .replace("/*__SCRIPT__*/", () => js);

  const panelHtml = inline(template);
  await writeFile(join(dist, "ui", "panel.html"), panelHtml, "utf8");

  const previewHtml = template
    .replace("/*__STYLE__*/", () => css)
    .replace(
      '<script>/*__SCRIPT__*/</script>',
      () => `<script>window.__WORKBENCH_MOCK__=${JSON.stringify(mock)}</script>\n<script>${js}</script>`
    );
  await writeFile(join(root, "dev", "preview.html"), previewHtml, "utf8");

  const size = (text) => `${(Buffer.byteLength(text, "utf8") / 1024 / 1024).toFixed(2)} MiB`;
  console.log(`server.mjs   ${size(await readFile(join(dist, "server.mjs"), "utf8"))}`);
  console.log(`panel.html   ${size(panelHtml)}`);
  if (Buffer.byteLength(panelHtml, "utf8") > 4 * 1024 * 1024) {
    throw new Error("panel.html exceeds the 4 MiB host limit");
  }
  console.log("build ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
