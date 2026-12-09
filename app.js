const state = {
  data: null,
  events: [],
  filtered: [],
  category: "全部",
  hours: 24,
  query: "",
  view: "radar",
  studioId: "",
  staticMode: false,
  refreshing: false,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function cnDate(value, withTime = false) {
  if (!value) return "时间待核";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间待核";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
}

function relativeTime(value) {
  if (!value) return "时间待核";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "时间待核";
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 60) return `${Math.max(1, minutes)}分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}小时前`;
  const days = Math.round(hours / 24);
  return `${days}天前`;
}

function scorePercent(event) {
  return Math.max(8, Math.min(99, Number(event.score || 0)));
}

function eventColor(event) {
  return event.color || "#9d3128";
}

function sourceSummary(event) {
  const names = [...new Set((event.sources || []).map((source) => source.name))];
  if (!names.length) return "公开来源";
  if (names.length === 1) return names[0];
  return `${names[0]}等 ${names.length} 个来源`;
}

function filteredEvents() {
  const now = Date.now();
  const cutoff = now - state.hours * 3600 * 1000;
  const query = state.query.trim().toLowerCase();
  return state.events.filter((event) => {
    if (state.category !== "全部" && event.category !== state.category) return false;
    if (event.published) {
      const published = new Date(event.published).getTime();
      if (Number.isFinite(published) && published < cutoff) return false;
    }
    if (query) {
      const haystack = [
        event.title,
        event.summary,
        event.category,
        ...(event.content?.hashtags || []),
        ...(event.sources || []).map((source) => source.name),
      ].join(" ").toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function applyFilters() {
  state.filtered = filteredEvents();
  renderEvents();
  renderSidebar();
}

function renderCategories() {
  const counts = new Map();
  state.events.forEach((event) => {
    counts.set(event.category, (counts.get(event.category) || 0) + 1);
  });
  const ordered = ["全部", ...counts.keys()];
  $("#categoryStrip").innerHTML = ordered.map((category) => {
    const count = category === "全部" ? state.events.length : counts.get(category);
    return `
      <button class="category-chip ${state.category === category ? "active" : ""}"
        type="button" data-category="${escapeHtml(category)}">
        ${escapeHtml(category)} <span>${count}</span>
      </button>`;
  }).join("");
}

function eventCard(event, index) {
  const color = eventColor(event);
  const labels = (event.labels || []).slice(0, 3)
    .map((label) => `<span class="event-label ${label === "多源" ? "new" : ""}">${escapeHtml(label)}</span>`)
    .join("");
  const uniqueSourceNames = new Set((event.sources || []).map((source) => source.name));
  const sourceCount = Math.min(4, Math.max(1, uniqueSourceNames.size || 1));
  const dots = Array.from({ length: sourceCount }, () => `<i class="source-dot"></i>`).join("");
  return `
    <article class="event-card" tabindex="0" data-event-id="${escapeHtml(event.id)}"
      style="--event-color:${escapeHtml(color)}">
      <div>
        <div class="event-meta">
          <span class="event-tag" style="--tag-color:${escapeHtml(color)}">${escapeHtml(event.category)}</span>
          ${event.is_new ? '<span class="event-label new">新事件</span>' : ""}
          ${labels}
        </div>
        <h3>${escapeHtml(event.title)}</h3>
        <p class="summary">${escapeHtml(event.summary)}</p>
        <div class="event-footer">
          <span>${escapeHtml(relativeTime(event.published))}</span>
          <span>${escapeHtml(event.confidence)}</span>
          <span>${escapeHtml(sourceSummary(event))}</span>
          <span class="source-dots" aria-label="${sourceCount}个来源">${dots}</span>
        </div>
      </div>
      <div class="event-score">
        <div class="score-ring" style="--score:${scorePercent(event)}"><b>${scorePercent(event)}</b></div>
        <span>可发布指数</span>
        <span class="event-action">做贴图 →</span>
      </div>
    </article>`;
}

function renderEvents() {
  const list = $("#eventList");
  const events = state.filtered;
  $("#resultCount").textContent = `${events.length} 条事件 · 按可发布价值排序`;
  if (!events.length) {
    list.innerHTML = `
      <div class="empty-state">
        当前范围内没有匹配事件。<br>
        可以扩大到 3 天或 7 天，也可以清空关键词。
      </div>`;
    return;
  }
  list.innerHTML = events.map(eventCard).join("");
  $$(".event-card", list).forEach((card) => {
    const open = () => openDrawer(card.dataset.eventId);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
  });
}

function renderSidebar() {
  const top = state.filtered;
  const lead = top[0];
  const leadRoot = $("#leadStory");
  if (!lead) {
    leadRoot.innerHTML = '<p>当前时间段暂无事件。</p>';
  } else {
    leadRoot.innerHTML = `
      <div class="lead-story">
        <h3>${escapeHtml(lead.title)}</h3>
        <p>${escapeHtml(lead.summary)}</p>
        <button type="button" data-open-event="${escapeHtml(lead.id)}">查看贴图方案</button>
      </div>`;
  }
  const shortRoot = $("#shortList");
  const picks = top.slice(0, 3);
  shortRoot.innerHTML = picks.length
    ? picks.map((event, index) => `
        <div class="short-item" tabindex="0" data-open-event="${escapeHtml(event.id)}">
          <b>0${index + 1}</b>
          <span>${escapeHtml(event.title)}
            <small>${escapeHtml(event.category)} · ${escapeHtml(event.confidence)}</small>
          </span>
        </div>`).join("")
    : '<div class="empty-state">暂无条目</div>';
  $$("[data-open-event]", document).forEach((node) => {
    node.addEventListener("click", () => openDrawer(node.dataset.openEvent));
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openDrawer(node.dataset.openEvent);
      }
    });
  });
}

function renderStats() {
  const snapshotStats = state.data?.stats || {};
  $("#statEvents").textContent = snapshotStats.events ?? state.events.length;
  $("#statSources").textContent = `${snapshotStats.sources_ok ?? 0}/${snapshotStats.sources_total ?? 0}`;
  $("#statDrafts").textContent = Math.min(state.events.length, 12);
  const generated = state.data?.generated_at;
  $("#liveText").textContent = generated
    ? `${state.refreshing ? "刷新中" : "已更新"} · ${cnDate(generated, true)}`
    : "等待数据";
  $("#liveDot").classList.toggle("online", Boolean(generated));
  $("#liveDot").classList.toggle("working", state.refreshing);
  $("#dateText").textContent = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date());
}

