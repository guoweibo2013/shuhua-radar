#!/usr/bin/env python3
"""Collect public calligraphy and painting news into an event feed.

The collector intentionally uses public list pages and RSS feeds only. It keeps
source links and timestamps, clusters duplicated coverage, and prepares neutral
image-text content drafts without inventing facts.
"""

from __future__ import annotations

import concurrent.futures
import difflib
import email.utils
import hashlib
import html
import io
import json
import math
import os
import random
import re
import shutil
import subprocess
import textwrap
import threading
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path
from typing import Iterable, Optional

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

try:
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
except ImportError:  # pragma: no cover
    Image = None


ROOT = Path(__file__).resolve().parent
CACHE_FILE = ROOT / ".article-cache.json"
SNAPSHOT_FILE = ROOT / ".radar-snapshot.json"
DATA_FILE = ROOT / "data.json"
CARD_DIR = ROOT / "cards"
REFRESH_SECONDS = 15 * 60
SNAPSHOT_TTL_SECONDS = 4 * 60
MAX_FETCH_BYTES = 3_500_000
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 "
    "ShuhuaRadar/1.0"
)

CN_TZ = ZoneInfo("Asia/Shanghai") if ZoneInfo else timezone(timedelta(hours=8))


@dataclass(frozen=True)
class SourceConfig:
    key: str
    name: str
    url: str
    kind: str
    authority: int
    include: tuple[str, ...] = ()
    exclude: tuple[str, ...] = ()
    max_items: int = 30
    relevant_only: bool = True
    color: str = "#8d2e24"


SOURCES = (
    SourceConfig(
        "xinhua-shuhua",
        "新华网·书画",
        "https://www.news.cn/shuhua/",
        "html",
        20,
        include=("/shuhua/20",),
        max_items=28,
        color="#a42d24",
    ),
    SourceConfig(
        "xinhua-exhibitions",
        "新华网·展讯",
        "https://www.news.cn/shuhua/zxcz/index.html",
        "html",
        20,
        include=("/shuhua/20",),
        max_items=20,
        color="#a42d24",
    ),
    SourceConfig(
        "xinhua-market",
        "新华网·艺术市场",
        "https://www.news.cn/shuhua/yssc/index.html",
        "html",
        19,
        include=("/shuhua/20",),
        max_items=18,
        color="#9a5b20",
    ),
    SourceConfig(
        "xinhua-appreciation",
        "新华网·书画鉴赏",
        "https://www.news.cn/shuhua/shjs/index.html",
        "html",
        19,
        include=("/shuhua/20",),
        max_items=18,
        color="#6b4b35",
    ),
    SourceConfig(
        "chinanews-culture",
        "中国新闻网·文化",
        "https://www.chinanews.com.cn/rss/culture.xml",
        "rss",
        17,
        max_items=80,
        color="#b24930",
    ),
    SourceConfig(
        "caa",
        "中国美术家协会",
        "https://www.caanet.org.cn/",
        "html",
        20,
        include=("/articles/", "/ac/news/"),
        max_items=42,
        color="#315c50",
    ),
    SourceConfig(
        "palace-museum",
        "故宫博物院",
        "https://www.dpm.org.cn/Home.html",
        "html",
        20,
        include=("/classify_detail/",),
        max_items=22,
        color="#7d2522",
    ),
    SourceConfig(
        "national-museum",
        "中国国家博物馆",
        "https://www.chnmuseum.cn/",
        "html",
        20,
        include=("/zx/gbxw/", "/sp/gbzl/"),
        max_items=22,
        color="#59311f",
    ),
    SourceConfig(
        "mct",
        "文化和旅游部",
        "https://www.mct.gov.cn/whzx/whyw/",
        "html",
        21,
        include=("/whzx/whyw/",),
        max_items=24,
        color="#8f2c26",
    ),
    SourceConfig(
        "ncha",
        "国家文物局",
        "http://www.ncha.gov.cn/",
        "html",
        21,
        include=("/art/20",),
        max_items=28,
        color="#7d2d24",
    ),
    SourceConfig(
        "cflac",
        "中国文联",
        "https://www.cflac.org.cn/",
        "html",
        20,
        include=("/new_zixun/", "/hd/"),
        max_items=20,
        color="#91382c",
    ),
    SourceConfig(
        "cnaf",
        "国家艺术基金",
        "https://www.cnaf.cn/",
        "html",
        20,
        include=(
            "/fund_project_detail/",
            "/fund_work_detail/",
            "/news_detail/",
            "/exhibitions_detail/",
        ),
        max_items=24,
        color="#8b4c2d",
    ),
    SourceConfig(
        "zgysyjy",
        "中国艺术研究院",
        "https://www.zgysyjy.org.cn/",
        "html",
        20,
        include=("/new_detail/",),
        max_items=18,
        color="#52634d",
    ),
    SourceConfig(
        "cnap",
        "中国国家画院",
        "http://www.cnap.org.cn/cnap/dmsxw/dmsxw.shtml",
        "html",
        20,
        include=("/cnap/yaow/",),
        max_items=24,
        color="#7b3027",
    ),
    SourceConfig(
        "thu-art-museum",
        "清华大学艺术博物馆",
        "https://www.artmuseum.tsinghua.edu.cn/",
        "html",
        19,
        include=("/news/dtxw/", "/cpsj/zlxx/"),
        max_items=20,
        color="#465d70",
    ),
    SourceConfig(
        "shanghai-museum",
        "上海博物馆",
        "https://www.shanghaimuseum.cn/mu/frontend/pg/m/index",
        "shm_html",
        20,
        max_items=10,
        color="#76583e",
    ),
    SourceConfig(
        "cafa-museum",
        "中央美术学院美术馆",
        "https://cafamuseum.org/",
        "html",
        19,
        include=("/exhibit/",),
        max_items=22,
        color="#4e566a",
    ),
    SourceConfig(
        "zjam",
        "浙江美术馆",
        "https://www.zjam.org.cn/",
        "html",
        18,
        include=("/Site/news/",),
        max_items=16,
        color="#456b63",
    ),
    SourceConfig(
        "gdmoa",
        "广东美术馆",
        "https://www.gdmoa.org/",
        "html",
        18,
        include=("/Media_Center/News/", "/Exhibition/Exhibitions/"),
        max_items=22,
        color="#5c6752",
    ),
    SourceConfig(
        "rongbaozhai",
        "荣宝斋",
        "http://www.rongbaozhai.cn/",
        "html",
        18,
        include=("catid=13", "catid=147"),
        max_items=18,
        color="#73513d",
    ),
    SourceConfig(
        "poly-news",
        "保利拍卖·资讯",
        "https://www.polypm.com.cn/article/list?"
        "pageSize=24&pageNum=1&articleType=zx&articleReleaseStatus=T",
        "poly_json",
        18,
        max_items=24,
        relevant_only=False,
        color="#8b5e31",
    ),
    SourceConfig(
        "poly-catalog",
        "保利拍卖·拍品",
        "https://www.polypm.com.cn/article/QL300001?"
        "articleType=zl&pageNum=1&pageSize=24&articleReleaseStatus=T",
        "poly_json",
        18,
        max_items=24,
        relevant_only=False,
        color="#8b5e31",
    ),
    SourceConfig(
        "christies",
        "佳士得中文",
        "https://www.christies.com.cn/zh-cn/",
        "html",
        16,
        include=("/zh-cn/stories/",),
        max_items=16,
        color="#914c36",
    ),
)


