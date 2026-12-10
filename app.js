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
  const newsUrl = event.sources?.[0]?.url || "";
  const labels = (event.labels || []).slice(0, 3)
    .map((label) => `<span class="event-label ${label === "多源" ? "new" : ""}">${escapeHtml(label)}</span>`)
    .join("");
  const uniqueSourceNames = new Set((event.sources || []).map((source) => source.name));
  const sourceCount = Math.min(4, Math.max(1, uniqueSourceNames.size || 1));
  const dots = Array.from({ length: sourceCount }, () => `<i class="source-dot"></i>`).join("");
  return `
    <article class="event-card" tabindex="0" data-event-id="${escapeHtml(event.id)}"
      data-news-url="${escapeHtml(newsUrl)}"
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
        <button class="event-action" type="button" data-make-poster="${escapeHtml(event.id)}">做贴图 →</button>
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
    const openNews = () => {
      if (card.dataset.newsUrl) {
        window.open(card.dataset.newsUrl, "_blank", "noopener,noreferrer");
      } else {
        openDrawer(card.dataset.eventId);
      }
    };
    card.addEventListener("click", (event) => {
      if (event.target.closest("[data-make-poster]")) return;
      openNews();
    });
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openNews();
      }
    });
  });
  $$("[data-make-poster]", list).forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      openStudioForEvent(button.dataset.makePoster);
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
        <button type="button" data-make-poster="${escapeHtml(lead.id)}">生成贴图</button>
      </div>`;
  }
  const shortRoot = $("#shortList");
  const picks = top.slice(0, 3);
  shortRoot.innerHTML = picks.length
    ? picks.map((event, index) => `
        <div class="short-item" tabindex="0" data-open-event="${escapeHtml(event.id)}"
          data-news-url="${escapeHtml(event.sources?.[0]?.url || "")}">
          <b>0${index + 1}</b>
          <span>${escapeHtml(event.title)}
            <small>${escapeHtml(event.category)} · ${escapeHtml(event.confidence)}</small>
          </span>
        </div>`).join("")
    : '<div class="empty-state">暂无条目</div>';
  $$("[data-open-event]", document).forEach((node) => {
    const openNews = () => {
      if (node.dataset.newsUrl) {
        window.open(node.dataset.newsUrl, "_blank", "noopener,noreferrer");
      } else {
        openDrawer(node.dataset.openEvent);
      }
    };
    node.addEventListener("click", openNews);
    node.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openNews();
      }
    });
  });
  $$("[data-make-poster]", leadRoot).forEach((button) => {
    button.addEventListener("click", () => openStudioForEvent(button.dataset.makePoster));
  });
}