function renderSources() {
  const rows = state.data?.source_status || [];
  const table = $("#sourceTable");
  if (!rows.length) {
    table.innerHTML = '<div class="empty-state">还没有来源扫描结果。</div>';
    return;
  }
  table.innerHTML = `
    <div class="source-row header">
      <span>状态</span><span>来源</span><span>条目</span><span>检查时间</span><span>说明</span>
    </div>
    ${rows.map((row) => `
      <div class="source-row">
        <span class="source-status ${row.ok ? "" : "failed"}">${row.ok ? "在线" : "失败"}</span>
        <a href="${escapeHtml(row.url)}" target="_blank" rel="noopener">${escapeHtml(row.name)}</a>
        <span>${Number(row.count || 0)} 条</span>
        <span>${escapeHtml(cnDate(row.checked_at, true))}</span>
        <span class="source-message">${escapeHtml(row.message)}</span>
      </div>`).join("")}`;
}

function captionFor(event, style = "hot") {
  return event.content?.captions?.[style] || "";
}

function openDrawer(id) {
  const event = state.events.find((row) => row.id === id);
  if (!event) return;
  const captions = event.content?.captions || {};
  const bullets = event.content?.bullets || [];
  const sources = event.sources || [];
  $("#drawerTitle").textContent = event.title;
  $("#drawerBody").innerHTML = `
    <div class="detail-kicker">
      <span>${escapeHtml(event.category)}</span>
      <small>${escapeHtml(cnDate(event.published, true))} · ${escapeHtml(event.confidence)}</small>
    </div>
    <h1>${escapeHtml(event.title)}</h1>
    <p class="detail-summary">${escapeHtml(event.summary)}</p>
    <div class="detail-layout">
      <div class="detail-content">
        <h2>贴图切角</h2>
        <ul class="detail-bullets">
          ${bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}
        </ul>
        <h2>快讯版文案</h2>
        <div class="detail-caption">${escapeHtml(captions.hot || "")}</div>
        <div class="drawer-actions">
          <button type="button" class="primary" data-copy="${escapeHtml(captions.hot || "")}">复制快讯版</button>
          <button type="button" data-generate-image="${escapeHtml(event.id)}" data-image-style="hot">生成图片</button>
          <button type="button" data-go-studio="${escapeHtml(event.id)}">进入贴图工坊</button>
        </div>
        <h2>来源原文</h2>
        <ul class="detail-sources">
          ${sources.map((source) => `
            <li><a href="${escapeHtml(source.url)}" target="_blank" rel="noopener">
              <span>${escapeHtml(source.name)}</span><span>打开原文 ↗</span>
            </a></li>`).join("")}
        </ul>
      </div>
      <aside class="detail-side">
        <div class="mini-poster" style="--event-color:${escapeHtml(eventColor(event))}">
          <small>M O X U N · ${escapeHtml(event.category)}</small>
          <h3>${escapeHtml(event.content?.short_title || event.title)}</h3>
          <p>${escapeHtml(event.summary)}</p>
        </div>
        <div class="detail-score">
          <b>${scorePercent(event)}</b>
          可发布指数
        </div>
      </aside>
    </div>`;
  $$("[data-copy]", $("#drawerBody")).forEach((button) => {
    button.addEventListener("click", () => copyText(button.dataset.copy));
  });
  $$("[data-generate-image]", $("#drawerBody")).forEach((button) => {
    button.addEventListener("click", () => {
      const target = state.events.find((row) => row.id === button.dataset.generateImage);
      if (target) downloadGeneratedImage(target, button.dataset.imageStyle, button);
    });
  });
  $$("[data-go-studio]", $("#drawerBody")).forEach((button) => {
    button.addEventListener("click", () => {
      closeDrawer();
      switchView("studio");
      state.studioId = button.dataset.goStudio;
      renderStudio();
      $("#studioEventSelect").value = state.studioId;
    });
  });
  $("#drawerBackdrop").hidden = false;
  const drawer = $("#detailDrawer");
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
}