STRONG_TERMS = (
    "书画",
    "书法",
    "国画",
    "中国画",
    "水墨",
    "山水画",
    "人物画",
    "花鸟画",
    "工笔",
    "写意",
    "篆刻",
    "篆书",
    "隶书",
    "楷书",
    "行书",
    "草书",
    "碑帖",
    "临帖",
    "题跋",
    "丹青",
    "美术馆",
    "艺术展",
    "书画展",
    "画展",
    "美术",
    "画院",
    "作品展",
    "拍卖",
    "收藏",
    "文物",
    "考古",
    "博物馆",
    "非遗",
    "艺术家",
    "画家",
    "书法家",
    "展览",
)

GENERAL_TERMS = (
    "艺术",
    "文化",
    "传统",
    "文脉",
    "美学",
    "创作",
    "作品",
    "文创",
    "文博",
    "遗产",
    "雕塑",
    "版画",
    "壁画",
    "设计",
)

STOP_WORDS = (
    "中国",
    "一场",
    "举办",
    "举行",
    "开幕",
    "展出",
    "正式",
    "活动",
    "现场",
    "记者",
    "报道",
)

LOW_FOCUS_TERMS = (
    "电影",
    "电视剧",
    "戏曲",
    "舞蹈",
    "杂技",
    "音乐剧",
    "演唱会",
    "综艺",
    "主播",
    "美食",
    "餐饮",
    "采购",
    "招标",
    "招聘",
    "拟聘",
    "预算公开",
    "决算公开",
    "志愿讲解",
    "作家",
    "小说",
    "诗歌",
)

CATEGORY_RULES = (
    (
        "展讯",
        ("展览", "展出", "开幕", "展期", "展讯", "美术馆", "博物馆", "特展", "巡展"),
    ),
    (
        "市场",
        ("拍卖", "成交", "艺术市场", "收藏", "价格", "专场", "藏家"),
    ),
    (
        "文博",
        ("文物", "考古", "遗址", "文化遗产", "非遗", "古建", "出土"),
    ),
    (
        "技法",
        ("技法", "鉴赏", "临摹", "临帖", "笔法", "构图", "用墨", "题跋", "碑帖"),
    ),
    (
        "艺术家",
        ("画家", "书法家", "艺术家", "名家", "先生", "诞辰", "逝世", "传记"),
    ),
    (
        "跨界",
        ("数字艺术", "AI", "人工智能", "科技", "文创", "设计", "影像", "游戏"),
    ),
    (
        "行业",
        ("美协", "书协", "论坛", "研讨", "大赛", "评选", "复评", "初评", "公告", "研修"),
    ),
)

CATEGORY_META = {
    "展讯": {
        "tags": ("书画艺术", "看展", "博物馆", "美术馆"),
        "angle": "如果去现场，你最想先看哪一件？",
        "audience": "喜欢看展和东方美学的人",
        "color": "#9a2f27",
    },
    "市场": {
        "tags": ("书画艺术", "艺术市场", "拍卖", "收藏"),
        "angle": "拍卖价格能说明一幅作品的全部价值吗？",
        "audience": "关注收藏与艺术市场的人",
        "color": "#9b6526",
    },
    "文博": {
        "tags": ("书画艺术", "文博", "传统文化", "历史"),
        "angle": "这次发现最改变你认知的一点是什么？",
        "audience": "喜欢历史、文博和传统文化的人",
        "color": "#47685b",
    },
    "技法": {
        "tags": ("书法", "国画", "书画学习", "艺术鉴赏"),
        "angle": "判断一幅好字画，你会最先看什么？",
        "audience": "正在学习书画和艺术鉴赏的人",
        "color": "#685044",
    },
    "艺术家": {
        "tags": ("书画艺术", "艺术家", "艺术史", "人物故事"),
        "angle": "这位艺术家最容易被忽略的一点是什么？",
        "audience": "喜欢艺术家故事和艺术史的人",
        "color": "#493e5a",
    },
    "跨界": {
        "tags": ("书画艺术", "数字艺术", "东方美学", "科技"),
        "angle": "科技会改变我们观看书画的方式吗？",
        "audience": "关注新审美和跨界表达的人",
        "color": "#356078",
    },
    "行业": {
        "tags": ("书画艺术", "美术", "艺术行业", "文化观察"),
        "angle": "书画展览和比赛，应该更看重什么？",
        "audience": "书画从业者、学生和爱好者",
        "color": "#5f5a45",
    },
    "观察": {
        "tags": ("书画艺术", "东方美学", "文化观察"),
        "angle": "这件事真正值得讨论的是什么？",
        "audience": "关注书画与传统文化的人",
        "color": "#755046",
    },
}


def now_cn() -> datetime:
    return datetime.now(CN_TZ)


def iso(dt: Optional[datetime]) -> str:
    if not dt:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=CN_TZ)
    return dt.astimezone(timezone.utc).isoformat()


def parse_datetime(value: str) -> Optional[datetime]:
    value = (value or "").strip()
    if not value:
        return None
    try:
        dt = email.utils.parsedate_to_datetime(value)
        if dt:
            return dt if dt.tzinfo else dt.replace(tzinfo=CN_TZ)
    except (TypeError, ValueError):
        pass
    cleaned = value.replace("年", "-").replace("月", "-").replace("日", " ")
    cleaned = cleaned.replace(".", "-").replace("/", "-")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    for fmt in (
        "%Y-%m-%d %H:%M:%S",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%d",
        "%Y-%m-%dT%H:%M:%S%z",
        "%Y-%m-%dT%H:%M:%S",
    ):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt if dt.tzinfo else dt.replace(tzinfo=CN_TZ)
        except ValueError:
            continue
    match = re.search(r"(20\d{2})[-年](\d{1,2})[-月](\d{1,2})", value)
    if match:
        return datetime(
            int(match.group(1)),
            int(match.group(2)),
            int(match.group(3)),
            9,
            tzinfo=CN_TZ,
        )
    return None


