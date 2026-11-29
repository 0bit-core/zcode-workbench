# Workbench (ZCode plugin)

[简体中文](README.md) | English

The plugin behind the ZCode Workbench side panel. See the [repository README](../README.en.md) for the overview and install steps.

![Workbench panel](../docs/screenshots/panel-dark.png)

## What it shows

- **Agent tasks** — subagents from `~/.zcode/cli/agents/*/agent_*/metadata.json` (profile, status, duration, tokens, tool count), active sessions from the rollout logs, and recent background command output from `~/.zcode/cli/exec/`.
- **YOLO training** — the newest `runs/train/<exp>/results.csv` row (epoch, mAP50, mAP50-95, precision, recall), a mAP50 sparkline, `args.yaml`, `weights/best.pt`, dataset counts, `experiments.csv` rows, and the training process.
- **System** — CPU and memory (PowerShell CIM), GPU utilization/memory/temperature/power (`nvidia-smi`), and Python/Node processes with truncated command lines.

## Tools

| Tool | Purpose |
| --- | --- |
| `open_workbench` | Open the side panel (tool metadata declares `ui.resourceUri` + `openai/ui` fullscreen) and return a snapshot |
| `get_snapshot` | Return `{ agents, training, system }`; the panel polls this every 3 s |

Both tools are read-only. The panel cannot kill or stop processes.

## Configuration

Training root resolution order:

1. `config.json` in `ZCODE_PLUGIN_DATA` → `{"yoloRoot": "D:/path/to/project"}`
2. `WORKBENCH_YOLO_ROOT` environment variable
3. current working directory (the ZCode project directory)

## Build

Requires Node 20+.

```bash
npm install
npm run build     # dist/server.mjs + dist/ui/panel.html
npm run smoke     # MCP stdio handshake, tools, panel resource
```

The build bundles all runtime dependencies with esbuild; `node_modules` is not needed at install time. The panel is inlined into a single HTML file (host limit: 4 MiB).

## Local preview

`npm run build` also writes `dev/preview.html` with mock data. Serve it with any static server and open it in a browser to check layout and dark/light themes without ZCode.

## Files

```
.zcode-plugin/plugin.json   manifest (MCP server + ui.surfaces)
src/server/main.mjs         MCP server and data collectors
src/ui/                     panel HTML/CSS/JS
scripts/build.mjs           esbuild bundle + HTML inlining
scripts/smoke.mjs           MCP protocol smoke test
skills/workbench/SKILL.md   tells the agent when to open/read the workbench
```

## Troubleshooting

- **Panel not listed** — check `~/.zcode/cli/log/zcode-*.jsonl` for `plugin_manifest_invalid`. The plugin directory name must equal the manifest `name`, and `ui.surfaces[].server` must match a key in `mcpServers`.
- **Empty training card** — `runs/train` has no `results.csv` yet; the panel shows an "尚未开始训练" empty state.
- **No GPU data** — `nvidia-smi` was not found in PATH, `%SystemRoot%\System32` or the NVSMI directory; the panel degrades gracefully.
- **Panel unavailable** — plugin panels require ZCode Desktop with a local workspace; remote/web sessions do not render them.

## License

MIT