function closeDrawer() {
  const drawer = $("#detailDrawer");
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  $("#drawerBackdrop").hidden = true;
  document.body.style.overflow = "";
}

function switchView(view) {
  state.view = view;
  $$(".nav-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  $$(".view").forEach((section) => section.classList.remove("active"));
  $(`#${view}View`).classList.add("active");
  if (view === "studio") renderStudio();
  if (view === "sources") renderSources();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("文案已复制");
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    toast("文案已复制");
  }
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 2200);
}

function eventDateParts(value) {
  const date = new Date(value || Date.now());
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function eventHue(event) {
  const parts = eventDateParts(event.published || state.data?.generated_at);
  const ordinal = Math.floor(Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
  ) / 86400000);
  return (ordinal * 137.508) % 360;
}

function posterTheme(style, event) {
  const hue = Number.isFinite(eventHue(event)) ? eventHue(event) : 35;
  if (style === "knowledge") {
    return {
      label: "知识卡",
      description: "适合收藏和二次解释",
      bg: `hsl(${hue}, 22%, 95%)`,
      ink: "#1d3027",
      muted: "#5b6d61",
      accent: "#2e6951",
      line: `hsla(${hue}, 22%, 28%, .22)`,
    };
  }
  if (style === "interaction") {
    return {
      label: "互动卡",
      description: "适合评论区讨论",
      bg: `hsl(${hue}, 24%, 18%)`,
      ink: "#f2eadb",
      muted: "#aaa394",
      accent: "#d16b52",
      line: "rgba(242,234,219,.18)",
    };
  }
  return {
    label: "快讯卡",
    description: "适合抢先发布热点",
    bg: `hsl(${hue}, 22%, 91%)`,
    ink: "#26221e",
    muted: "#6e6255",
    accent: "#9d3128",
    line: `hsla(${hue}, 20%, 28%, .24)`,
  };
}