def date_from_url(url: str) -> Optional[datetime]:
    match = re.search(r"/(20\d{2})(\d{2})(\d{2})/", url)
    if not match:
        match = re.search(r"/(20\d{2})/(\d{1,2})/(\d{1,2})/", url)
    if not match:
        match = re.search(r"t(20\d{2})(\d{2})(\d{2})_", url)
    if not match:
        return None
    try:
        return datetime(
            int(match.group(1)),
            int(match.group(2)),
            int(match.group(3)),
            10,
            tzinfo=CN_TZ,
        )
    except ValueError:
        return None


def clean_text(value: str) -> str:
    value = html.unescape(value or "")
    value = re.sub(r"<script\b.*?</script>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<style\b.*?</style>", " ", value, flags=re.I | re.S)
    value = re.sub(r"<[^>]+>", " ", value)
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def tidy_title(value: str) -> str:
    title = clean_text(value).lstrip("|｜ ")
    date_range = (
        r"20\d{2}[./-]\d{1,2}[./-]\d{1,2}"
        r"(?:\s*[—–-]+\s*20\d{2}[./-]\d{1,2}[./-]\d{1,2})?"
    )
    for _ in range(2):
        title = re.sub(
            rf"\s+(?:项目(?:实施|时间)?\s*)?{date_range}\s*(?:20\d{2})?\s*$",
            "",
            title,
        )
        title = re.sub(r"\s+20\d{2}\s*$", "", title)
    return title.strip(" -_—")


def trim_text(value: str, limit: int = 120) -> str:
    value = clean_text(value)
    if len(value) <= limit:
        return value
    cut = value[:limit]
    for mark in ("。", "！", "？", "；", "，"):
        pos = cut.rfind(mark)
        if pos >= limit * 0.55:
            return cut[: pos + 1].rstrip("，；")
    return cut.rstrip("，；：") + "…"


def usable_summary(summary: str, title: str) -> bool:
    cleaned = clean_text(summary).strip(" -_—")
    if len(cleaned) < 20:
        return False
    if cleaned == clean_text(title):
        return False
    if cleaned in (
        "中国美术家协会官方网站，发布资讯、展览与作品赏析。",
        "中国美术家协会官方网站",
    ):
        return False
    if "发布了这条书画资讯" in cleaned or "具体信息请以原文为准" in cleaned:
        return False
    return True


def normalized_title(value: str) -> str:
    value = clean_text(value).lower()
    value = re.sub(r"[^\w\u4e00-\u9fff]", "", value)
    for word in STOP_WORDS:
        value = value.replace(word, "")
    return value


def relevance_score(text: str) -> tuple[int, bool]:
    strong = sum(1 for word in STRONG_TERMS if word.lower() in text.lower())
    general = sum(1 for word in GENERAL_TERMS if word.lower() in text.lower())
    score = min(20, strong * 4 + general)
    return score, strong > 0 or general >= 2


def category_for(text: str) -> str:
    scores = []
    for name, words in CATEGORY_RULES:
        score = sum(3 for word in words if word in text)
        scores.append((score, name))
    scores.sort(reverse=True)
    return scores[0][1] if scores and scores[0][0] else "观察"


def fetch_bytes(url: str, timeout: int = 18) -> tuple[bytes, str]:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.6",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            content_type = response.headers.get("content-type", "")
            data = response.read(MAX_FETCH_BYTES + 1)
            if len(data) > MAX_FETCH_BYTES:
                data = data[:MAX_FETCH_BYTES]
            return data, content_type
    except Exception as first_error:
        curl = shutil.which("curl")
        if not curl:
            raise first_error
        completed = subprocess.run(
            [
                curl,
                "-fsSL",
                "--compressed",
                "--max-time",
                str(timeout),
                "-A",
                USER_AGENT,
                "-H",
                "Accept-Language: zh-CN,zh;q=0.9,en;q=0.6",
                url,
            ],
            capture_output=True,
            timeout=timeout + 3,
        )
        if completed.returncode != 0 or not completed.stdout:
            raise first_error
        return completed.stdout[:MAX_FETCH_BYTES], "text/html; charset=utf-8"


def decode_bytes(data: bytes, content_type: str = "") -> str:
    match = re.search(r"charset=([\w-]+)", content_type, re.I)
    encodings = [match.group(1)] if match else []
    encodings.extend(["utf-8", "gb18030", "latin-1"])
    for encoding in encodings:
        try:
            return data.decode(encoding, errors="strict")
        except (LookupError, UnicodeDecodeError):
            continue
    return data.decode("utf-8", errors="replace")


class LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.current: Optional[dict] = None
        self.links: list[dict] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if tag == "a":
            self.current = {"href": dict(attrs).get("href") or "", "text": []}

    def handle_data(self, data: str) -> None:
        if self.current is not None:
            self.current["text"].append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self.current is not None:
            text = clean_text("".join(self.current["text"]))
            href = self.current["href"].strip()
            if text and href:
                self.links.append({"text": text, "href": href})
            self.current = None


class MetaParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if tag != "meta":
            return
        values = {key.lower(): value or "" for key, value in attrs}
        key = (
            values.get("property")
            or values.get("name")
            or values.get("itemprop")
            or ""
        ).lower()
        content = values.get("content", "")
        if key and content:
            self.meta[key] = clean_text(content)


class BodyParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.in_paragraph = False
        self.buffer: list[str] = []
        self.paragraphs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if tag == "p":
            self.in_paragraph = True
            self.buffer = []

    def handle_data(self, data: str) -> None:
        if self.in_paragraph:
            self.buffer.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "p" and self.in_paragraph:
            text = clean_text("".join(self.buffer))
            if len(text) >= 25:
                self.paragraphs.append(text)
            self.in_paragraph = False
            self.buffer = []


@dataclass
class Article:
    title: str
    link: str
    source_key: str
    source: str
    authority: int
    published: str = ""
    summary: str = ""
    date_estimated: bool = False
    fetched_at: str = ""
    color: str = "#755046"

    def published_dt(self) -> Optional[datetime]:
        if not self.published:
            return None
        try:
            return datetime.fromisoformat(self.published)
        except ValueError:
            return None


@dataclass
class SourceStatus:
    key: str
    name: str
    ok: bool
    count: int
    message: str
    url: str
    checked_at: str


@dataclass
class Event:
    id: str
    title: str
    summary: str
    category: str
    published: str
    first_seen: str
    score: int
    relevance: int
    confidence: str
    labels: list[str]
    sources: list[dict]
    content: dict
    is_new: bool = False
    color: str = "#755046"
    search_text: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return default