function renderStats() {
  const snapshotStats = state.data?.stats || {};
  $("#statEvents").textContent = snapshotStats.events ?? state.events.length;
  $("#statNew").textContent = snapshotStats.new_events ?? 0;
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
  $$("[data-go-studio]", $("#drawerBody")).forEach((button) => {
    button.addEventListener("click", () => {
      closeDrawer();
      openStudioForEvent(button.dataset.goStudio);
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

function openStudioForEvent(id) {
  state.studioId = id;
  switchView("studio");
}

function syncViewUrl() {
  const url = new URL(window.location.href);
  if (state.view === "studio") {
    url.searchParams.set("view", "studio");
    if (state.studioId) url.searchParams.set("event", state.studioId);
  } else {
    url.searchParams.delete("view");
    url.searchParams.delete("event");
  }
  window.history.pushState({}, "", url);
}

function switchView(view) {
  state.view = view;
  $$(".nav-button").forEach((button) => {
    button.classList.toggle("active", button.dataset.view === view);
  });
  $$(".view").forEach((section) => section.classList.remove("active"));
  $(`#${view}View`).classList.add("active");
  if (view === "studio") renderStudio();
  syncViewUrl();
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

const STUDIO_STYLES = [
  {
    id: "poster",
    label: "大字海报",
    description: "标题主导，适合热点",
    caption: "hot",
  },
  {
    id: "ink",
    label: "文人纸墨",
    description: "传统留白，适合书画",
    caption: "knowledge",
  },
  {
    id: "brief",
    label: "新闻简讯",
    description: "重点清晰，适合资讯",
    caption: "hot",
  },
  {
    id: "exhibition",
    label: "展讯清单",
    description: "日期与内容并重",
    caption: "hot",
  },
  {
    id: "question",
    label: "深色问答",
    description: "问题引导，适合互动",
    caption: "interaction",
  },
  {
    id: "grid",
    label: "纯色格栅",
    description: "现代块面，适合日更",
    caption: "knowledge",
  },
];

const STUDIO_STYLE_MAP = Object.fromEntries(
  STUDIO_STYLES.map((style) => [style.id, style]),
);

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
  if (style === "ink") {
    return {
      bg: `hsl(${hue}, 18%, 91%)`,
      ink: "#2a211a",
      muted: "#695a4b",
      accent: "#9a3027",
      line: `hsla(${hue}, 18%, 28%, .24)`,
    };
  }
  if (style === "brief") {
    return {
      bg: `hsl(${hue}, 16%, 96%)`,
      ink: "#172128",
      muted: "#52616a",
      accent: "#355d72",
      line: `hsla(${hue}, 20%, 30%, .2)`,
    };
  }
  if (style === "exhibition") {
    return {
      bg: `hsl(${hue}, 17%, 92%)`,
      ink: "#29231e",
      muted: "#665a4e",
      accent: "#8b4b32",
      line: `hsla(${hue}, 18%, 28%, .22)`,
    };
  }
  if (style === "question") {
    return {
      bg: `hsl(${hue}, 24%, 18%)`,
      ink: "#f2eadb",
      muted: "#aaa394",
      accent: "#d16b52",
      line: "rgba(242,234,219,.18)",
    };
  }
  if (style === "grid") {
    return {
      bg: `hsl(${hue}, 26%, 91%)`,
      ink: "#1e1d1a",
      muted: "#5e574d",
      accent: "#355c50",
      line: `hsla(${hue}, 24%, 24%, .28)`,
    };
  }
  return {
    bg: `hsl(${hue}, 22%, 91%)`,
    ink: "#26221e",
    muted: "#6e6255",
    accent: "#9d3128",
    line: `hsla(${hue}, 20%, 28%, .24)`,
  };
}

function studioTitle(event, style) {
  if (style === "question") {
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
    size -= 2;
  }
  if (lines.length > maxLines) {
    for (let smaller = minimumSize - 2; smaller >= 18; smaller -= 2) {
      ctx.font = `${weight} ${smaller}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
      lines = wrapCanvasText(ctx, text, maxWidth);
      if (lines.length <= maxLines) {
        size = smaller;
        break;
      }
      size = smaller;
    }
  }
  return { size, lines };
}

function canvasBodyText(event) {
  const raw = event.summary || event.content?.summary || "";
  const cleaned = raw
    .replace(/(?:…+|\.{3,})/g, "，")
    .replace(/[，；：、\s]+$/, "")
    .trim();
  return /[。！？!?]$/.test(cleaned) ? cleaned : `${cleaned}。`;
}

function drawCanvasTitle(ctx, text, x, y, maxWidth, maxLines, preferred, minimum, color) {
  const layout = fitCanvasText(ctx, text, maxWidth, maxLines, preferred, minimum, 700);
  ctx.font = `700 ${layout.size}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
  ctx.fillStyle = color;
  const lineHeight = Math.round(layout.size * 1.23);
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });
  return {
    lines: layout.lines,
    size: layout.size,
    lineHeight,
    bottom: y + layout.lines.length * lineHeight,
  };
}

function drawCanvasBody(ctx, text, x, y, maxWidth, maxLines, preferred, minimum, color) {
  const layout = fitCanvasText(ctx, text, maxWidth, maxLines, preferred, minimum, 400);
  ctx.font = `400 ${layout.size}px "Songti SC", STSong, "Noto Serif CJK SC", serif`;
  ctx.fillStyle = color;
  const lineHeight = Math.round(layout.size * 1.48);
  layout.lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });
  return y + layout.lines.length * lineHeight;
}

function createCanvasBase(style, event) {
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
  return { canvas, ctx, theme, width, height, margin, textWidth };
}

function renderPosterStyle(base, event) {
  const { ctx, theme, margin, textWidth } = base;
  const title = drawCanvasTitle(
    ctx,
    studioTitle(event, "poster"),
    margin,
    82,
    textWidth,
    1,
    152,
    76,
    theme.ink,
  );
  const accentHeight = Math.max(138, title.bottom - 64);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(44, 78, 7, accentHeight);
  const ruleY = title.bottom + 18;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, ruleY, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    ruleY + 42,
    textWidth,
    9,
    48,
    32,
    theme.muted,
  );
  return base.canvas;
}

function renderInkStyle(base, event) {
  const { ctx, theme, margin, textWidth } = base;
  const title = drawCanvasTitle(
    ctx,
    studioTitle(event, "ink"),
    margin + 26,
    108,
    textWidth - 26,
    1,
    132,
    72,
    theme.ink,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(56, 116, 6, title.bottom - 110);
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin + 26, title.bottom + 34, textWidth - 26, 1);
  ctx.fillRect(margin + 26, title.bottom + 42, textWidth - 180, 1);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin + 26,
    title.bottom + 82,
    textWidth - 80,
    9,
    46,
    32,
    theme.muted,
  );
  return base.canvas;
}

function renderBriefStyle(base, event) {
  const { ctx, theme, margin, textWidth } = base;
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, base.width, 292);
  drawCanvasTitle(
    ctx,
    studioTitle(event, "brief"),
    margin,
    62,
    textWidth,
    2,
    120,
    66,
    "#f8f5ec",
  );
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, 346, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    398,
    textWidth,
    10,
    48,
    32,
    theme.muted,
  );
  return base.canvas;
}