function studioTitle(event, style) {
  if (style === "interaction") {
    return event.content?.question || "你怎么看这条书画新闻？";
  }
  const title = event.title || "";
  const mappings = [
    ["世界玉文化展", "世界玉文化展"],
    ["百戏文物展", "国博百戏文物展"],
    ["大馆带小馆", "“大馆带小馆”"],
    ["数字艺术展览", "数字艺术展初评"],
    ["民族美术作品展览", "民族美术作品展"],
    ["兵马俑", "兵马俑赴澳特展"],
    ["莫奈", "莫奈百年展"],
    ["北京文博创意设计大赛", "文博创意设计大赛"],
  ];
  const matched = mappings.find(([keyword]) => title.includes(keyword));
  return matched?.[1] || event.content?.short_title || title;
}

function wrapCanvasText(ctx, text, maxWidth) {
  const characters = [...String(text || "")];
  const lines = [];
  const punctuation = new Set(["，", "。", "；", "：", "、", "！", "？", "”", "’", "」", "』", "）", ")"]);
  let current = "";
  for (const char of characters) {
    if (char === "\n") {
      if (current) lines.push(current);
      current = "";
      continue;
    }
    if (punctuation.has(char) && current) {
      current += char;
      continue;
    }
    const candidate = current + char;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = char;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function fitCanvasText(ctx, text, maxWidth, maxLines, preferredSize, minimumSize, weight = 600) {
  let size = preferredSize;
  let lines = [];
  while (size >= minimumSize) {
    ctx.font = `${weight} ${size}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
    lines = wrapCanvasText(ctx, text, maxWidth);
    if (lines.length <= maxLines) break;
    size -= 4;
  }
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[，。；：、！？]$/, "")}…`;
  }
  return { size, lines };
}

function createPosterCanvas(event, style) {
  const width = 1080;
  const height = 1440;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前浏览器不支持 Canvas");

  const theme = posterTheme(style, event);
  const margin = 76;
  const textWidth = width - margin * 2;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "top";

  const title = studioTitle(event, style);
  const titleLayout = fitCanvasText(
    ctx,
    title,
    textWidth,
    style === "interaction" ? 3 : 3,
    style === "interaction" ? 132 : 152,
    76,
    700,
  );
  ctx.font = `700 ${titleLayout.size}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
  ctx.fillStyle = theme.ink;
  const titleLineHeight = Math.round(titleLayout.size * 1.23);
  let y = 82;
  titleLayout.lines.forEach((line) => {
    ctx.fillText(line, margin, y);
    y += titleLineHeight;
  });

  const accentHeight = Math.max(138, titleLayout.lines.length * titleLineHeight);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(44, 78, 7, accentHeight);

  y += 18;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, y, textWidth, 2);
  y += 42;

  const rawBody = event.summary || event.content?.summary || "";
  const bodyText = /[。！？!?]$/.test(rawBody)
    ? rawBody
    : `${rawBody.replace(/[，；：、\s]+$/, "")}…`;
  const bodyLayout = fitCanvasText(ctx, bodyText, textWidth, 8, 48, 32, 400);
  ctx.font = `400 ${bodyLayout.size}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
  ctx.fillStyle = theme.muted;
  const bodyLineHeight = Math.round(bodyLayout.size * 1.48);
  bodyLayout.lines.forEach((line) => {
    ctx.fillText(line, margin, y);
    y += bodyLineHeight;
  });

  return canvas;
}

async function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("图片生成失败"));
    }, "image/png");
  });
}