def write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    os.replace(temp, path)


def render_digest(snapshot: dict) -> str:
    generated = datetime.fromisoformat(snapshot["generated_at"]).astimezone(CN_TZ)
    lines = [
        "# 书画热点雷达 · 今日书画简报",
        "",
        f"更新时间：{generated.strftime('%Y年%m月%d日 %H:%M')}",
        "",
        (
            f"本期收录 {snapshot['stats']['events']} 个事件，"
            f"{snapshot['stats']['sources_ok']}/{snapshot['stats']['sources_total']} 个来源在线。"
        ),
        "",
        "> 自动摘要仅用于选题初筛。发布前请打开原文核对事实、展期、人名与作品版权。",
        "",
    ]
    for index, event in enumerate(snapshot.get("events", [])[:12], start=1):
        source_names = "、".join(
            dict.fromkeys(source["name"] for source in event.get("sources", []))
        )
        lines.extend(
            [
                f"## {index}. {event['title']}",
                "",
                f"- 分类：{event['category']}",
                f"- 判定：{event['confidence']}，可发布指数 {event['score']}",
                f"- 摘要：{event['summary']}",
                f"- 贴图提问：{event.get('content', {}).get('question', '')}",
                f"- 来源：{source_names}",
                "",
            ]
        )
        for source in event.get("sources", [])[:3]:
            lines.append(f"  - [{source['name']}]({source['url']})")
        lines.append("")
    lines.extend(
        [
            "---",
            "",
            "来源等级与可发布指数只用于排序，不代表事实真实性概率。",
            "",
        ]
    )
    return "\n".join(lines)


def render_atom(snapshot: dict) -> str:
    from xml.sax.saxutils import escape

    generated = snapshot["generated_at"]
    entries = []
    for event in snapshot.get("events", [])[:30]:
        link = event.get("sources", [{}])[0].get("url", "")
        entries.append(
            "<entry>"
            f"<id>urn:shuhua-radar:{escape(event['id'])}</id>"
            f"<title>{escape(event['title'])}</title>"
            f"<updated>{escape(event.get('published') or generated)}</updated>"
            f"<link href=\"{escape(link)}\"/>"
            f"<summary>{escape(event['summary'])}</summary>"
            f"<category term=\"{escape(event['category'])}\"/>"
            "</entry>"
        )
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<feed xmlns="http://www.w3.org/2005/Atom">'
        "<title>书画热点雷达</title>"
        "<subtitle>自动聚合公开书画资讯，生成贴图选题。</subtitle>"
        f"<updated>{escape(generated)}</updated>"
        "<id>urn:shuhua-radar:feed</id>"
        f"{''.join(entries)}"
        "</feed>"
    )


def load_article_cache() -> dict[str, dict]:
    payload = read_json(CACHE_FILE, {})
    return payload.get("articles", {}) if isinstance(payload, dict) else {}


def merge_article_cache(cache: dict[str, dict], articles: Iterable[Article]) -> None:
    for article in articles:
        old = cache.get(article.link, {})
        summary = article.summary or old.get("summary", "")
        published = article.published or old.get("published", "")
        cache[article.link] = {
            "title": article.title or old.get("title", ""),
            "link": article.link,
            "source_key": article.source_key,
            "source": article.source,
            "authority": article.authority,
            "published": published,
            "summary": summary,
            "date_estimated": article.date_estimated or old.get("date_estimated", False),
            "fetched_at": article.fetched_at or old.get("fetched_at", ""),
            "color": article.color,
            "detail_checked": bool(old.get("detail_checked", False)),
        }


def article_from_cache(row: dict) -> Article:
    return Article(
        title=row.get("title", ""),
        link=row.get("link", ""),
        source_key=row.get("source_key", ""),
        source=row.get("source", ""),
        authority=int(row.get("authority", 0)),
        published=row.get("published", ""),
        summary=row.get("summary", ""),
        date_estimated=bool(row.get("date_estimated", False)),
        fetched_at=row.get("fetched_at", ""),
        color=row.get("color", "#755046"),
    )


def extract_near_date(page: str, href: str, title: str) -> Optional[datetime]:
    probe = href if href in page else title
    if not probe:
        return None
    pos = page.find(probe)
    if pos < 0:
        return None
    anchor_end = page.find("</a>", pos)
    snippet = page[pos : min(len(page), (anchor_end if anchor_end > pos else pos) + 340)]
    match = re.search(
        r"(20\d{2})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})",
        snippet,
    )
    if not match:
        return None
    try:
        return datetime(
            int(match.group(1)),
            int(match.group(2)),
            int(match.group(3)),
            10,
            tzinfo=CN_TZ,
        )
    except ValueError:
        return None


def fetch_meta(link: str) -> dict:
    try:
        data, content_type = fetch_bytes(link, timeout=12)
        page = decode_bytes(data, content_type)
        parser = MetaParser()
        parser.feed(page)
        meta = parser.meta
        body_parser = BodyParser()
        body_parser.feed(page)
        description = (
            meta.get("og:description")
            or meta.get("description")
            or meta.get("twitter:description")
            or ""
        )
        if (
            not usable_summary(description, "")
            or description.rstrip().endswith("-")
            or "官方网站" in description
        ):
            description = ""
            for paragraph in body_parser.paragraphs[:12]:
                lowered = paragraph.lower()
                if any(
                    marker in lowered
                    for marker in ("发布时间", "版权所有", "地址：", "责任编辑", "来源：admin")
                ):
                    continue
                if len(paragraph) >= 35:
                    description = paragraph
                    break
        published = (
            meta.get("article:published_time")
            or meta.get("publishdate")
            or meta.get("pubdate")
            or meta.get("date")
            or ""
        )
        if not published and body_parser.paragraphs:
            joined = " ".join(body_parser.paragraphs[:3])
            match = re.search(
                r"(?:发布时间|时间)[:：]?\s*(20\d{2}[-年]\d{1,2}[-月]\d{1,2})",
                joined,
            )
            if match:
                published = match.group(1)
        return {
            "summary": trim_text(description, 220),
            "published": iso(parse_datetime(published)) if published else "",
        }
    except Exception:
        return {"summary": "", "published": ""}


