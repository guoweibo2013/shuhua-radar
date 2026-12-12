const state = {
  data: null,
  events: [],
  filtered: [],
  category: "全部",
  hours: 24,
  query: "",
  view: "radar",
  studioId: "",
  studioRenderToken: 0,
  libraryAssets: [],
  libraryQuery: "",
  libraryLoading: false,
  eventAssetCache: {},
  eventAssetPromises: {},
  assetImageCache: {},
  selectedAssetByEvent: {},
  staticMode: false,
  refreshing: false,
};

const PUBLISH_RECORDS_KEY = "shuhua-publishing-records-v1";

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

function recentlyUsedEventIds(days = 30) {
  const cutoff = Date.now() - days * 86400000;
  return new Set(
    Object.entries(loadPublishingRecords())
      .filter(([, record]) => {
        const updated = Date.parse(record.updatedAt || record.date || "");
        return (
          Number.isFinite(updated)
          && updated >= cutoff
          && record.status
          && record.status !== "未处理"
        );
      })
      .map(([eventId]) => eventId),
  );
}

function recommendDaily(events) {
  const used = recentlyUsedEventIds();
  const nonVisual = /人才资助项目成果展示|党支部|主题党日|艺术团|音乐剧|舞剧|歌剧|声乐|蜡染|Skillcation/i;
  const eligible = events.filter(
    (event) => !used.has(event.id) && !nonVisual.test(event.title),
  );
  const groups = [
    ["展讯", "文博"],
    ["技法", "艺术家"],
    ["市场", "跨界", "行业", "观察"],
  ];
  const selected = [];
  for (const categories of groups) {
    const candidate = eligible.find(
      (event) =>
        categories.includes(event.category)
        && !selected.some((row) => row.id === event.id),
    );
    if (candidate) selected.push(candidate);
  }
  for (const event of eligible) {
    if (selected.some((row) => row.id === event.id)) continue;
    selected.push(event);
    if (selected.length === 3) break;
  }
  return selected.slice(0, 3);
}

function renderDailyPicks() {
  const root = $("#dailyPicks");
  if (!root) return;
  const picks = recommendDaily(state.events);
  if (!picks.length) {
    root.innerHTML = '<div class="empty-state">暂无新的推荐内容。</div>';
    return;
  }
  root.innerHTML = picks.map((event, index) => `
    <article class="daily-pick-card" tabindex="0"
      data-news-url="${escapeHtml(event.sources?.[0]?.url || "")}">
      <div class="daily-pick-top">
        <b>0${index + 1}</b>
        <span>${escapeHtml(event.category)}</span>
        <small>${scorePercent(event)} 分</small>
      </div>
      <h3>${escapeHtml(studioTitle(event, "poster"))}</h3>
      <p>${escapeHtml(event.summary)}</p>
      <button type="button" data-pick-poster="${escapeHtml(event.id)}">制作发布包 →</button>
    </article>`).join("");
  $$(".daily-pick-card", root).forEach((card) => {
    const openNews = () => {
      if (card.dataset.newsUrl) {
        window.open(card.dataset.newsUrl, "_blank", "noopener,noreferrer");
      }
    };
    card.addEventListener("click", (event) => {
      if (event.target.closest("[data-pick-poster]")) return;
      openNews();
    });
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openNews();
      }
    });
  });
  $$("[data-pick-poster]", root).forEach((button) => {
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      openStudioForEvent(button.dataset.pickPoster);
    });
  });
}