function safeFilePart(value) {
  return String(value || "").replace(/[\\/:*?"<>|\\s]+/g, "-").slice(0, 40);
}

async function downloadGeneratedImage(event, style, button) {
  const originalText = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = "生成中…";
  }
  try {
    const canvas = createPosterCanvas(event, style || "hot");
    const blob = await canvasToPngBlob(canvas);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const date = eventDateParts(event.published || state.data?.generated_at);
    anchor.href = url;
    anchor.download = [
      "书画贴图",
      `${date.year}${date.month}${date.day}`,
      safeFilePart(event.category),
      safeFilePart(style),
    ].join("-") + ".png";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast("已生成 1080×1440 PNG");
  } catch (error) {
    console.error(error);
    toast("图片生成失败，请换一个浏览器再试");
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
}

function studioCard(event, style) {
  const theme = posterTheme(style, event);
  const caption = captionFor(event, style);
  const title = studioTitle(event, style);
  const source = event.sources?.[0]?.name || "公开来源";
  return `
    <article class="poster-workbench">
      <header>
        <h2>${theme.label}</h2>
        <span>${theme.description}</span>
      </header>
      <div class="poster-preview ${style}" style="
        --poster-bg:${theme.bg};
        --poster-ink:${theme.ink};
        --poster-muted:${theme.muted};
        --poster-accent:${theme.accent};
        --poster-line:${theme.line};">
        <div class="poster-brand"><span>书画热点雷达</span><i>书</i></div>
        <span class="poster-kicker">${escapeHtml(event.category)} · ${escapeHtml(cnDate(event.published))}</span>
        <h3>${escapeHtml(title)}</h3>
        <p>${escapeHtml(style === "interaction" ? event.content?.question : event.summary)}</p>
        <footer><span>${escapeHtml(source)}</span><span>发布前核对原文</span></footer>
      </div>
      <div class="poster-copy">
        <label>发布文案</label>
        <textarea data-caption="${escapeHtml(event.id)}-${style}">${escapeHtml(caption)}</textarea>
      </div>
      <div class="poster-actions">
        <button type="button" class="primary" data-copy-studio="${escapeHtml(event.id)}-${style}">复制文案</button>
        <button type="button" data-generate-image="${escapeHtml(event.id)}" data-image-style="${escapeHtml(style)}">
          生成图片
        </button>
      </div>
    </article>`;
}

function renderStudio() {
  const studioEvents = state.events.slice(0, 24);
  const select = $("#studioEventSelect");
  if (!studioEvents.length) {
    $("#studioGrid").innerHTML = '<div class="empty-state">暂无可制作的事件。</div>';
    return;
  }
  if (!studioEvents.some((event) => event.id === state.studioId)) {
    state.studioId = studioEvents[0].id;
  }
  select.innerHTML = studioEvents.map((event) =>
    `<option value="${escapeHtml(event.id)}" ${event.id === state.studioId ? "selected" : ""}>
      ${escapeHtml(event.category)}｜${escapeHtml(event.title)}
    </option>`
  ).join("");
  const event = studioEvents.find((row) => row.id === state.studioId);
  $("#studioGrid").innerHTML = ["hot", "knowledge", "interaction"]
    .map((style) => studioCard(event, style))
    .join("");
  $$("[data-copy-studio]", $("#studioGrid")).forEach((button) => {
    button.addEventListener("click", () => {
      const area = $(`textarea[data-caption="${CSS.escape(button.dataset.copyStudio)}"]`);
      copyText(area?.value || "");
    });
  });
  $$("[data-generate-image]", $("#studioGrid")).forEach((button) => {
    button.addEventListener("click", () => {
      const target = state.events.find((row) => row.id === button.dataset.generateImage);
      if (target) downloadGeneratedImage(target, button.dataset.imageStyle, button);
    });
  });
}

async function fetchNews(forceUi = false) {
  const endpoints = state.staticMode ? ["data.json"] : ["/api/news", "data.json"];
  let lastError;
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const contentType = response.headers.get("content-type") || "";
      if (!contentType.includes("json")) throw new Error("非 JSON 响应");
      const data = await response.json();
      state.data = data;
      state.events = data.events || [];
      state.staticMode = endpoint === "data.json";
      renderStats();
      renderCategories();
      applyFilters();
      renderSources();
      if (state.view === "studio") renderStudio();
      return data;
    } catch (error) {
      lastError = error;
    }
  }
  if (forceUi) toast("暂时无法读取数据，请检查网络或重新启动服务");
  throw lastError;
}