def parse_feed(config: SourceConfig) -> tuple[list[Article], SourceStatus]:
    checked = iso(now_cn())
    try:
        data, content_type = fetch_bytes(config.url)
        root = ET.fromstring(data)
        entries = root.findall(".//item") or root.findall(".//{*}entry")
        articles: list[Article] = []
        for item in entries[: config.max_items]:
            title = tidy_title(
                item.findtext("title")
                or item.findtext("{*}title")
                or ""
            )
            link = (
                item.findtext("link")
                or item.findtext("{*}link")
                or ""
            ).strip()
            if not link and item.find("{*}link") is not None:
                link = item.find("{*}link").attrib.get("href", "")
            summary = clean_text(
                item.findtext("description")
                or item.findtext("{*}summary")
                or item.findtext("{*}content")
                or ""
            )
            raw_date = (
                item.findtext("pubDate")
                or item.findtext("{*}published")
                or item.findtext("{*}updated")
                or ""
            )
            if not title or not link or not link.startswith("http"):
                continue
            combined = f"{title} {summary}"
            relevance, related = relevance_score(combined)
            if config.relevant_only and not related:
                continue
            if any(word in title for word in LOW_FOCUS_TERMS):
                continue
            articles.append(
                Article(
                    title=title,
                    link=link,
                    source_key=config.key,
                    source=config.name,
                    authority=config.authority,
                    published=iso(parse_datetime(raw_date)),
                    summary=trim_text(summary, 220),
                    fetched_at=checked,
                    color=config.color,
                )
            )
        return articles, SourceStatus(
            config.key,
            config.name,
            True,
            len(articles),
            "RSS 解析正常",
            config.url,
            checked,
        )
    except Exception as exc:
        return [], SourceStatus(
            config.key,
            config.name,
            False,
            0,
            f"{type(exc).__name__}: {exc}",
            config.url,
            checked,
        )


def parse_html_source(config: SourceConfig) -> tuple[list[Article], SourceStatus]:
    checked = iso(now_cn())
    try:
        data, content_type = fetch_bytes(config.url)
        page = decode_bytes(data, content_type)
        parser = LinkParser()
        parser.feed(page)
        seen: set[str] = set()
        articles: list[Article] = []
        for row in parser.links:
            title = tidy_title(row["text"])
            href = row["href"].strip()
            if not (8 <= len(title) <= 95) or not href:
                continue
            if href.startswith(("javascript:", "mailto:", "#")):
                continue
            link = urllib.parse.urljoin(config.url, href)
            if link in seen:
                continue
            parsed_link = urllib.parse.urlparse(link)
            link_target = parsed_link.path
            if parsed_link.query:
                link_target += "?" + parsed_link.query
            if config.include and not any(pattern in link_target for pattern in config.include):
                continue
            if any(pattern in link for pattern in config.exclude):
                continue
            relevance, related = relevance_score(title)
            if config.relevant_only and not related:
                continue
            if any(word in title for word in LOW_FOCUS_TERMS):
                continue
            seen.add(link)
            published = date_from_url(link) or extract_near_date(page, href, title)
            articles.append(
                Article(
                    title=title,
                    link=link,
                    source_key=config.key,
                    source=config.name,
                    authority=config.authority,
                    published=iso(published),
                    date_estimated=False,
                    fetched_at=checked,
                    color=config.color,
                )
            )
            if len(articles) >= config.max_items:
                break
        return articles, SourceStatus(
            config.key,
            config.name,
            True,
            len(articles),
            "公开列表页解析正常",
            config.url,
            checked,
        )
    except Exception as exc:
        return [], SourceStatus(
            config.key,
            config.name,
            False,
            0,
            f"{type(exc).__name__}: {exc}",
            config.url,
            checked,
        )


def parse_poly_json(config: SourceConfig) -> tuple[list[Article], SourceStatus]:
    checked = iso(now_cn())
    try:
        data, _ = fetch_bytes(config.url)
        payload = json.loads(data.decode("utf-8", errors="replace"))
        articles: list[Article] = []
        for row in payload.get("rows", [])[: config.max_items]:
            title = tidy_title(row.get("articleTitle", ""))
            info_id = row.get("infoId", "")
            if not title or not info_id:
                continue
            link = (
                "https://www.polypm.com.cn/infocenter/"
                f"infomation_detail.html?infoId={info_id}"
            )
            articles.append(
                Article(
                    title=title,
                    link=link,
                    source_key=config.key,
                    source=config.name,
                    authority=config.authority,
                    published=iso(parse_datetime(row.get("articleReleaseTime", ""))),
                    summary="",
                    fetched_at=checked,
                    color=config.color,
                )
            )
        return articles, SourceStatus(
            config.key,
            config.name,
            True,
            len(articles),
            "公开 JSON 接口解析正常",
            config.url,
            checked,
        )
    except Exception as exc:
        return [], SourceStatus(
            config.key,
            config.name,
            False,
            0,
            f"{type(exc).__name__}: {exc}",
            config.url,
            checked,
        )


def parse_shm_html(config: SourceConfig) -> tuple[list[Article], SourceStatus]:
    checked = iso(now_cn())
    try:
        data, content_type = fetch_bytes(config.url)
        page = decode_bytes(data, content_type)
        article_ids = list(
            dict.fromkeys(re.findall(r"frontend/pg/m/article/id/([A-Z0-9]+)", page))
        )[: config.max_items]

        def fetch_article(article_id: str) -> Optional[Article]:
            link = (
                "https://www.shanghaimuseum.cn/mu/frontend/pg/m/"
                f"article/id/{article_id}"
            )
            try:
                article_data, article_type = fetch_bytes(link)
                article_page = decode_bytes(article_data, article_type)
                title_match = re.search(
                    r'<div class="title">\s*(.*?)\s*</div>',
                    article_page,
                    re.S,
                )
                date_match = re.search(
                    r"发布日期：\s*(20\d{2}-\d{1,2}-\d{1,2})",
                    article_page,
                )
                title = tidy_title(title_match.group(1) if title_match else "")
                if not title:
                    return None
                body_parser = BodyParser()
                body_parser.feed(article_page)
                summary = ""
                for paragraph in body_parser.paragraphs:
                    if len(paragraph) >= 35:
                        summary = trim_text(paragraph, 220)
                        break
                return Article(
                    title=title,
                    link=link,
                    source_key=config.key,
                    source=config.name,
                    authority=config.authority,
                    published=iso(parse_datetime(date_match.group(1) if date_match else "")),
                    summary=summary,
                    fetched_at=checked,
                    color=config.color,
                )
            except Exception:
                return None

        articles: list[Article] = []
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            for article in pool.map(fetch_article, article_ids):
                if article and relevance_score(article.title)[1]:
                    articles.append(article)
        return articles, SourceStatus(
            config.key,
            config.name,
            True,
            len(articles),
            "公开文章页解析正常",
            config.url,
            checked,
        )
    except Exception as exc:
        return [], SourceStatus(
            config.key,
            config.name,
            False,
            0,
            f"{type(exc).__name__}: {exc}",
            config.url,
            checked,
        )


