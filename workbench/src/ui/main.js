import { App } from "@modelcontextprotocol/ext-apps";

const MOCK = window.__WORKBENCH_MOCK__ || null;

const app = new App({ name: "workbench", version: "0.1.1" }, { availableDisplayModes: ["inline", "fullscreen"] });

const state = {
  data: null,
  error: null,
  fatal: null,
  auto: true,
  busy: false,
  lastAt: 0,
  timer: null,
};

const $ = (sel, root = document) => root.querySelector(sel);

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function msg(error) {
  return error && error.message ? error.message : String(error);
}

function ago(ms) {
  if (!ms) return "—";
  const delta = Date.now() - ms;
  if (delta < 0) return "刚刚";
  if (delta < 5000) return "刚刚";
  if (delta < 60000) return `${Math.round(delta / 1000)} 秒前`;
  if (delta < 3600000) return `${Math.round(delta / 60000)} 分钟前`;
  if (delta < 86400000) return `${Math.round(delta / 3600000)} 小时前`;
  return `${Math.round(delta / 86400000)} 天前`;
}

function fmtDuration(ms) {
  if (ms == null) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

function fmtNum(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  return new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

function pct(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : "—";
}

function clock(ms) {
  return ms ? new Date(ms).toLocaleTimeString("zh-CN", { hour12: false }) : "—";
}

function applyTheme() {
  let theme = null;
  try {
    theme = app.getHostContext?.()?.theme || null;
  } catch {
    theme = null;
  }
  if (!theme) theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

function bar(label, ratio, detail, tone = "") {
  const clamped = ratio == null ? null : Math.max(0, Math.min(100, Math.round(ratio)));
  return `<div class="bar-row">
    <div class="bar-label"><span>${esc(label)}</span><span>${esc(detail)}</span></div>
    <div class="bar"><i class="${tone}" style="width:${clamped == null ? 0 : clamped}%"></i></div>
  </div>`;
}

function sparkline(history) {
  const points = (history || []).filter((p) => Number.isFinite(p.mAP50));
  if (points.length < 2) return "";
  const width = 300;
  const height = 52;
  const pad = 3;
  const xs = points.map((_, i) => pad + (i * (width - 2 * pad)) / (points.length - 1));
  const ys = points.map((p) => height - pad - p.mAP50 * (height - 2 * pad));
  const line = xs.map((x, i) => `${x.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  const lastX = xs[xs.length - 1].toFixed(1);
  const lastY = ys[ys.length - 1].toFixed(1);
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="mAP50 随 epoch 变化">
    <polygon class="spark-area" points="${area}"/>
    <polyline class="spark-line" points="${line}"/>
    <circle class="spark-dot" cx="${lastX}" cy="${lastY}" r="2.6"/>
  </svg>`;
}

function topbar() {
  return `<header class="topbar">
    <div class="brand">
      <span class="glyph" aria-hidden="true">▦</span>
      <div>
        <h1>工作台</h1>
        <div class="sub">${state.lastAt ? `更新于 ${clock(state.lastAt)}` : "连接中…"} · Agent · 训练 · 系统</div>
      </div>
    </div>
    <div class="actions">
      <button id="btn-refresh" class="btn" ${state.busy ? "disabled" : ""}>${state.busy ? "刷新中" : "刷新"}</button>
      <button id="btn-auto" class="btn ${state.auto ? "on" : ""}" title="每 3 秒自动刷新">自动 ${state.auto ? "开" : "关"}</button>
    </div>
  </header>`;
}

function agentCard(agents) {
  const subs = agents.subagents || [];
  const sessions = agents.sessions || [];
  const background = agents.background || [];

  const subItems = subs
    .map((agent) => {
      const tone = agent.status === "running" ? "good" : agent.status === "failed" || agent.status === "error" ? "bad" : agent.status === "stale" ? "warn" : "idle";
      const extra = [
        agent.status,
        agent.durationMs != null ? fmtDuration(agent.durationMs) : null,
        agent.tokens != null ? `${fmtNum(agent.tokens)} tok` : null,
        agent.toolUses != null ? `${agent.toolUses} 次工具` : null,
        agent.currentSession ? "当前会话" : null,
      ].filter(Boolean);
      return `<li class="item">
        <div class="item-head">
          <span class="dot ${tone}" aria-hidden="true"></span>
          <span class="name">${esc(agent.profile)}</span>
          <span class="pill">${esc(agent.shortId)}</span>
          <span class="grow"></span>
          <span class="meta" title="${esc(agent.updatedAt || "")}">${esc(ago(agent.updatedMs))}</span>
        </div>
        <div class="desc">${esc(agent.description || "(无描述)")}</div>
        <div class="meta">${esc(extra.join(" · "))}</div>
      </li>`;
    })
    .join("");

  const sessionRows = sessions
    .map(
      (session) => `<div class="row">
        <span class="dot ${session.active ? "good" : "idle"}" aria-hidden="true"></span>
        <code>${esc(session.id.slice(0, 22))}</code>
        ${session.current ? '<span class="pill ok">当前</span>' : ""}
        <span class="grow"></span>
        <span class="meta">${esc(ago(session.mtime))}</span>
      </div>`
    )
    .join("");

  const bgRows = background
    .map(
      (item) => `<div class="row">
        <span class="dot ${item.active ? "warn" : "idle"}" aria-hidden="true"></span>
        <code>${esc(item.call.slice(0, 20))}</code>
        <span class="grow"></span>
        <span class="meta">${Math.max(1, Math.round(item.size / 1024))} KB · ${esc(ago(item.mtime))}</span>
      </div>`
    )
    .join("");

  return `<section class="card card-agent">
    <div class="card-head"><h2>Agent 任务</h2><span class="stamp">${esc(ago(agents.collectedAt))}更新</span></div>
    <div class="stat-row">
      <div class="stat"><b>${agents.activeSubagents ?? 0}</b><span>活动子代理</span></div>
      <div class="stat"><b>${agents.activeSessions ?? 0}</b><span>活动会话</span></div>
      <div class="stat"><b>${agents.backgroundActive ?? 0}</b><span>后台命令</span></div>
    </div>
    ${agents.error ? `<div class="err"><span class="grow">${esc(agents.error)}</span></div>` : ""}
    ${subs.length ? `<ul class="list">${subItems}</ul>` : '<div class="empty">最近 7 天没有子代理记录。对话里派发子任务后会出现在这里。</div>'}
    ${
      sessions.length || background.length
        ? `<details><summary>最近会话 ${sessions.length} 个 · 后台命令 ${background.length} 条</summary>${sessionRows}${bgRows}</details>`
        : ""
    }
  </section>`;
}

function trainingCard(training, system) {
  const head = `<div class="card-head"><h2>YOLO 训练</h2><span class="stamp">${esc(training.projectRoot || "未配置")}</span></div>`;
  if (!training.exists) {
    return `<section class="card">${head}<div class="empty">项目目录不存在：<code>${esc(training.projectRoot || "?")}</code><br/>可在插件数据目录的 <code>config.json</code> 里改 <code>yoloRoot</code>。</div></section>`;
  }
  const latest = training.latest;
  if (!latest) {
    const dataset = training.dataset;
    return `<section class="card">${head}
      <div class="empty"><b>尚未开始训练</b> —— <code>runs/train</code> 为空。<br/>按 docs/training_guide.md 跑：<br/><code>scripts\\train_baseline.bat exp_MMDD_yolov8n_640_baseline_v1</code></div>
      ${
        dataset
          ? `<div class="chips">
              <span class="chip">train <b>${dataset.images.train}</b></span>
              <span class="chip">val <b>${dataset.images.val}</b></span>
              <span class="chip">test <b>${dataset.images.test}</b></span>
              <span class="chip">实验记录 <b>${training.experiments?.rows ?? 0}</b> 条</span>
            </div>`
          : ""
      }
    </section>`;
  }

  const total = latest.totalEpochs;
  const ratio = total ? ((latest.epoch || 0) / total) * 100 : null;
  const status = latest.active ? '<span class="pill ok">训练中</span>' : '<span class="pill">已结束</span>';
  const gpu = system.gpu || {};
  const dataset = training.dataset;
  const exp = training.experiments;
  const args = latest.args || {};

  return `<section class="card">
    <div class="card-head"><h2>YOLO 训练</h2><span class="stamp">${esc(ago(latest.mtime))}更新</span></div>
    <div class="item-head" style="margin-bottom:2px">
      <span class="name" style="font-size:13px;flex:1;min-width:0">${esc(latest.exp)}</span>
      ${status}
    </div>
    <div class="meta" style="margin-bottom:6px">${esc(latest.epoch ?? "—")}${total ? " / " + total : ""} epoch${latest.elapsedSec != null ? ` · 已训练 ${fmtDuration(latest.elapsedSec * 1000)}` : ""}</div>
    ${bar("进度", ratio, total ? `${Math.round(ratio ?? 0)}%` : "epoch 数未知", latest.active ? "good" : "")}
    <div class="metrics">
      <div class="metric"><b>${pct(latest.mAP50)}</b><span>mAP50</span></div>
      <div class="metric"><b>${pct(latest.mAP50_95)}</b><span>mAP50-95</span></div>
      <div class="metric"><b>${pct(latest.precision)}</b><span>Precision</span></div>
      <div class="metric"><b>${pct(latest.recall)}</b><span>Recall</span></div>
    </div>
    ${sparkline(latest.history)}
    ${
      gpu.available
        ? bar(`GPU ${gpu.name || ""}`, gpu.util, `${gpu.memUsedMB ?? "?"} / ${gpu.memTotalMB ?? "?"} MB · ${gpu.tempC ?? "?"}°C${gpu.powerW != null ? " · " + gpu.powerW + " W" : ""}`, gpu.util >= 90 ? "warn" : "good")
        : '<div class="empty" style="padding:8px;margin-top:6px">nvidia-smi 不可用，GPU 数据缺失。</div>'
    }
    <div class="chips">
      <span class="chip">best <b>${latest.weights?.bestMB ?? "—"} MB</b> · ${esc(ago(Date.parse(latest.weights?.bestAt || "") || 0))}</span>
      ${args.imgsz ? `<span class="chip">imgsz <b>${esc(args.imgsz)}</b></span>` : ""}
      ${args.batch ? `<span class="chip">batch <b>${esc(args.batch)}</b></span>` : ""}
      ${args.model ? `<span class="chip">${esc(String(args.model).split(/[\\\\/]/).pop())}</span>` : ""}
      ${dataset ? `<span class="chip">数据 <b>${dataset.totalImages}</b> 图 / <b>${dataset.totalLabels}</b> 标签</span>` : ""}
      ${exp ? `<span class="chip">experiments.csv <b>${exp.rows}</b> 条</span>` : ""}
    </div>
    ${
      exp && exp.last && exp.last.length
        ? `<details><summary>最近实验记录</summary>${exp.last
            .slice()
            .reverse()
            .map(
              (row) => `<div class="row"><code>${esc(row.expId)}</code><span class="grow"></span><span class="meta">${esc(row.date)} · mAP50 ${pct(row.mAP50)}</span></div>`
            )
            .join("")}</details>`
        : ""
    }
  </section>`;
}

function systemCard(system) {
  const gpu = system.gpu || {};
  const mem = system.mem;
  const procs = system.processes || [];
  const rows = procs
    .map(
      (p) => `<tr class="${p.kind === "training" ? "training" : ""}">
        <td title="${esc(p.cmd)}">${esc(p.name)}${p.kind === "training" ? " · 训练" : p.kind === "jupyter" ? " · Jupyter" : p.kind === "zcode" ? " · ZCode" : ""}</td>
        <td class="num">${esc(p.pid)}</td>
        <td class="num">${p.memMB != null ? p.memMB + " MB" : "—"}</td>
      </tr>
      <tr><td colspan="3" class="meta" style="border-bottom:1px dashed var(--border);padding-top:0" title="${esc(p.cmd)}">${esc(p.cmd || "")}</td></tr>`
    )
    .join("");

  return `<section class="card">
    <div class="card-head"><h2>系统</h2><span class="stamp">${esc(ago(system.collectedAt))}更新</span></div>
    ${bar("CPU", system.cpu, system.cpu != null ? system.cpu + "%" : "不可用", system.cpu >= 85 ? "bad" : system.cpu >= 60 ? "warn" : "good")}
    ${bar("内存", mem?.pct, mem ? `${mem.usedMB} / ${mem.totalMB} MB` : "不可用", mem?.pct >= 90 ? "bad" : mem?.pct >= 75 ? "warn" : "good")}
    ${gpu.available ? bar("GPU", gpu.util, `${gpu.util ?? "?"}% · ${gpu.memUsedMB ?? "?"}/${gpu.memTotalMB ?? "?"} MB`, gpu.util >= 90 ? "warn" : "good") : '<div class="meta" style="margin:6px 0">GPU 不可用</div>'}
    ${system.error ? `<div class="err"><span class="grow">${esc(system.error)}</span></div>` : ""}
    ${
      rows
        ? `<table class="proc-table"><thead><tr><th>进程</th><th class="num">PID</th><th class="num">内存</th></tr></thead><tbody>${rows}</tbody></table>`
        : '<div class="empty" style="margin-top:6px">没有 Python / Node 进程在运行。</div>'
    }
  </section>`;
}

function footer(data) {
  const root = data?.training?.projectRoot || "—";
  return `<div class="footer">扫描目录：<code>${esc(root)}</code> · 每 3 秒自动刷新 · 只读面板，不会结束任何进程。</div>`;
}

function render() {
  const root = $("#app");
  if (!root) return;
  if (state.fatal) {
    root.innerHTML = `<div class="fatal"><p><b>工作台面板需要在 ZCode 桌面端打开。</b></p><p>请在右侧栏「+」里选择「工作台」，或在对话里说「打开工作台」。</p><p class="meta">${esc(state.fatal)}</p></div>`;
    return;
  }
  const scrollTop = document.scrollingElement ? document.scrollingElement.scrollTop : 0;
  const data = state.data;
  root.innerHTML = `${topbar()}${state.error ? `<div class="err"><span class="grow">${esc(state.error)}</span><button id="btn-retry" class="btn">重试</button></div>` : ""}${
    data
      ? `<div class="grid">${agentCard(data.agents || {})}${trainingCard(data.training || {}, data.system || {})}${systemCard(data.system || {})}</div>${footer(data)}`
      : '<div class="loading">正在读取进程数据…</div>'
  }`;
  bind();
  if (document.scrollingElement) document.scrollingElement.scrollTop = scrollTop;
}

function bind() {
  $("#btn-refresh")?.addEventListener("click", () => refresh());
  $("#btn-retry")?.addEventListener("click", () => refresh());
  $("#btn-auto")?.addEventListener("click", () => {
    state.auto = !state.auto;
    try {
      localStorage.setItem("workbench.auto", state.auto ? "1" : "0");
    } catch {
      // ignore storage failures
    }
    schedule();
    render();
  });
}

async function refresh() {
  if (state.busy) return;
  if (MOCK) {
    state.data = MOCK;
    state.error = null;
    state.lastAt = Date.now();
    render();
    return;
  }
  state.busy = true;
  render();
  try {
    const result = await app.callServerTool({ name: "get_snapshot", arguments: {} }, { timeout: 15000 });
    if (result && result.structuredContent) {
      state.data = result.structuredContent;
      state.error = null;
      state.lastAt = Date.now();
    } else {
      state.error = "宿主返回了未知的数据格式。";
    }
  } catch (error) {
    state.error = `刷新失败：${msg(error)}`;
  }
  state.busy = false;
  render();
}

function schedule() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
  if (!state.auto || MOCK) return;
  state.timer = setInterval(() => {
    if (!document.hidden) refresh();
  }, 3000);
}

app.ontoolresult = (result) => {
  if (result && result.structuredContent) {
    state.data = result.structuredContent;
    state.lastAt = Date.now();
    state.error = null;
    render();
  }
};

app.onhostcontextchanged = () => applyTheme();

async function init() {
  try {
    state.auto = localStorage.getItem("workbench.auto") !== "0";
  } catch {
    state.auto = true;
  }
  applyTheme();
  if (MOCK) {
    state.data = MOCK;
    state.lastAt = Date.now();
    render();
    return;
  }
  try {
    await app.connect();
  } catch (error) {
    state.fatal = `宿主连接失败：${msg(error)}`;
    render();
    return;
  }
  applyTheme();
  await refresh();
  schedule();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });
}

init();
