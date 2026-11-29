# ZCode 工作台

一个 ZCode 侧边面板插件，把本机的工作状态集中到一个面板里：

- **Agent 任务**：活动子代理、最近会话、后台命令输出
- **YOLO 训练**：最新 Ultralytics 实验的 epoch、mAP50 / mAP50-95、Precision/Recall、best.pt、GPU、数据集与 `experiments.csv`
- **系统**：CPU、内存、GPU（`nvidia-smi`）以及 Python/Node 进程

只读，每 3 秒轮询一次，跟随宿主深/浅色主题。

简体中文 | [English](README.en.md)

| 深色 | 浅色 |
| --- | --- |
| ![工作台深色面板](docs/screenshots/panel-dark.png) | ![工作台浅色面板](docs/screenshots/panel-light.png) |

## 安装

### 从本仓库安装（推荐）

1. 在 ZCode Desktop 打开 **插件市场 → 添加 → 添加插件市场**
2. 粘贴 `https://github.com/0bit-core/zcode-workbench`
3. 打开 `zcode-workbench` 市场，安装 **工作台（Workbench）**
4. 新建本地任务，然后打开右侧栏 **+ → 工作台**（或对 Agent 说「打开工作台」）

### 从本地克隆安装

```bash
git clone https://github.com/0bit-core/zcode-workbench.git
```

把克隆目录添加为插件市场，再安装 `workbench`。

## 配置

训练项目根目录默认是 ZCode 项目目录。可用以下任一方式覆盖：

- 插件 MCP server 环境变量 `WORKBENCH_YOLO_ROOT`
- 插件数据目录（`ZCODE_PLUGIN_DATA`）下的 `config.json`：

```json
{ "yoloRoot": "D:/projects/my_yolo" }
```

`config.json` 优先于环境变量。面板要求该目录是标准 Ultralytics 结构（`runs/train/<exp>/results.csv`、`args.yaml`、`weights/best.pt`、`experiments.csv`、`datasets/`）。

## 工作原理

```
workbench/dist/server.mjs      MCP stdio 服务：读取本机状态、提供面板资源
workbench/dist/ui/panel.html   MCP App 面板：每 3 秒调用 get_snapshot
```

- `open_workbench`：打开侧边面板并返回快照
- `get_snapshot`：返回 `{ agents, training, system }`

面板是 MCP App（`.zcode-plugin/plugin.json` 里的 `ui.surfaces`），由 ZCode Desktop 在侧边栏渲染。不访问网络，只读取本地文件、进程列表和 `nvidia-smi`。

## 构建

需要 Node 20+。

```bash
cd workbench
npm install
npm run build
npm run smoke
```

`dist/` 已提交，仓库可直接作为插件市场使用，无需构建。

## 环境与限制

- 需要 ZCode Desktop 的本地工作区；远程/网页会话不渲染面板。
- 系统卡面向 Windows（PowerShell CIM + `nvidia-smi`），其他平台会优雅降级。
- 面板 HTML 必须低于宿主 4 MiB 上限。

## 仓库结构

```
marketplace.json          插件市场目录（名称：zcode-workbench）
workbench/                插件本体
  .zcode-plugin/plugin.json
  dist/                   构建后的 server 与 panel
  src/                    JavaScript 源码
  scripts/                构建与冒烟测试
  skills/workbench/       Agent 技能
docs/screenshots/         README 截图
```

## 许可证

MIT，见 [LICENSE](LICENSE)。