function renderExhibitionStyle(base, event) {
  const { ctx, theme, margin } = base;
  ctx.font = '400 30px "Songti SC", STSong, serif';
  ctx.fillStyle = theme.accent;
  ctx.fillText(cnDate(event.published), margin, 74);
  const title = drawCanvasTitle(
    ctx,
    studioTitle(event, "exhibition"),
    margin,
    154,
    410,
    2,
    96,
    64,
    theme.ink,
  );
  const ruleY = Math.max(title.bottom + 48, 380);
  ctx.fillStyle = theme.line;
  ctx.fillRect(536, 154, 2, 980);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    580,
    172,
    424,
    12,
    42,
    30,
    theme.muted,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(76, ruleY, 280, 8);
  return base.canvas;
}

function renderQuestionStyle(base, event) {
  const { ctx, theme, margin, textWidth } = base;
  const title = drawCanvasTitle(
    ctx,
    studioTitle(event, "question"),
    margin,
    90,
    textWidth,
    3,
    132,
    72,
    theme.ink,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(44, 92, 7, Math.max(148, title.bottom - 88));
  const ruleY = title.bottom + 34;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, ruleY, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    ruleY + 46,
    textWidth,
    9,
    46,
    31,
    theme.muted,
  );
  return base.canvas;
}

function renderGridStyle(base, event) {
  const { ctx, theme, margin, textWidth } = base;
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, base.width, 360);
  drawCanvasTitle(
    ctx,
    studioTitle(event, "grid"),
    margin,
    72,
    textWidth,
    2,
    112,
    64,
    "#f5f0e6",
  );
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(margin, 420, textWidth, 900);
  ctx.beginPath();
  ctx.moveTo(margin, 800);
  ctx.lineTo(base.width - margin, 800);
  ctx.stroke();
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin + 34,
    462,
    textWidth - 68,
    7,
    46,
    30,
    theme.muted,
  );
  return base.canvas;
}

function createPosterCanvas(event, style) {
  const base = createCanvasBase(style, event);
  const renderers = {
    poster: renderPosterStyle,
    ink: renderInkStyle,
    brief: renderBriefStyle,
    exhibition: renderExhibitionStyle,
    question: renderQuestionStyle,
    grid: renderGridStyle,
  };
  return (renderers[style] || renderPosterStyle)(base, event);
}

function studioCard(event, style) {
  const definition = STUDIO_STYLE_MAP[style];
  const caption = captionFor(event, definition.caption);
  const title = studioTitle(event, style);
  const preview = createPosterCanvas(event, style).toDataURL("image/png");
  return `
    <article class="poster-workbench">
      <header>
        <h2>${definition.label}</h2>
        <span>${definition.description}</span>
      </header>
      <img class="poster-image" src="${preview}" alt="${escapeHtml(title)}"
        title="右键或长按另存为图片">
      <div class="poster-copy">
        <label>发布文案</label>
        <textarea data-caption="${escapeHtml(event.id)}-${style}">${escapeHtml(caption)}</textarea>
      </div>
      <div class="poster-actions">
        <button type="button" class="primary" data-copy-studio="${escapeHtml(event.id)}-${style}">复制文案</button>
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
  $("#studioGrid").innerHTML = STUDIO_STYLES
    .map((style) => studioCard(event, style.id))
    .join("");
  $$("[data-copy-studio]", $("#studioGrid")).forEach((button) => {
    button.addEventListener("click", () => {
      const area = $(`textarea[data-caption="${CSS.escape(button.dataset.copyStudio)}"]`);
      copyText(area?.value || "");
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
    syncViewUrl();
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
  const initialParams = new URLSearchParams(window.location.search);
  const requestedView = initialParams.get("view");
  state.studioId = initialParams.get("event") || "";
  if (["radar", "studio"].includes(requestedView)) {
    switchView(requestedView);
  }
  const testImageStyle = initialParams.get("testImage");
  if (STUDIO_STYLES.some((style) => style.id === testImageStyle)) {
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