def fetch_source(config: SourceConfig) -> tuple[list[Article], SourceStatus]:
    if config.kind == "rss":
        return parse_feed(config)
    if config.kind == "poly_json":
        return parse_poly_json(config)
    if config.kind == "shm_html":
        return parse_shm_html(config)
    return parse_html_source(config)


def enrich_articles(
    articles: list[Article],
    cache: dict[str, dict],
    workers: int = 8,
) -> list[Article]:
    needs: list[Article] = []
    for article in articles:
        cached = cache.get(article.link, {})
        candidate_summary = article.summary or cached.get("summary", "")
        if not usable_summary(candidate_summary, article.title):
            needs.append(article)
        if not article.published and not cached.get("published"):
            needs.append(article)
        if article.source_key in ("caa", "palace-museum") and not cached.get("detail_checked"):
            needs.append(article)
    unique = {article.link: article for article in needs}

    # Detail pages are fetched at most once per URL and cached across refreshes.
    links = list(unique)[:40]
    results: dict[str, dict] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(fetch_meta, link): link for link in links}
        for future in concurrent.futures.as_completed(futures):
            link = futures[future]
            try:
                results[link] = future.result()
            except Exception:
                results[link] = {"summary": "", "published": ""}
    for link in links:
        cache.setdefault(link, {})["detail_checked"] = True

    for article in articles:
        cached = cache.get(article.link, {})
        result = results.get(article.link, {})
        summary = article.summary or cached.get("summary", "")
        if not usable_summary(summary, article.title) and usable_summary(
            result.get("summary", ""), article.title
        ):
            summary = result.get("summary", "")
        article.summary = summary
        article.published = (
            article.published
            or cached.get("published", "")
            or result.get("published", "")
        )
        if result.get("published") and article.source_key in ("caa", "palace-museum"):
            article.published = result["published"]
        if not article.published:
            article.date_estimated = True
        if not usable_summary(article.summary, article.title):
            article.summary = (
                f"{article.source}发布了这条书画资讯：{article.title}。"
                "具体信息请以原文为准。"
            )
    return articles


def event_category(text: str) -> str:
    return category_for(text)


def pick_best_article(group: list[Article]) -> Article:
    def rank(article: Article) -> tuple[int, int]:
        quality = article.authority
        title_quality = min(len(article.title), 42)
        return quality, title_quality

    return sorted(group, key=rank, reverse=True)[0]


def unique_domains(group: list[Article]) -> int:
    domains = set()
    for article in group:
        host = urllib.parse.urlparse(article.link).netloc.lower()
        domains.add(host.removeprefix("www."))
    return len(domains)


def score_event(
    published: Optional[datetime],
    authority: int,
    relevance: int,
    domains: int,
    category: str,
) -> int:
    if published:
        hours = max(0.0, (now_cn() - published.astimezone(CN_TZ)).total_seconds() / 3600)
        recency = max(0, round(30 * math.exp(-hours / 78)))
    else:
        recency = 12
    source_score = min(20, authority)
    corroboration = min(15, 5 + max(0, domains - 1) * 8)
    visual = 10
    if category in ("展讯", "技法", "艺术家", "文博"):
        visual = 15
    elif category in ("市场", "跨界"):
        visual = 13
    return max(10, min(100, recency + source_score + relevance + corroboration + visual))


def confidence_label(authority: int, domains: int) -> str:
    if domains >= 2:
        return "多源报道"
    if authority >= 20:
        return "官方直源"
    return "单源待核"


def make_question(category: str, title: str) -> str:
    meta = CATEGORY_META.get(category, CATEGORY_META["观察"])
    return meta["angle"]


def make_content(
    title: str,
    summary: str,
    category: str,
    source_names: list[str],
    published: Optional[datetime],
) -> dict:
    meta = CATEGORY_META.get(category, CATEGORY_META["观察"])
    short_title = trim_text(title, 28)
    short_summary = trim_text(summary, 108)
    first_source = "、".join(source_names[:2])
    date_label = (published or now_cn()).astimezone(CN_TZ).strftime("%m.%d")
    hashtags = "#" + " #".join(meta["tags"])
    question = make_question(category, title)
    bullet_candidates = [
        f"看点：{short_summary}",
        f"适合：{meta['audience']}",
        f"互动：{question}",
    ]
    caption_hot = (
        f"【今日书画热点】{title}\n\n"
        f"{short_summary}\n\n"
        f"来源：{first_source}｜{date_label}\n"
        f"{hashtags}"
    )
    caption_knowledge = (
        f"书画观察｜{short_title}\n\n"
        f"{short_summary}\n\n"
        f"可以顺着这条新闻多看一眼：{meta['audience']}往往会在展览、作品细节和时代背景里找到不同的答案。\n\n"
        f"来源：{first_source}\n"
        f"{hashtags}"
    )
    caption_interaction = (
        f"{question}\n\n"
        f"新闻线索：{short_title}\n"
        f"{short_summary}\n\n"
        f"把你的答案留在评论区。\n"
        f"来源：{first_source}\n"
        f"{hashtags}"
    )
    return {
        "headline": title,
        "short_title": short_title,
        "summary": short_summary,
        "kicker": f"{category} · {date_label}",
        "bullets": bullet_candidates,
        "question": question,
        "hashtags": meta["tags"],
        "captions": {
            "hot": caption_hot,
            "knowledge": caption_knowledge,
            "interaction": caption_interaction,
        },
        "card_titles": {
            "hot": short_title,
            "knowledge": f"书画观察｜{short_title}",
            "interaction": question,
        },
    }


