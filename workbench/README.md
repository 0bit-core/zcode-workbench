# 工作台（ZCode 插件）

ZCode 工作台侧边面板的插件实现。安装与总览见[仓库根 README](../README.md)。

简体中文 | [English](README.en.md)

![工作台](../docs/screenshots/panel-dark.png)

## 显示内容

- **Agent 任务**：从 `~/.zcode/cli/agents/*/agent_*/metadata.json` 读取子代理（类型、状态、耗时、Token、工具次数），从 rollout 日志读取活动会话，从 `~/.zcode/cli/exec/` 读取最近后台命令输出。
- **YOLO 训练**：最新 `runs/train/<exp>/results.csv` 行（epoch、mAP50、mAP50-95、Precision、Recall）、mAP50 迷你曲线、`args.yaml`、`weights/best.pt`、数据集计数、`experiments.csv`，以及训练进程。
- **系统**：CPU/内存（PowerShell CIM）、GPU 利用率/显存/温度/功耗（`nvidia-smi`）、Python/Node 进程及截断的命令行。

## 工具

| 工具 | 用途 |
| --- | --- |
| `open_workbench` | 打开侧边面板（工具元数据声明 `ui.resourceUri` + `openai/ui` fullscreen），并返回快照 |
| `get_snapshot` | 返回 `{ agents, training, system }`；面板每 3 秒轮询 |

两个工具都是只读的，面板不能结束或停止任何进程。

## 配置

训练根目录解析顺序：

1. `ZCODE_PLUGIN_DATA` 下的 `config.json` → `{"yoloRoot": "D:/path/to/project"}`
2. 环境变量 `WORKBENCH_YOLO_ROOT`
3. 当前工作目录（ZCode 项目目录）

## 构建

需要 Node 20+。

```bash
npm install
npm run build     # dist/server.mjs + dist/ui/panel.html
npm run smoke     # MCP stdio 握手、工具、面板资源
```

构建用 esbuild 打包全部运行时依赖；安装时不需要 `node_modules`。面板内联为单个 HTML 文件（宿主上限 4 MiB）。

## 本地预览

`npm run build` 还会用 mock 数据生成 `dev/preview.html`。用任意静态服务器打开，即可在浏览器里检查布局与深/浅色主题，无需启动 ZCode。

## 文件

```
.zcode-plugin/plugin.json   清单（MCP server + ui.surfaces）
src/server/main.mjs         MCP 服务与数据采集
src/ui/                     面板 HTML/CSS/JS
scripts/build.mjs           esbuild 打包 + HTML 内联
scripts/smoke.mjs           MCP 协议冒烟测试
skills/workbench/SKILL.md   告诉 Agent 何时打开/读取工作台
```

## 排障

- **面板没有出现**：检查 `~/.zcode/cli/log/zcode-*.jsonl` 是否有 `plugin_manifest_invalid`。插件目录名必须等于清单 `name`，且 `ui.surfaces[].server` 必须是 `mcpServers` 里的键。
- **训练卡为空**：`runs/train` 下还没有 `results.csv`，面板会显示「尚未开始训练」空状态。
- **没有 GPU 数据**：PATH、`%SystemRoot%\System32` 或 NVSMI 目录下找不到 `nvidia-smi`，面板会自动降级。
- **面板不可用**：插件面板需要 ZCode Desktop 的本地工作区；远程/网页会话不会渲染。

## 许可证

MIT