function eventCard(event, index) {
  const color = eventColor(event);
  const newsUrl = event.sources?.[0]?.url || "";
  const record = loadPublishingRecords()[event.id];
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
          ${record?.status && record.status !== "未处理"
            ? `<span class="event-label record-status">${escapeHtml(record.status)}</span>`
            : ""}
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
    url.searchParams.delete("q");
  } else if (state.view === "library") {
    url.searchParams.set("view", "library");
    if (state.libraryQuery) url.searchParams.set("q", state.libraryQuery);
    url.searchParams.delete("event");
  } else if (state.view === "calendar") {
    url.searchParams.set("view", "calendar");
    url.searchParams.delete("event");
    url.searchParams.delete("q");
  } else {
    url.searchParams.delete("view");
    url.searchParams.delete("event");
    url.searchParams.delete("q");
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
  if (view === "library") {
    renderLibrary();
    if (!state.libraryAssets.length && !state.libraryLoading && !state.libraryQuery) {
      const defaultQuery = "Chinese landscape painting";
      $("#librarySearchInput").value = defaultQuery;
      searchOpenAccess(defaultQuery);
    }
  }
  if (view === "calendar") {
    renderQueueAndReport();
    renderCalendar();
  }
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
    packOrder: 1,
  },
  {
    id: "ink",
    label: "文人纸墨",
    description: "传统留白，适合书画",
    caption: "knowledge",
    packOrder: 2,
  },
  {
    id: "brief",
    label: "新闻简讯",
    description: "重点清晰，适合资讯",
    caption: "hot",
    packOrder: 3,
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
    packOrder: 4,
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

function canvasTitleFamily(style) {
  if (style === "poster" || style === "grid") {
    return '"ZCOOL QingKe HuangYou", "Songti SC", STSong, serif';
  }
  if (style === "ink" || style === "exhibition") {
    return '"ZCOOL XiaoWei", "Songti SC", STSong, serif';
  }
  if (style === "question") {
    return '"Ma Shan Zheng", "Songti SC", STSong, serif';
  }
  return '"Songti SC", STSong, "Noto Serif CJK SC", serif';
}

async function ensureStudioFontsLoaded() {
  if (!document.fonts?.load) return;
  const timeout = new Promise((resolve) => setTimeout(resolve, 4500));
  const loading = Promise.allSettled([
    document.fonts.load('400 120px "Ma Shan Zheng"'),
    document.fonts.load('400 120px "ZCOOL XiaoWei"'),
    document.fonts.load('400 120px "ZCOOL QingKe HuangYou"'),
  ]);
  await Promise.race([loading, timeout]);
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

function compactPosterTitle(value) {
  let title = String(value || "")
    .replace(/^【[^】]+】/, "")
    .replace(/^(?:新馆|本馆|开幕|展讯|现场|艺术进万家)\s*[｜|:：]\s*/, "")
    .trim();
  const quoted = [...title.matchAll(/[“《]([^”》]{4,24})[”》]/g)]
    .map((match) => match[1]);
  const namedExhibition = quoted.find((phrase) =>
    /[展画书文物艺术]/.test(phrase)
  );
  if (namedExhibition) {
    return namedExhibition.split(/[—–]{1,2}/)[0].slice(0, 16).trim();
  }
  title = title.split(/(?:在|于).{0,24}(?:开幕|举办|开展|举行|亮相)/)[0];
  title = title.replace(
    /(?:正式)?(?:开幕|举办|开展|举行|亮相|启动|公布|发布|复评结果|初评结果)$/,
    "",
  );
  title = title.split(/[—–]{1,2}/)[0].trim();
  if (title.length > 24) {
    const clause = title.split(/[，,：:]/)[0];
    if (clause.length >= 6) title = clause;
  }
  return title || String(value || "");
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
    ["531处", "531处“国保”成册"],
    ["海上观潮", "海上观潮中国画展"],
    ["皮纳塔", "墨西哥皮纳塔作品展"],
    ["谭文选", "谭文选艺术成果展"],
    ["际遇艺桥", "川美赴俄交流展"],
    ["雨花满天", "青年写意画展"],
    ["青年策展人", "青年策展人项目"],
    ["艺术进万家", "路桥主题油画展"],
    ["国家艺术基金美术展", "国家艺术基金美术展"],
    ["山路松风", "马锋辉中国画展"],
    ["黄佐临", "黄佐临纪念展"],
    ["陈泰铭", "陈泰铭收藏故事"],
    ["书道薪火", "书道薪火师生展"],
    ["范曾", "范曾中国画讲座"],
    ["珠宝珍藏展", "大都会珠宝珍藏展"],
    ["万马奔腾", "荣宝斋万马奔腾展"],
    ["安徽青年优秀书法", "安徽青年书法展"],
    ["中国书画从艺术交流", "中国书画海外教育"],
    ["科技考古", "两汉食谱考古"],
    ["博博会", "博物馆科技创新"],
    ["新文艺群体陶瓷绘画", "陶瓷绘画作品展"],
    ["海南锦绣世界", "海南锦绣文化周"],
    ["沈尧伊长征", "沈尧伊长征美术展"],
    ["西藏可移动文物", "西藏可移动文物普查"],
  ];
  const matched = mappings.find(([keyword]) => title.includes(keyword));
  return matched?.[1] || compactPosterTitle(event.content?.short_title || title);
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

function fitCanvasText(
  ctx,
  text,
  maxWidth,
  maxLines,
  preferredSize,
  minimumSize,
  weight = 600,
  fontFamily = '"Songti SC", STSong, "Noto Serif CJK SC", serif',
) {
  let size = preferredSize;
  let lines = [];
  while (size >= minimumSize) {
    ctx.font = `${weight} ${size}px ${fontFamily}`;
    lines = wrapCanvasText(ctx, text, maxWidth);
    if (lines.length <= maxLines) break;
    size -= 2;
  }
  if (lines.length > maxLines) {
    for (let smaller = minimumSize - 2; smaller >= 18; smaller -= 2) {
      ctx.font = `${weight} ${smaller}px ${fontFamily}`;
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
    .replace(/(?:…+|\.{3,})/g, "")
    .replace(/[，；：、\s]+$/, "")
    .trim();
  const sentences = cleaned.match(/[^。！？!?]+[。！？!?]/g) || [];
  if (sentences.length) {
    let output = "";
    for (const sentence of sentences) {
      if (output && output.length + sentence.length > 280) break;
      output += sentence;
    }
    return output;
  }
  return /[。！？!?]$/.test(cleaned) ? cleaned : `${cleaned}。`;
}

function drawCanvasTitle(
  ctx,
  text,
  x,
  y,
  maxWidth,
  maxLines,
  preferred,
  minimum,
  color,
  fontFamily = '"Songti SC", STSong, "Noto Serif CJK SC", serif',
) {
  const layout = fitCanvasText(
    ctx,
    text,
    maxWidth,
    maxLines,
    preferred,
    minimum,
    700,
    fontFamily,
  );
  ctx.font = `700 ${layout.size}px ${fontFamily}`;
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

function loadCanvasImage(url) {
  if (state.assetImageCache[url]) return state.assetImageCache[url];
  state.assetImageCache[url] = new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`素材 ${response.status}`);
        return response.blob();
      })
      .then((blob) => {
        const objectUrl = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
          clearTimeout(timer);
          URL.revokeObjectURL(objectUrl);
          resolve(image);
        };
        image.onerror = () => {
          clearTimeout(timer);
          URL.revokeObjectURL(objectUrl);
          reject(new Error("素材图片解码失败"));
        };
        image.src = objectUrl;
      })
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
  return state.assetImageCache[url];
}

async function resolvePosterArtwork(event, assets) {
  if (!assets.length) return { image: null, asset: null };
  const selected = state.selectedAssetByEvent[event.id];
  const ordered = [
    ...assets.filter((asset) => asset.image === selected),
    ...assets.filter((asset) => asset.source === "大都会艺术博物馆"),
    ...assets,
  ];
  const seen = new Set();
  const candidates = [];
  for (const asset of ordered) {
    if (!asset.image || seen.has(asset.image)) continue;
    seen.add(asset.image);
    candidates.push(asset);
    if (candidates.length >= 6) break;
  }
  const results = await Promise.allSettled(
    candidates.map((asset) => loadCanvasImage(asset.image)),
  );
  const selectedIndex = candidates.findIndex(
    (asset) => asset.image === selected,
  );
  if (selectedIndex >= 0 && results[selectedIndex]?.status === "fulfilled") {
    return {
      image: results[selectedIndex].value,
      asset: candidates[selectedIndex],
    };
  }
  const fallbackIndex = results.findIndex((result) => result.status === "fulfilled");
  if (fallbackIndex >= 0) {
    const asset = candidates[fallbackIndex];
    state.selectedAssetByEvent[event.id] = asset.image;
    return { image: results[fallbackIndex].value, asset };
  }
  return { image: null, asset: null };
}

function drawImageCover(ctx, image, width, height) {
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  ctx.drawImage(
    image,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

function createCanvasBase(style, event, artworkImage = null) {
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
  if (artworkImage) {
    ctx.save();
    ctx.globalAlpha = 0.34;
    drawImageCover(ctx, artworkImage, width, height);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.63;
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
  ctx.textBaseline = "top";
  return {
    canvas,
    ctx,
    theme,
    width,
    height,
    margin,
    textWidth,
    titleFamily: canvasTitleFamily(style),
  };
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
    base.titleFamily,
  );
  const accentHeight = Math.max(138, title.bottom - 64);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(44, 78, 7, accentHeight);
  const ruleY = title.bottom + 40;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, ruleY, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    ruleY + 62,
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
    base.titleFamily,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(56, 116, 6, title.bottom - 110);
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin + 26, title.bottom + 48, textWidth - 26, 1);
  ctx.fillRect(margin + 26, title.bottom + 56, textWidth - 180, 1);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin + 26,
    title.bottom + 112,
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
  const titleText = studioTitle(event, "brief");
  const titleLayout = fitCanvasText(
    ctx,
    titleText,
    textWidth,
    2,
    120,
    66,
    700,
    base.titleFamily,
  );
  const titleLineHeight = Math.round(titleLayout.size * 1.23);
  const bandHeight = Math.max(
    320,
    62 + titleLayout.lines.length * titleLineHeight + 72,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, base.width, bandHeight);
  ctx.font = `700 ${titleLayout.size}px ${base.titleFamily}`;
  ctx.fillStyle = "#f8f5ec";
  titleLayout.lines.forEach((line, index) => {
    ctx.fillText(line, margin, 62 + index * titleLineHeight);
  });
  const ruleY = bandHeight + 52;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, ruleY, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    ruleY + 58,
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
    base.titleFamily,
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
    base.titleFamily,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(44, 92, 7, Math.max(148, title.bottom - 88));
  const ruleY = title.bottom + 52;
  ctx.fillStyle = theme.line;
  ctx.fillRect(margin, ruleY, textWidth, 2);
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin,
    ruleY + 64,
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
  const titleText = studioTitle(event, "grid");
  const titleLayout = fitCanvasText(
    ctx,
    titleText,
    textWidth,
    2,
    112,
    64,
    700,
    base.titleFamily,
  );
  const titleLineHeight = Math.round(titleLayout.size * 1.23);
  const blockHeight = Math.max(
    380,
    72 + titleLayout.lines.length * titleLineHeight + 86,
  );
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, base.width, blockHeight);
  ctx.font = `700 ${titleLayout.size}px ${base.titleFamily}`;
  ctx.fillStyle = "#f5f0e6";
  titleLayout.lines.forEach((line, index) => {
    ctx.fillText(line, margin, 72 + index * titleLineHeight);
  });
  const frameTop = blockHeight + 62;
  const frameBottom = base.height - 120;
  ctx.strokeStyle = theme.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(margin, frameTop, textWidth, frameBottom - frameTop);
  ctx.beginPath();
  ctx.moveTo(margin, frameTop + 380);
  ctx.lineTo(base.width - margin, frameTop + 380);
  ctx.stroke();
  drawCanvasBody(
    ctx,
    canvasBodyText(event),
    margin + 34,
    frameTop + 42,
    textWidth - 68,
    7,
    46,
    30,
    theme.muted,
  );
  return base.canvas;
}

function createPosterCanvas(event, style, artworkImage = null) {
  const base = createCanvasBase(style, event, artworkImage);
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

function loadPublishingRecords() {
  try {
    return JSON.parse(localStorage.getItem(PUBLISH_RECORDS_KEY) || "{}");
  } catch {
    return {};
  }
}

function savePublishingRecords(records) {
  localStorage.setItem(PUBLISH_RECORDS_KEY, JSON.stringify(records));
}

function statusLabel(status) {
  return status || "未处理";
}

function renderStudioAssistant(event) {
  const root = $("#studioAssistant");
  if (!root || !event) return;
  const records = loadPublishingRecords();
  const record = records[event.id] || {};
  const todayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const titleOptions = [
    ["快讯标题", studioTitle(event, "poster")],
    ["知识标题", `看懂${event.content?.short_title || event.title}`],
    ["互动标题", event.content?.question || "你怎么看这条书画新闻？"],
  ];
  root.innerHTML = `
    <section class="assistant-panel">
      <div class="assistant-heading">
        <span>编辑助手</span>
        <small>标题备选，点击即可复制</small>
      </div>
      <div class="assistant-titles">
        ${titleOptions.map(([label, text]) => `
          <button type="button" data-copy-text="${escapeHtml(text)}">
            <small>${escapeHtml(label)}</small>
            <span>${escapeHtml(text)}</span>
          </button>`).join("")}
      </div>
    </section>
    <section class="assistant-panel record-panel">
      <div class="assistant-heading">
        <span>发布记录</span>
        <small>仅保存在当前浏览器</small>
      </div>
      <div class="record-fields">
        <label>状态
          <select id="recordStatus">
            ${["未处理", "已收藏", "制作中", "待发布", "已发布"].map((status) =>
              `<option value="${status}" ${statusLabel(record.status) === status ? "selected" : ""}>${status}</option>`
            ).join("")}
          </select>
        </label>
        <label>发布日期
          <input id="recordDate" type="date" value="${escapeHtml(record.date || todayKey)}">
        </label>
        <label>点赞
          <input id="metricLikes" type="number" min="0" value="${Number(record.likes || 0)}">
        </label>
        <label>收藏
          <input id="metricSaves" type="number" min="0" value="${Number(record.saves || 0)}">
        </label>
        <label>评论
          <input id="metricComments" type="number" min="0" value="${Number(record.comments || 0)}">
        </label>
        <button class="primary-button" id="savePublishRecord" type="button">保存记录</button>
      </div>
    </section>
    <section class="assistant-panel event-assets-panel">
      <div class="assistant-heading">
        <span>相关公版素材</span>
        <small>大都会博物馆与克利夫兰开放馆藏</small>
      </div>
      <div id="eventAssets" class="event-assets"></div>
    </section>`;
  $$("[data-copy-text]", root).forEach((button) => {
    button.addEventListener("click", () => copyText(button.dataset.copyText));
  });
  $("#savePublishRecord")?.addEventListener("click", () => {
    const current = loadPublishingRecords();
    current[event.id] = {
      status: $("#recordStatus").value,
      date: $("#recordDate").value,
      likes: Number($("#metricLikes").value || 0),
      saves: Number($("#metricSaves").value || 0),
      comments: Number($("#metricComments").value || 0),
      updatedAt: new Date().toISOString(),
    };
    savePublishingRecords(current);
    toast("发布记录已保存");
    renderEvents();
    renderDailyPicks();
    renderQueueAndReport();
  });
  loadEventAssets(event);
}

function studioCard(event, style, preview) {
  const definition = STUDIO_STYLE_MAP[style];
  const caption = captionFor(event, definition.caption);
  const title = studioTitle(event, style);
  return `
    <article class="poster-workbench">
      <header>
        <h2>${definition.label}${definition.packOrder ? `<em>发布包 ${definition.packOrder}</em>` : ""}</h2>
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

function renderPackPreview(previews) {
  const root = $("#packPreview");
  if (!root) return;
  root.innerHTML = previews
    .filter(({ definition }) => definition.packOrder)
    .sort((a, b) => a.definition.packOrder - b.definition.packOrder)
    .map(({ definition, dataUrl }) => `
      <article class="pack-item">
        <img src="${dataUrl}" alt="${escapeHtml(definition.label)}" title="右键或长按另存">
        <span>发布包 ${definition.packOrder} · ${escapeHtml(definition.label)}</span>
      </article>`).join("");
}

function renderQualityGate(event, asset = null) {
  const root = $("#qualityGate");
  if (!root) return;
  const records = loadPublishingRecords();
  const record = records[event.id] || {};
  const body = canvasBodyText(event);
  const title = studioTitle(event, "poster");
  const recordTime = Date.parse(record.updatedAt || record.date || "");
  const repeatedWithin30Days = (
    record.status === "已发布"
    && Number.isFinite(recordTime)
    && recordTime >= Date.now() - 30 * 86400000
  );
  const checks = [
    [title.length <= 15, "标题已简化"],
    [!/(?:…+|\.{3,})/.test(body) && /[。！？!?]$/.test(body), "正文完整"],
    [(event.sources || []).some((source) => source.url), "来源链接"],
    [true, "四图发布包"],
    [Boolean(asset), asset ? `素材：${asset.title.slice(0, 12)}` : "未嵌入素材"],
    [!repeatedWithin30Days, "30天未发布"],
  ];
  root.innerHTML = checks.map(([passed, label]) =>
    `<span class="quality-check ${passed ? "" : "warn"}">${passed ? "✓" : "!"} ${label}</span>`
  ).join("");
}

async function renderStudio() {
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
  renderStudioAssistant(event);
  const renderToken = ++state.studioRenderToken;
  $("#studioGrid").innerHTML = '<div class="studio-loading">正在生成真实图片…</div>';
  await ensureStudioFontsLoaded();
  if (renderToken !== state.studioRenderToken) return;
  const assets = await loadEventAssets(event);
  const artwork = await resolvePosterArtwork(event, assets);
  if (renderToken !== state.studioRenderToken) return;
  const previews = STUDIO_STYLES.map((style) => ({
    definition: style,
    dataUrl: createPosterCanvas(event, style.id, artwork.image).toDataURL("image/png"),
  }));
  $("#studioGrid").innerHTML = previews
    .map(({ definition, dataUrl }) => studioCard(event, definition.id, dataUrl))
    .join("");
  renderPackPreview(previews);
  renderQualityGate(event, artwork.asset);
  $$("[data-copy-studio]", $("#studioGrid")).forEach((button) => {
    button.addEventListener("click", () => {
      const area = $(`textarea[data-caption="${CSS.escape(button.dataset.copyStudio)}"]`);
      copyText(area?.value || "");
    });
  });
}

function libraryQueryForEvent(event) {
  const text = `${event.title} ${event.summary}`;
  const mappings = [
    ["莫奈", "Claude Monet"],
    ["齐白石", "Qi Baishi"],
    ["张大千", "Zhang Daqian"],
    ["书法", "Chinese calligraphy"],
    ["花鸟", "Chinese bird and flower painting"],
    ["山水", "Chinese landscape painting"],
    ["玉", "Chinese jade"],
    ["兵马俑", "Chinese tomb figure"],
    ["瓷器", "Chinese ceramics"],
    ["人物画", "Chinese figure painting"],
  ];
  return mappings.find(([keyword]) => text.includes(keyword))?.[1] || "Chinese painting";
}

async function fetchOpenAccessAssets(query, metLimit = 5, clevelandLimit = 8) {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const metPromise = (async () => {
    const searchUrl = `https://collectionapi.metmuseum.org/public/collection/v1.1/search?hasImages=true&isPublicDomain=true&q=${encodeURIComponent(cleaned)}&offset=0&limit=${metLimit}`;
    const search = await fetch(searchUrl).then((response) => {
      if (!response.ok) throw new Error(`Met ${response.status}`);
      return response.json();
    });
    const ids = (search.objectIDs || []).slice(0, metLimit);
    const objects = await Promise.allSettled(
      ids.map((id) => fetch(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`)
        .then((response) => response.ok ? response.json() : null)),
    );
    return objects
      .filter((result) => result.status === "fulfilled" && result.value?.isPublicDomain)
      .map((result) => result.value)
      .filter((item) => item.primaryImageSmall)
      .map((item) => ({
        source: "大都会艺术博物馆",
        license: "Public Domain",
        title: item.title || "无题",
        creator: item.artistDisplayName || item.culture || item.department || "",
        date: item.objectDate || "",
        image: item.primaryImageSmall,
        page: item.objectURL,
      }));
  })().catch(() => []);

  const clevelandPromise = (async () => {
    const url = `https://openaccess-api.clevelandart.org/api/artworks/?q=${encodeURIComponent(cleaned)}&cc0=1&limit=${clevelandLimit}`;
    const payload = await fetch(url).then((response) => {
      if (!response.ok) throw new Error(`Cleveland ${response.status}`);
      return response.json();
    });
    return (payload.data || [])
      .filter((item) => item.images?.web?.url)
      .map((item) => ({
        source: "克利夫兰艺术博物馆",
        license: "CC0",
        title: item.title || "无题",
        creator: item.creators?.[0]?.description || item.culture?.[0] || "",
        date: item.creation_date || "",
        image: item.images.web.url,
        page: item.url,
      }));
  })().catch(() => []);

  const [met, cleveland] = await Promise.all([metPromise, clevelandPromise]);
  return [...met, ...cleveland];
}

async function searchOpenAccess(query) {
  const cleaned = query.trim();
  if (!cleaned) return;
  state.libraryQuery = cleaned;
  state.libraryLoading = true;
  renderLibrary();
  state.libraryAssets = await fetchOpenAccessAssets(cleaned);
  state.libraryLoading = false;
  renderLibrary();
}

async function loadEventAssets(event) {
  const root = $("#eventAssets");
  if (!root || !event) return [];
  const localAsset = event.artwork?.local_image
    ? {
        source: event.artwork.source || "开放馆藏",
        license: event.artwork.license || "Public Domain",
        title: event.artwork.title || "开放馆藏作品",
        creator: event.artwork.creator || "",
        date: event.artwork.date || "",
        image: event.artwork.local_image,
        page: event.artwork.page || "",
      }
    : null;
  const query = libraryQueryForEvent(event);
  if (state.eventAssetCache[event.id]) {
    renderEventAssets(state.eventAssetCache[event.id]);
    return state.eventAssetCache[event.id];
  }
  if (localAsset) {
    state.eventAssetCache[event.id] = [localAsset];
    if (!state.selectedAssetByEvent[event.id]) {
      state.selectedAssetByEvent[event.id] = localAsset.image;
    }
    renderEventAssets([localAsset]);
    state.eventAssetPromises[event.id] = fetchOpenAccessAssets(query, 3, 4)
      .then((remoteAssets) => {
        const merged = [
          localAsset,
          ...remoteAssets.filter((asset) => asset.image !== localAsset.image),
        ].slice(0, 7);
        state.eventAssetCache[event.id] = merged;
        if (state.studioId === event.id) renderEventAssets(merged);
        return merged;
      })
      .catch(() => [localAsset])
      .finally(() => delete state.eventAssetPromises[event.id]);
    return [localAsset];
  }
  if (state.eventAssetPromises[event.id]) {
    return state.eventAssetPromises[event.id];
  }
  root.innerHTML = '<div class="event-assets-loading">正在匹配公版素材…</div>';
  state.eventAssetPromises[event.id] = (async () => {
    try {
      const assets = (await fetchOpenAccessAssets(query, 3, 4)).slice(0, 6);
      state.eventAssetCache[event.id] = assets;
      if (!state.selectedAssetByEvent[event.id] && assets[0]) {
        state.selectedAssetByEvent[event.id] = assets[0].image;
      }
      if (state.studioId === event.id) renderEventAssets(assets);
      return assets;
    } catch {
      if (state.studioId === event.id) {
        root.innerHTML = '<div class="event-assets-loading">暂时没有匹配到可用素材。</div>';
      }
      return [];
    } finally {
      delete state.eventAssetPromises[event.id];
    }
  })();
  return state.eventAssetPromises[event.id];
}

function renderEventAssets(assets) {
  const root = $("#eventAssets");
  if (!root) return;
  if (!assets.length) {
    root.innerHTML = '<div class="event-assets-loading">暂时没有匹配到可用素材。</div>';
    return;
  }
  const selectedUrl = state.selectedAssetByEvent[state.studioId];
  root.innerHTML = assets.map((asset, index) => `
    <div class="event-asset ${asset.image === selectedUrl ? "selected" : ""}">
      <button type="button" data-select-asset="${index}">
        <img src="${escapeHtml(asset.image)}" alt="${escapeHtml(asset.title)}"
          loading="lazy" referrerpolicy="no-referrer"
          onerror="this.closest('.event-asset').style.display='none'">
      </button>
      <span>${escapeHtml(asset.source)}<br><b>${escapeHtml(asset.title)}</b>
        ${asset.page ? `<a href="${escapeHtml(asset.page)}" target="_blank" rel="noopener">馆藏页 ↗</a>` : ""}
      </span>
    </div>`).join("");
  $$("[data-select-asset]", root).forEach((button) => {
    button.addEventListener("click", () => {
      const asset = assets[Number(button.dataset.selectAsset)];
      if (!asset) return;
      state.selectedAssetByEvent[state.studioId] = asset.image;
      renderEventAssets(assets);
      renderStudio();
    });
  });
}

function renderLibrary() {
  const status = $("#libraryStatus");
  const grid = $("#libraryGrid");
  if (!status || !grid) return;
  if (state.libraryLoading) {
    status.textContent = `正在搜索“${state.libraryQuery}”的公版馆藏…`;
    grid.innerHTML = '<div class="studio-loading">正在连接开放馆藏接口…</div>';
    return;
  }
  if (!state.libraryAssets.length) {
    status.textContent = state.libraryQuery
      ? `没有找到“${state.libraryQuery}”的可用馆藏，试试更宽泛的关键词。`
      : "输入关键词开始搜索。";
    grid.innerHTML = "";
    return;
  }
  status.textContent = `“${state.libraryQuery}”找到 ${state.libraryAssets.length} 件开放馆藏。图片可右键或长按另存。`;
  grid.innerHTML = state.libraryAssets.map((asset) => `
    <article class="library-card">
      <img src="${escapeHtml(asset.image)}" alt="${escapeHtml(asset.title)}"
        loading="lazy" referrerpolicy="no-referrer"
        onerror="this.closest('.library-card').style.display='none'">
      <div class="library-copy">
        <span>${escapeHtml(asset.source)} · ${escapeHtml(asset.license)}</span>
        <h3>${escapeHtml(asset.title)}</h3>
        <p>${escapeHtml([asset.creator, asset.date].filter(Boolean).join(" · "))}</p>
        ${asset.page ? `<a href="${escapeHtml(asset.page)}" target="_blank" rel="noopener">查看馆藏页 ↗</a>` : ""}
      </div>
    </article>`).join("");
}

function calendarNodeForDate(date) {
  const key = `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const fixed = {
    "12-21": ["冬至", "古画里的冬日、围炉与雪景", "节气"],
    "01-01": ["元旦", "新岁第一幅书画与年度一字", "节日"],
    "01-05": ["小寒", "寒梅、岁寒三友与冬日壁纸", "节气"],
    "01-20": ["大寒", "一年最后的留白与岁末总结", "节气"],
    "02-04": ["立春", "春山、春水与新年题画诗", "节气"],
    "03-08": ["女性艺术家", "被艺术史忽略的女性创作者", "人物"],
    "05-18": ["国际博物馆日", "博物馆里的书画细节", "行业"],
    "06-13": ["文化和自然遗产日", "书画、非遗与活态传承", "行业"],
    "09-28": ["孔子诞辰", "经典、书法与文人传统", "人物"],
  };
  if (fixed[key]) {
    const [title, description, tag] = fixed[key];
    return { title, description, tag, query: title };
  }
  const weekday = date.getDay();
  const weekly = {
    1: ["周一看技法", "临帖、用笔、构图与鉴赏", "技法", "书法 临帖"],
    3: ["周三看看展", "本周展览与博物馆动态", "展讯", "展览 美术馆"],
    5: ["周五看名作", "名作局部、题跋与艺术史", "名作", "书画 名作"],
    0: ["周末互动", "壁纸、投票与评论区问题", "互动", "书画 壁纸"],
  };
  if (!weekly[weekday]) return null;
  const [title, description, tag, query] = weekly[weekday];
  return { title, description, tag, query };
}

function renderCalendar() {
  const root = $("#calendarTimeline");
  if (!root) return;
  const today = new Date();
  const items = [];
  for (let offset = 0; offset < 45 && items.length < 12; offset += 1) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset);
    const node = calendarNodeForDate(date);
    if (!node) continue;
    items.push({ ...node, date });
  }
  root.innerHTML = items.map((item, index) => `
    <article class="calendar-item">
      <div class="calendar-date">
        <b>${String(item.date.getDate()).padStart(2, "0")}</b>
        <span>${item.date.getMonth() + 1}月</span>
      </div>
      <div class="calendar-content">
        <span class="calendar-tag">${escapeHtml(item.tag)}</span>
        <h3>${escapeHtml(item.title)}</h3>
        <p>${escapeHtml(item.description)}</p>
      </div>
      <button type="button" data-calendar-query="${escapeHtml(item.query)}">找相关新闻 →</button>
    </article>`).join("");
  $$("[data-calendar-query]", root).forEach((button) => {
    button.addEventListener("click", () => {
      $("#searchInput").value = button.dataset.calendarQuery;
      state.query = button.dataset.calendarQuery;
      state.category = "全部";
      state.hours = 168;
      $$(".range-button").forEach((item) => item.classList.toggle("active", item.dataset.hours === "168"));
      switchView("radar");
      renderCategories();
      applyFilters();
    });
  });
}

function renderQueueAndReport() {
  const queueRoot = $("#publishQueue");
  const reportRoot = $("#weeklyReport");
  if (!queueRoot || !reportRoot) return;
  const records = loadPublishingRecords();
  const statuses = ["已收藏", "制作中", "待发布", "已发布"];
  queueRoot.innerHTML = statuses.map((status) => {
    const rows = Object.entries(records)
      .filter(([, record]) => (record.status || "未处理") === status)
      .slice(0, 4)
      .map(([eventId, record]) => {
        const event = state.events.find((row) => row.id === eventId);
        return `
          <p><b>${escapeHtml(event ? studioTitle(event, "poster") : "未知事件")}</b><br>
          ${escapeHtml(record.date || "未填日期")} · 收藏 ${Number(record.saves || 0)}</p>`;
      }).join("");
    const count = Object.values(records).filter(
      (record) => (record.status || "未处理") === status,
    ).length;
    return `
      <section class="queue-card">
        <h3>${status} · ${count}</h3>
        ${rows || "<p>暂无内容</p>"}
      </section>`;
  }).join("");

  const cutoff = Date.now() - 7 * 86400000;
  const recent = Object.values(records).filter((record) => {
    const stamp = Date.parse(record.date || record.updatedAt || "");
    return Number.isFinite(stamp) && stamp >= cutoff;
  });
  const published = recent.filter((record) => record.status === "已发布");
  const totalLikes = published.reduce((sum, record) => sum + Number(record.likes || 0), 0);
  const totalSaves = published.reduce((sum, record) => sum + Number(record.saves || 0), 0);
  const totalComments = published.reduce((sum, record) => sum + Number(record.comments || 0), 0);
  reportRoot.innerHTML = `
    <div><b>${published.length}</b><span>近7天已发布</span></div>
    <div><b>${totalLikes}</b><span>点赞</span></div>
    <div><b>${totalSaves}</b><span>收藏</span></div>
    <div><b>${totalComments}</b><span>评论</span></div>
    <div><b>${totalSaves + totalLikes + totalComments}</b><span>总互动</span></div>`;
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
      renderDailyPicks();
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
  $("#findStudioAssets")?.addEventListener("click", () => {
    const event = state.events.find((row) => row.id === state.studioId);
    if (!event) return;
    const query = libraryQueryForEvent(event);
    state.libraryQuery = query;
    $("#librarySearchInput").value = query;
    switchView("library");
    searchOpenAccess(query);
  });
  $("#librarySearchForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    searchOpenAccess($("#librarySearchInput").value);
    syncViewUrl();
  });
  $("#libraryChips")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-library-query]");
    if (!button) return;
    $("#librarySearchInput").value = button.dataset.libraryQuery;
    searchOpenAccess(button.dataset.libraryQuery);
    syncViewUrl();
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
  state.libraryQuery = initialParams.get("q") || "";
  if (state.libraryQuery) $("#librarySearchInput").value = state.libraryQuery;
  if (["radar", "studio", "library", "calendar"].includes(requestedView)) {
    switchView(requestedView);
  }
  if (requestedView === "library" && state.libraryQuery && !state.libraryAssets.length) {
    searchOpenAccess(state.libraryQuery);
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
