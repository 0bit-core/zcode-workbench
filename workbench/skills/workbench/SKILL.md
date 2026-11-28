---
name: workbench
description: 打开并解读 ZCode 工作台侧边面板，实时查看 Agent 子代理任务、YOLO 训练进度（runs/train、mAP、GPU）和系统进程（CPU/内存/Python、Node 进程）。Use when the user asks 打开工作台/看板/监控面板, 看训练到哪了/训练进度, 子代理在干什么, GPU/显存占用, 或者要盯一次训练或批量任务。
---

# Workbench

工作台是一个 ZCode 侧边面板插件（`ui.surfaces` + MCP App），只读展示三类「工作进程」：

- **Agent 任务**：最近 7 天的子代理（`~/.zcode/cli/agents/*/agent_*/metadata.json`）、活动会话、后台命令输出
- **YOLO 训练**：训练项目（默认当前工作区，可用 `WORKBENCH_YOLO_ROOT` 或插件 data 下 `config.json` 指定）的 `runs/train/*` 最新实验、逐 epoch mAP、best.pt、GPU、数据集与 `experiments.csv` 统计
- **系统**：CPU/内存、nvidia-smi、Python/Node 进程表

## 何时调用

用户说「打开工作台 / 看板 / 监控面板」→ 调用 `open_workbench`，面板会自动在右侧栏打开。
用户问「现在几个子代理 / 训练到第几个 epoch / GPU 多少」→ 调用 `get_snapshot`，用返回的 JSON 直接回答，不必打开面板。
需要同时看趋势和现场状态 → 先 `open_workbench`，再用 Snapshot 里的数字做文字总结。

## 工具

- `open_workbench`：打开面板，返回同一份快照。
- `get_snapshot`：只取数据（面板每 3 秒轮询的就是它）。

快照结构：

```
{
  ts, plugin: {name, version, surface},
  agents: { activeSubagents, activeSessions, backgroundActive, subagents[], sessions[], background[] },
  training: { projectRoot, exists, latest: { exp, epoch, totalEpochs, mAP50, mAP50_95,
              precision, recall, history[], args, weights, active }, experiments, dataset },
  system: { cpu, mem, gpu: {available, name, util, memUsedMB, memTotalMB, tempC, powerW}, processes[] }
}
```

mAP 是 0–1 的小数，转百分比再对用户说。`training.latest == null` 表示还没开训——这时提醒用户按 `docs/training_guide.md` 走 `scripts\train_baseline.bat`，不要编造指标。

## 注意

- 面板只在 ZCode 桌面端本地会话可见；远程/网页会话会退化为普通工具结果。
- 默认训练目录是当前工作区；如需改，设置环境变量 `WORKBENCH_YOLO_ROOT`，或编辑插件数据目录（`ZCODE_PLUGIN_DATA`）下的 `config.json`：`{"yoloRoot": "D:/path/to/project"}`（优先于环境变量）。
- 面板只读，不提供结束进程的操作。要停训练请让用户在终端按 Ctrl+C。
