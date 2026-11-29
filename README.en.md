# ZCode Workbench

[简体中文](README.md) | English

A side-panel workbench for [ZCode](https://z.ai) that shows your working machine in one place:

- **Agent tasks** — active subagents, recent sessions, background command output
- **YOLO training** — the latest Ultralytics run: epoch, mAP50 / mAP50-95, precision/recall, best.pt, GPU, dataset and `experiments.csv`
- **System** — CPU, memory, GPU (`nvidia-smi`) and Python/Node processes

Read-only. Polls every 3 seconds. Follows the host light/dark theme.

| Dark | Light |
| --- | --- |
| ![Workbench panel — dark](docs/screenshots/panel-dark.png) | ![Workbench panel — light](docs/screenshots/panel-light.png) |

## Install

### From this repository (recommended)

1. In ZCode Desktop open **Plugin Marketplace → Add → Add Plugin Marketplace**.
2. Paste `https://github.com/0bit-core/zcode-workbench`.
3. Open the `zcode-workbench` market and install **Workbench**.
4. Start a local task, then open the side pane **+ → 工作台** (or ask the agent: `打开工作台`).

### From a local clone

```bash
git clone https://github.com/0bit-core/zcode-workbench.git
```

Add the cloned directory as a plugin marketplace in ZCode, then install `workbench`.

## Configuration

The training project root defaults to the ZCode project directory. Override it with either:

- the `WORKBENCH_YOLO_ROOT` environment variable in the plugin's MCP server entry, or
- `config.json` in the plugin data directory (`ZCODE_PLUGIN_DATA`):

```json
{ "yoloRoot": "D:/projects/my_yolo" }
```

The config file wins over the environment variable. The panel expects a standard Ultralytics layout under that root (`runs/train/<exp>/results.csv`, `args.yaml`, `weights/best.pt`, `experiments.csv`, `datasets/`).

## How it works

```
workbench/dist/server.mjs      MCP stdio server — reads local state, serves the panel
workbench/dist/ui/panel.html   MCP App panel — calls get_snapshot every 3 s
```

- `open_workbench` — opens the side panel and returns a snapshot
- `get_snapshot` — returns `{ agents, training, system }`

The panel is an MCP App (`ui.surfaces` in `.zcode-plugin/plugin.json`), rendered by ZCode Desktop in its side pane. No network access: the plugin only reads local files, the process list and `nvidia-smi`.

## Build

Requires Node 20+.

```bash
cd workbench
npm install
npm run build
npm run smoke
```

`dist/` is committed, so the repository can be used as a marketplace without a build step.

## Requirements and limits

- ZCode Desktop with a local workspace; panels are not rendered in remote/web sessions.
- The system card is Windows-oriented (PowerShell CIM + `nvidia-smi`). Other platforms degrade gracefully.
- Panel HTML must stay below the host's 4 MiB limit.

## Repository layout

```
marketplace.json          marketplace catalog (name: zcode-workbench)
workbench/                the plugin
  .zcode-plugin/plugin.json
  dist/                   built server + panel
  src/                    JavaScript sources
  scripts/                build + smoke test
  skills/workbench/       agent skill
docs/screenshots/         README screenshots
```

## License

MIT — see [LICENSE](LICENSE).