def cluster_articles(
    articles: list[Article],
    previous_ids: set[str],
) -> list[dict]:
    articles = sorted(
        [a for a in articles if a.title and a.link],
        key=lambda a: a.published_dt() or now_cn() - timedelta(days=30),
        reverse=True,
    )
    groups: list[list[Article]] = []
    normalized: list[str] = []
    for article in articles:
        key = normalized_title(article.title)
        best_index = -1
        best_ratio = 0.0
        for index, existing in enumerate(normalized):
            if article.link == groups[index][0].link:
                best_index = index
                break
            ratio = difflib.SequenceMatcher(None, key, existing).ratio()
            if ratio > best_ratio:
                best_ratio = ratio
                best_index = index
        if best_index >= 0 and (best_ratio >= 0.68 or any(a.link == article.link for a in groups[best_index])):
            groups[best_index].append(article)
        else:
            groups.append([article])
            normalized.append(key)

    events: list[dict] = []
    for group in groups:
        representative = pick_best_article(group)
        combined_text = " ".join(f"{a.title} {a.summary}" for a in group)
        relevance, _ = relevance_score(combined_text)
        category = event_category(combined_text)
        dates = [a.published_dt() for a in group if a.published_dt()]
        published = max(dates) if dates else None
        authority = max(a.authority for a in group)
        domains = unique_domains(group)
        score = score_event(published, authority, relevance, domains, category)
        source_names = list(dict.fromkeys(a.source for a in group))
        summary = max((a.summary for a in group), key=len, default="")
        if not usable_summary(summary, representative.title):
            summary = f"{representative.source}报道了“{representative.title}”，具体信息请以原文为准。"
        summary = trim_text(summary, 220)
        title = representative.title
        event_id = hashlib.sha1(
            normalized_title(title).encode("utf-8")
        ).hexdigest()[:12]
        content = make_content(title, summary, category, source_names, published)
        labels = [category]
        if domains >= 2:
            labels.append("多源")
        if authority >= 20:
            labels.append("官方")
        if not published:
            labels.append("时间待核")
        meta = CATEGORY_META.get(category, CATEGORY_META["观察"])
        sources = []
        seen_source_urls: set[str] = set()
        for article in sorted(group, key=lambda a: a.authority, reverse=True):
            if article.link in seen_source_urls:
                continue
            seen_source_urls.add(article.link)
            sources.append(
                {
                    "name": article.source,
                    "url": article.link,
                    "published": article.published,
                    "authority": article.authority,
                }
            )
            if len(sources) >= 6:
                break
        event = Event(
            id=event_id,
            title=title,
            summary=summary,
            category=category,
            published=iso(published),
            first_seen=iso(min(dates)) if dates else "",
            score=score,
            relevance=relevance,
            confidence=confidence_label(authority, domains),
            labels=labels,
            sources=sources,
            content=content,
            is_new=event_id not in previous_ids,
            color=meta["color"],
            search_text=combined_text[:1200],
        )
        events.append(event.to_dict())
    events.sort(key=lambda row: (row["score"], row["published"]), reverse=True)
    return events


def collect_snapshot(force: bool = False) -> dict:
    previous = read_json(SNAPSHOT_FILE, {})
    if (
        not force
        and previous
        and previous.get("generated_at")
    ):
        try:
            age = (now_cn() - datetime.fromisoformat(previous["generated_at"])).total_seconds()
            if 0 <= age < SNAPSHOT_TTL_SECONDS:
                return previous
        except (ValueError, TypeError):
            pass

    cache = load_article_cache()
    started = time.time()
    results: list[tuple[list[Article], SourceStatus]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(fetch_source, source) for source in SOURCES]
        for future in concurrent.futures.as_completed(futures):
            try:
                results.append(future.result())
            except Exception as exc:
                results.append(
                    (
                        [],
                        SourceStatus(
                            "unknown",
                            "未知来源",
                            False,
                            0,
                            f"{type(exc).__name__}: {exc}",
                            "",
                            iso(now_cn()),
                        ),
                    )
                )

    articles: list[Article] = []
    statuses: list[dict] = []
    for rows, status in results:
        articles.extend(rows)
        statuses.append(asdict(status))
    merge_article_cache(cache, articles)
    articles = enrich_articles(articles, cache)
    merge_article_cache(cache, articles)
    write_json(
        CACHE_FILE,
        {"saved_at": iso(now_cn()), "articles": cache},
    )

    cutoff = now_cn() - timedelta(days=10)
    fresh: list[Article] = []
    for article in articles:
        published = article.published_dt()
        if published and published.astimezone(CN_TZ) < cutoff:
            continue
        fresh.append(article)

    previous_ids = {row.get("id", "") for row in previous.get("events", [])}
    events = cluster_articles(fresh, previous_ids)
    payload = {
        "generated_at": iso(now_cn()),
        "refresh_seconds": REFRESH_SECONDS,
        "stats": {
            "events": len(events),
            "articles": len(articles),
            "sources_ok": sum(1 for status in statuses if status["ok"]),
            "sources_total": len(statuses),
            "new_events": sum(1 for event in events if event["is_new"]),
        },
        "source_status": sorted(statuses, key=lambda row: (not row["ok"], row["name"])),
        "events": events,
        "notes": [
            "来源等级表示抓取优先级，不等同于事实真实性概率。",
            "贴图文案由标题和公开摘要压缩生成，发布前请打开原文复核。",
            "榜单不使用付费墙、验证码或登录态数据。",
        ],
        "elapsed_seconds": round(time.time() - started, 1),
    }
    write_json(SNAPSHOT_FILE, payload)
    write_json(DATA_FILE, payload)
    (ROOT / "digest.md").write_text(render_digest(payload), encoding="utf-8")
    (ROOT / "digest.xml").write_text(render_atom(payload), encoding="utf-8")
    return payload


def _font_candidates(bold: bool = False) -> list[str]:
    if bold:
        return [
            "/System/Library/Fonts/STHeiti Medium.ttc",
            "/System/Library/Fonts/Supplemental/Songti.ttc",
            "/usr/share/fonts/opentype/noto/NotoSerifCJK-Bold.ttc",
            "/usr/share/fonts/truetype/noto/NotoSerifCJK-Bold.ttc",
        ]
    return [
        "/System/Library/Fonts/STHeiti Light.ttc",
        "/System/Library/Fonts/Supplemental/Songti.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
    ]


def load_font(size: int, bold: bool = False):
    for path in _font_candidates(bold):
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def wrap_pixels(
    draw: ImageDraw.ImageDraw,
    text: str,
    font,
    max_width: int,
    max_lines: int,
) -> list[str]:
    text = clean_text(text)
    lines: list[str] = []
    current = ""
    trailing_punctuation = set("，。；：、！？,.!?;:”’」』】）)")
    for char in text:
        if char in trailing_punctuation and current:
            current += char
            continue
        candidate = current + char
        width = draw.textbbox((0, 0), candidate, font=font)[2]
        if width <= max_width or not current:
            current = candidate
            continue
        lines.append(current.rstrip())
        current = char
        if len(lines) >= max_lines:
            break
    if current and len(lines) < max_lines:
        lines.append(current.rstrip())
    if len(lines) == max_lines and sum(len(line) for line in lines) < len(text):
        last = lines[-1].rstrip("，。；：")
        lines[-1] = last[: max(1, len(last) - 1)] + "…"
    return lines