async function triggerRefresh() {
  if (state.refreshing) return;
  if (state.staticMode) {
    toast("当前是静态快照。部署后的定时任务会自动更新它");
    return;
  }
  state.refreshing = true;
  $("#refreshButton").classList.add("spinning");
  renderStats();
  try {
    const response = await fetch("/api/refresh", { method: "POST" });
    const payload = await response.json();
    toast(payload.message || "刷新已开始");
    let attempts = 0;
    while (attempts < 30) {
      await new Promise((resolve) => setTimeout(resolve, 2400));
      const health = await fetch("/api/health", { cache: "no-store" }).then((result) => result.json());
      if (!health.refresh?.running) {
        await fetchNews(true);
        break;
      }
      attempts += 1;
    }
  } catch {
    toast("刷新失败，现有页面仍可继续使用");
  } finally {
    state.refreshing = false;
    $("#refreshButton").classList.remove("spinning");
    renderStats();
  }
}

function bindEvents() {
  $$(".nav-button").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.view));
  });
  $("#refreshButton").addEventListener("click", triggerRefresh);
  $("#searchInput").addEventListener("input", (event) => {
    state.query = event.target.value;
    applyFilters();
  });
  $("#categoryStrip").addEventListener("click", (event) => {
    const button = event.target.closest("[data-category]");
    if (!button) return;
    state.category = button.dataset.category;
    renderCategories();
    applyFilters();
  });
  $$(".range-button").forEach((button) => {
    button.addEventListener("click", () => {
      state.hours = Number(button.dataset.hours);
      $$(".range-button").forEach((item) => item.classList.toggle("active", item === button));
      applyFilters();
    });
  });
  $("#clearFilter").addEventListener("click", () => {
    state.category = "全部";
    state.hours = 168;
    state.query = "";
    $("#searchInput").value = "";
    $$(".range-button").forEach((button) => button.classList.toggle("active", button.dataset.hours === "168"));
    renderCategories();
    applyFilters();
  });
  $("#studioEventSelect").addEventListener("change", (event) => {
    state.studioId = event.target.value;
    renderStudio();
    $("#studioEventSelect").value = state.studioId;
  });
  $("#closeDrawer").addEventListener("click", closeDrawer);
  $("#drawerBackdrop").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });
}

async function init() {
  bindEvents();
  renderStats();
  try {
    await fetchNews();
  } catch {
    $("#eventList").innerHTML = `
      <div class="empty-state">
        暂时无法读取资讯。<br>
        请确认服务正在运行，或稍后点击右上角刷新。
      </div>`;
  }
  const requestedView = new URLSearchParams(window.location.search).get("view");
  if (["radar", "studio", "sources"].includes(requestedView)) {
    switchView(requestedView);
  }
  const testImageStyle = new URLSearchParams(window.location.search).get("testImage");
  if (["hot", "knowledge", "interaction"].includes(testImageStyle)) {
    setTimeout(() => {
      const event = state.events[0];
      if (!event) return;
      const canvas = createPosterCanvas(event, testImageStyle);
      const pre = document.createElement("pre");
      pre.id = "generatedImageTest";
      pre.textContent = canvas.toDataURL("image/png");
      document.body.append(pre);
    }, 1200);
  }
  if (new URLSearchParams(window.location.search).get("layout") === "debug") {
    setTimeout(() => {
      const offenders = [...document.querySelectorAll("body *")]
        .map((element) => ({
          selector: `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`,
          left: Math.round(element.getBoundingClientRect().left),
          right: Math.round(element.getBoundingClientRect().right),
          width: Math.round(element.getBoundingClientRect().width),
        }))
        .filter((row) => row.right > window.innerWidth + 1 || row.left < -1)
        .slice(0, 30);
      const pre = document.createElement("pre");
      pre.id = "layoutDebug";
      pre.textContent = JSON.stringify({
        innerWidth: window.innerWidth,
        htmlScrollWidth: document.documentElement.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        offenders,
      }, null, 2);
      document.body.append(pre);
    }, 1200);
  }
  setInterval(() => {
    if (!document.hidden && !state.refreshing) fetchNews().catch(() => {});
  }, 5 * 60 * 1000);
}

init();