def render_card(event: dict, style: str, output_path: Path) -> Path:
    if Image is None:
        raise RuntimeError("Pillow is not installed")
    style = style if style in ("hot", "knowledge", "interaction") else "hot"
    width, height = 1080, 1440
    palette = {
        "hot": {
            "bg": (244, 239, 228),
            "ink": (35, 31, 28),
            "muted": (111, 100, 87),
            "accent": (145, 44, 35),
            "panel": (252, 249, 241),
            "line": (216, 204, 186),
        },
        "knowledge": {
            "bg": (238, 243, 237),
            "ink": (28, 46, 39),
            "muted": (89, 108, 97),
            "accent": (43, 101, 77),
            "panel": (251, 252, 247),
            "line": (196, 211, 201),
        },
        "interaction": {
            "bg": (30, 31, 30),
            "ink": (244, 239, 226),
            "muted": (181, 174, 158),
            "accent": (209, 98, 72),
            "panel": (43, 44, 42),
            "line": (81, 81, 75),
        },
    }[style]
    image = Image.new("RGB", (width, height), palette["bg"])
    draw = ImageDraw.Draw(image)
    rng = random.Random(event.get("id", "ink"))

    # Quiet ink-wash geometry keeps cards distinct without using third-party art.
    for _ in range(7):
        radius = rng.randint(110, 320)
        cx = rng.randint(620, 1180)
        cy = rng.randint(-150, 540)
        shade = palette["line"]
        draw.ellipse(
            (cx - radius, cy - radius, cx + radius, cy + radius),
            outline=shade,
            width=rng.choice((1, 1, 2)),
        )
    for _ in range(4):
        x = rng.randint(35, 1050)
        y = rng.randint(300, 1280)
        draw.line((x, y, x + rng.randint(100, 340), y), fill=palette["line"], width=1)

    margin = 78
    title_font = load_font(73 if style != "interaction" else 66, bold=True)
    body_font = load_font(35)
    small_font = load_font(24)
    tiny_font = load_font(20)
    label_font = load_font(22, bold=True)

    draw.text((margin, 64), "书画热点雷达", font=load_font(24, bold=True), fill=palette["accent"])
    draw.text((300, 70), "新闻贴图", font=small_font, fill=palette["muted"])
    draw.rounded_rectangle(
        (872, 54, 1000, 112),
        radius=16,
        fill=palette["accent"],
    )
    draw.text((902, 69), "贴图版", font=label_font, fill=palette["bg"])

    kicker = event.get("content", {}).get("kicker") or event.get("category", "书画观察")
    draw.rounded_rectangle(
        (margin, 148, margin + 205, 199),
        radius=25,
        outline=palette["line"],
        width=2,
    )
    draw.text((margin + 24, 160), kicker, font=label_font, fill=palette["accent"])

    content = event.get("content", {})
    card_title = content.get("card_titles", {}).get(style) or event.get("title", "")
    if style == "knowledge":
        card_title = card_title.replace("书画观察｜", "")
    title_lines = wrap_pixels(draw, card_title, title_font, 920, 5)
    y = 246
    for line in title_lines:
        draw.text((margin, y), line, font=title_font, fill=palette["ink"])
        y += 96

    y = max(y + 20, 650)
    draw.line((margin, y, width - margin, y), fill=palette["accent"], width=5)
    y += 42

    if style == "interaction":
        body_text = "把答案留在评论区"
        draw.rounded_rectangle(
            (margin, y + 10, width - margin, y + 255),
            radius=28,
            fill=palette["panel"],
            outline=palette["line"],
            width=2,
        )
        draw.text((margin + 34, y + 56), "你更关注哪一点？", font=body_font, fill=palette["ink"])
        question_lines = wrap_pixels(
            draw,
            event.get("summary", ""),
            load_font(28),
            840,
            3,
        )
        qy = y + 122
        for line in question_lines:
            draw.text((margin + 34, qy), line, font=load_font(28), fill=palette["muted"])
            qy += 44
        y += 300
    else:
        summary_lines = wrap_pixels(draw, event.get("summary", ""), body_font, 920, 5)
        for line in summary_lines:
            draw.text((margin, y), line, font=body_font, fill=palette["ink"])
            y += 57
        y += 22

        if style == "knowledge":
            bullets = content.get("bullets", [])[:2]
            for bullet in bullets:
                lines = wrap_pixels(draw, bullet, load_font(27), 880, 3)
                draw.ellipse((margin, y + 9, margin + 10, y + 19), fill=palette["accent"])
                for index, line in enumerate(lines):
                    draw.text(
                        (margin + 28, y),
                        line,
                        font=load_font(27),
                        fill=palette["muted"] if index else palette["ink"],
                    )
                    y += 42
                y += 22

    source = event.get("sources", [{}])[0].get("name", "公开来源")
    footer_y = height - 150
    draw.line((margin, footer_y - 30, width - margin, footer_y - 30), fill=palette["line"], width=1)
    draw.text((margin, footer_y), f"来源：{source}", font=small_font, fill=palette["ink"])
    draw.text(
        (margin, footer_y + 42),
        "自动摘要 · 发布前请核对原文与作品版权",
        font=tiny_font,
        fill=palette["muted"],
    )
    seal_size = 92
    seal_x = width - margin - seal_size
    seal_y = footer_y - 48
    draw.rounded_rectangle(
        (seal_x, seal_y, seal_x + seal_size, seal_y + seal_size),
        radius=10,
        outline=palette["accent"],
        width=5,
    )
    draw.text(
        (seal_x + 25, seal_y + 20),
        "书",
        font=load_font(42, bold=True),
        fill=palette["accent"],
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    image.save(output_path, format="PNG", optimize=True)
    return output_path


def find_event(event_id: str, snapshot: Optional[dict] = None) -> Optional[dict]:
    data = snapshot or read_json(DATA_FILE, {})
    for event in data.get("events", []):
        if event.get("id") == event_id:
            return event
    return None


def card_path(event_id: str, style: str) -> Path:
    style = style if style in ("hot", "knowledge", "interaction") else "hot"
    return CARD_DIR / f"{event_id}-{style}.png"


def ensure_card(event_id: str, style: str) -> Path:
    path = card_path(event_id, style)
    if path.exists() and path.stat().st_size > 1000:
        return path
    event = find_event(event_id)
    if not event:
        raise KeyError(event_id)
    return render_card(event, style, path)


def refresh_loop(stop_event: threading.Event, interval: int = REFRESH_SECONDS) -> None:
    while not stop_event.is_set():
        try:
            collect_snapshot(force=True)
        except Exception:
            pass
        stop_event.wait(interval)


if __name__ == "__main__":
    snapshot = collect_snapshot(force=True)
    print(
        json.dumps(
            {
                "generated_at": snapshot["generated_at"],
                "stats": snapshot["stats"],
                "data": str(DATA_FILE),
            },
            ensure_ascii=False,
            indent=2,
        )
    )
