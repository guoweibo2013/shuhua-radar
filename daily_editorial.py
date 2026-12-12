#!/usr/bin/env python3
"""Create the daily calligraphy-and-painting editorial card and save it to Notes."""

from __future__ import annotations

import argparse
import base64
import colorsys
import html
import json
import os
import plistlib
import re
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

import collector


ROOT = Path(__file__).resolve().parent
DAILY_ROOT = ROOT / "daily"
HISTORY_FILE = DAILY_ROOT / "history.json"
WEEKDAYS = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")


def esc(value: str) -> str:
    return html.escape(value, quote=True)


def compact_poster_title(title: str) -> str:
    value = collector.clean_text(title)
    value = re.sub(r"^【[^】]+】", "", value)
    value = re.sub(
        r"^(?:新馆|本馆|开幕|展讯|现场|艺术进万家)\s*[｜|:：]\s*",
        "",
        value,
    )
    quoted = re.findall(r"[“《]([^”》]{4,24})[”》]", value)
    for phrase in quoted:
        if any(word in phrase for word in ("展", "画", "书", "文物", "艺术")):
            return re.split(r"[—–]{1,2}", phrase)[0][:16].strip()
    value = re.split(
        r"(?:在|于).{0,24}(?:开幕|举办|开展|举行|亮相)",
        value,
    )[0]
    value = re.sub(
        r"(?:正式)?(?:开幕|举办|开展|举行|亮相|启动|公布|发布|"
        r"复评结果|初评结果)$",
        "",
        value,
    )
    value = re.split(r"[—–]{1,2}", value)[0].strip(" -_—")
    if len(value) > 24:
        clause = re.split(r"[，,：:]", value)[0]
        if len(clause) >= 6:
            value = clause
    return value or collector.clean_text(title)


def short_event_label(title: str) -> str:
    mappings = (
        ("世界玉文化展", "世界玉文化展"),
        ("百戏文物展", "国博百戏文物展"),
        ("大馆带小馆", "“大馆带小馆”"),
        ("数字艺术展览", "数字艺术展初评"),
        ("民族美术作品展览", "民族美术作品展"),
        ("兵马俑", "兵马俑赴澳特展"),
        ("莫奈", "莫奈百年展"),
        ("北京文博创意设计大赛", "文博创意设计大赛"),
        ("531处", "531处“国保”成册"),
        ("海上观潮", "海上观潮中国画展"),
        ("皮纳塔", "墨西哥皮纳塔作品展"),
        ("谭文选", "谭文选艺术成果展"),
        ("际遇艺桥", "川美赴俄交流展"),
        ("雨花满天", "青年写意画展"),
        ("青年策展人", "青年策展人项目"),
        ("艺术进万家", "路桥主题油画展"),
        ("国家艺术基金美术展", "国家艺术基金美术展"),
        ("山路松风", "马锋辉中国画展"),
        ("黄佐临", "黄佐临纪念展"),
        ("陈泰铭", "陈泰铭收藏故事"),
        ("书道薪火", "书道薪火师生展"),
        ("范曾", "范曾中国画讲座"),
        ("珠宝珍藏展", "大都会珠宝珍藏展"),
        ("万马奔腾", "荣宝斋万马奔腾展"),
        ("安徽青年优秀书法", "安徽青年书法展"),
        ("中国书画从艺术交流", "中国书画海外教育"),
        ("科技考古", "两汉食谱考古"),
        ("博博会", "博物馆科技创新"),
        ("新文艺群体陶瓷绘画", "陶瓷绘画作品展"),
        ("海南锦绣世界", "海南锦绣文化周"),
        ("沈尧伊长征", "沈尧伊长征美术展"),
        ("西藏可移动文物", "西藏可移动文物普查"),
    )
    for keyword, label in mappings:
        if keyword in title:
            return label
    return compact_poster_title(title)


def editorial_comment(event: dict) -> str:
    title = event.get("title", "")
    if "玉文化" in title:
        return "重点不只在于1215件文物，而在于怎样把不同文明的玉文化放进同一条观看线索。"
    if "百戏" in title:
        return "把文物还原成古人的生活现场，比罗列年代和数量更容易让普通观众进入。"
    if "数字艺术" in title:
        return "官方展览开始接纳数字媒介，传统书画接下来要回答的是：笔墨如何进入当代视觉。"
    if "大馆带小馆" in title:
        return "资源下沉比一次大展更重要，小馆有没有持续生产内容，才是长期变量。"
    if "民族美术" in title:
        return "地方题材真正的价值，不是“民族风”，而是能否形成当代的视觉语言。"
    if "莫奈" in title:
        return "经典艺术家的传播，不靠堆作品，而靠一条能让人理解其变化的叙事线。"
    if "文博创意设计" in title:
        return "文创的核心不是把文物缩小复制，而是把观看方式重新设计一遍。"
    if event.get("category") == "展讯":
        return "展览的传播价值，不只在“有什么”，更在它是否提供了一种理解传统的入口。"
    if event.get("category") == "市场":
        return "价格能反映市场情绪，却不能替代对作品本身和艺术史位置的判断。"
    if event.get("category") in ("文博", "技法"):
        return "传统内容正在从被展示，转向被解释、被体验，也更需要编辑视角。"
    return "真正值得发的，不是新闻本身，而是它能否给读者一个观察书画的新角度。"


def news_fact(event: dict) -> str:
    title = event.get("title", "")
    summary = event.get("summary", "")
    if "世界玉文化展" in title:
        return "“地球之灵”展汇集国内外重要考古遗址出土的1215件（组）玉器，呈现不同地域玉文化的面貌与交流。"
    if "百戏文物展" in title:
        return "“万方同乐”展分四个单元，以一百余件（套）文物呈现杂技、乐舞等古代百戏的表演形态与文化内涵。"
    if "数字艺术展览" in title:
        return "第二届数字艺术展暨CAFAM数智艺术展公布2026初评结果，关注数字艺术与数智媒介创作。"
    if "大馆带小馆" in title:
        return "四川中小博物馆精品文物集中亮相，以“大馆带小馆”的方式推动馆际资源协作。"
    if "民族美术作品展览" in title:
        return "第七届民族美术作品展览在内蒙古美术馆开幕，集中呈现民族题材美术创作。"
    if "莫奈" in title:
        return "巴黎橘园美术馆举办“莫奈：描绘时间”展，以近40幅画作回看莫奈的创作变化。"
    cleaned = collector.clean_text(summary)
    cleaned = re.sub(r"(?:…+|\.{3,})", "", cleaned)
    sentences = [
        part.strip()
        for part in re.split(r"(?<=[。！？])", cleaned)
        if part.strip() and part.strip().endswith(("。", "！", "？"))
    ]
    if sentences:
        output = ""
        for sentence in sentences:
            candidate = output + sentence
            if output and len(candidate) > 280:
                break
            output = candidate
        return output
    fallback = cleaned.strip("，；：、 ")
    return fallback if fallback.endswith(("。", "！", "？")) else fallback + "。"


def choose_events(
    snapshot: dict,
    excluded_ids: set[str] | None = None,
    excluded_titles: set[str] | None = None,
    excluded_urls: set[str] | None = None,
) -> list[dict]:
    excluded_ids = excluded_ids or set()
    excluded_titles = excluded_titles or set()
    excluded_urls = excluded_urls or set()

    def is_excluded(event: dict) -> bool:
        return (
            event.get("id", "") in excluded_ids
            or collector.normalized_title(event.get("title", "")) in excluded_titles
            or any(
                source.get("url", "") in excluded_urls
                for source in event.get("sources", [])
            )
        )

    all_events = [
        event
        for event in snapshot.get("events", [])
        if (
            not is_excluded(event)
            and not any(
                term in event.get("title", "")
                for term in (
                    "人才资助项目成果展示",
                    "党支部",
                    "主题党日",
                    "艺术团",
                    "音乐剧",
                    "舞剧",
                    "歌剧",
                    "声乐",
                    "粤剧",
                    "京剧",
                    "昆曲",
                    "订戏会",
                )
            )
        )
    ]
    events = [
        event
        for event in all_events
        if event.get("published") and event.get("category") in ("展讯", "文博", "技法", "艺术家", "跨界")
    ]
    if len(events) < 3:
        events = all_events
    chosen: list[dict] = []
    topic_keys: set[str] = set()

    def topic_key(event: dict) -> str:
        title = event.get("title", "")
        if "玉" in title:
            return "玉器"
        if "百戏" in title:
            return "百戏"
        if "数字" in title or "科技" in title:
            return "数字"
        if "大馆带小馆" in title:
            return "小馆"
        if "民族美术" in title:
            return "民族美术"
        if "莫奈" in title:
            return "莫奈"
        if event.get("category") == "文博":
            return "文博"
        if event.get("category") == "展讯":
            return "展览"
        return event.get("category", "观察")

    for event in events:
        key = topic_key(event)
        if key in topic_keys:
            continue
        chosen.append(event)
        topic_keys.add(key)
        if len(chosen) == 2:
            break

    chosen_categories = {event.get("category") for event in chosen}
    for event in events:
        if event in chosen or event.get("category") in chosen_categories:
            continue
        chosen.append(event)
        break
    if len(chosen) < 3:
        for event in events:
            if event not in chosen:
                chosen.append(event)
            if len(chosen) == 3:
                break
    return chosen[:3]


def recent_exclusions(
    generated_at: datetime,
    days: int = 30,
) -> tuple[set[str], set[str], set[str]]:
    today = generated_at.date()
    cutoff = today - timedelta(days=days)
    excluded_ids: set[str] = set()
    excluded_titles: set[str] = set()
    excluded_urls: set[str] = set()
    history = collector.read_json(HISTORY_FILE, {})
    for record in history.get("entries", []):
        try:
            used_at = datetime.fromisoformat(record["used_at"]).date()
        except (KeyError, ValueError, TypeError):
            continue
        if used_at < cutoff:
            continue
        for event in record.get("events", []):
            if event.get("id"):
                excluded_ids.add(event["id"])
            if event.get("title"):
                excluded_titles.add(collector.normalized_title(event["title"]))
            for source in event.get("sources", []):
                if source.get("url"):
                    excluded_urls.add(source["url"])
    if not DAILY_ROOT.exists():
        return excluded_ids, excluded_titles, excluded_urls
    for day_dir in DAILY_ROOT.iterdir():
        if not day_dir.is_dir():
            continue
        try:
            day = datetime.strptime(day_dir.name, "%Y-%m-%d").date()
        except ValueError:
            continue
        if day < cutoff or day >= today:
            continue
        payload = collector.read_json(day_dir / "editorial.json", {})
        for event in payload.get("events", []):
            if event.get("id"):
                excluded_ids.add(event["id"])
            if event.get("title"):
                excluded_titles.add(collector.normalized_title(event["title"]))
            for source in event.get("sources", []):
                if source.get("url"):
                    excluded_urls.add(source["url"])
    return excluded_ids, excluded_titles, excluded_urls


def bootstrap_history() -> None:
    if HISTORY_FILE.exists() or not DAILY_ROOT.exists():
        return
    entries = []
    for day_dir in sorted(DAILY_ROOT.iterdir()):
        if not day_dir.is_dir():
            continue
        try:
            day = datetime.strptime(day_dir.name, "%Y-%m-%d")
        except ValueError:
            continue
        payload = collector.read_json(day_dir / "editorial.json", {})
        events = payload.get("events", [])
        if not events:
            continue
        entries.append(
            {
                "used_at": day.isoformat(),
                "events": events,
            }
        )
    collector.write_json(HISTORY_FILE, {"version": 1, "entries": entries})


def record_history(generated_at: datetime, events: list[dict]) -> None:
    payload = collector.read_json(HISTORY_FILE, {"version": 1, "entries": []})
    entries = payload.setdefault("entries", [])
    entries.append(
        {
            "used_at": collector.iso(generated_at),
            "events": [
                {
                    "id": event.get("id"),
                    "title": event.get("title"),
                    "sources": event.get("sources", []),
                }
                for event in events
            ],
        }
    )
    collector.write_json(HISTORY_FILE, payload)


def headline_for(events: list[dict]) -> tuple[str, str]:
    joined = " ".join(event.get("title", "") for event in events)
    if any(word in joined for word in ("文物", "玉", "百戏", "数字艺术")):
        return (
            "传统艺术，\n正在被重新观看",
            "从玉器、百戏到数字艺术，今天的展览都在回答同一个问题：怎样让传统不只被陈列，还能被理解。",
        )
    if any(word in joined for word in ("青年", "民族", "地方")):
        return (
            "今天书画圈，\n更该看新人",
            "展览数量不是重点。真正值得追的是，新语言有没有出现，地方经验有没有被看见。",
        )
    return (
        "今天的书画圈，\n值得看什么",
        "跳出展讯本身，找到可被解释、可被讨论、也能转化为贴图内容的那个变化。",
    )


def wrap_by_pixels(draw: ImageDraw.ImageDraw, text: str, font, width: int, max_lines: int) -> list[str]:
    return collector.wrap_pixels(draw, text, font, width, max_lines)


def wrap_all_by_pixels(
    draw: ImageDraw.ImageDraw,
    text: str,
    font,
    width: int,
) -> list[str]:
    lines: list[str] = []
    current = ""
    trailing_punctuation = set("，。；：、！？,.!?;:”’」』】）)")
    for char in collector.clean_text(text):
        if char in trailing_punctuation and current:
            current += char
            continue
        candidate = current + char
        if not current or draw.textbbox((0, 0), candidate, font=font)[2] <= width:
            current = candidate
        else:
            lines.append(current)
            current = char
    if current:
        lines.append(current)
    return lines


def fit_text_lines(
    draw: ImageDraw.ImageDraw,
    text: str,
    width: int,
    preferred_size: int,
    minimum_size: int,
    target_lines: int,
    bold: bool = False,
    line_factor: float = 1.42,
):
    size = preferred_size
    while size >= minimum_size:
        font = editorial_font(size, "bold" if bold else "regular")
        lines = wrap_all_by_pixels(draw, text, font, width)
        if len(lines) <= target_lines:
            return font, lines, round(size * line_factor)
        size -= 2
    font = editorial_font(minimum_size, "bold" if bold else "regular")
    lines = wrap_all_by_pixels(draw, text, font, width)
    return font, lines, round(minimum_size * line_factor)


def editorial_font(size: int, style: str = "regular"):
    indexes = {"black": 0, "bold": 1, "light": 3, "regular": 6}
    path = Path("/System/Library/Fonts/Supplemental/Songti.ttc")
    if path.exists():
        return ImageFont.truetype(str(path), size=size, index=indexes.get(style, 6))
    return collector.load_font(size, bold=style in ("black", "bold"))


def daily_background(generated_at: datetime) -> tuple[int, int, int]:
    ordinal = generated_at.date().toordinal()
    hue = (ordinal * 137.508) % 360
    saturation = 0.20 + ((ordinal // 7) % 4) * 0.012
    lightness = 0.885 + (ordinal % 3) * 0.012
    red, green, blue = colorsys.hls_to_rgb(hue / 360, lightness, saturation)
    return tuple(round(value * 255) for value in (red, green, blue))


def render_editorial(
    generated_at: datetime,
    events: list[dict],
    output: Path,
) -> Path:
    width, height = 1080, 1440
    image = Image.new("RGB", (width, height), daily_background(generated_at))
    layer = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    ink = (31, 29, 26, 255)
    muted = (95, 84, 70, 255)
    red = (146, 43, 34, 255)
    hairline = (145, 128, 105, 95)

    headline_font = editorial_font(146, "black")

    draw.rectangle((44, 76, 51, 231), fill=red)
    draw.text((76, 68), "今日书画新闻", font=headline_font, fill=ink)
    draw.line((76, 254, 1004, 254), fill=(31, 29, 26, 180), width=2)

    y = 302
    for index, event in enumerate(events[:3]):
        label_font, label_lines, label_step = fit_text_lines(
            draw,
            short_event_label(event["title"]),
            width=928,
            preferred_size=44,
            minimum_size=28,
            target_lines=2,
            bold=True,
            line_factor=1.25,
        )
        for line_text in label_lines:
            draw.text((76, y), line_text, font=label_font, fill=ink)
            y += label_step
        y += 20

        body_font, body_lines, body_step = fit_text_lines(
            draw,
            news_fact(event),
            width=928,
            preferred_size=34,
            minimum_size=22,
            target_lines=5,
            bold=False,
            line_factor=1.4,
        )
        for line_text in body_lines:
            draw.text((76, y), line_text, font=body_font, fill=muted)
            y += body_step
        if index < 2:
            separator_y = y + 24
            draw.line(
                (76, separator_y, 1004 if index == 0 else 880, separator_y),
                fill=(31, 29, 26, 180) if index == 0 else hairline,
                width=2 if index == 0 else 1,
            )
            y = separator_y + 60

    image = Image.alpha_composite(image.convert("RGBA"), layer)
    output.parent.mkdir(parents=True, exist_ok=True)
    image.convert("RGB").save(output, "PNG", optimize=True)
    return output


NOTE_APPLESCRIPT = """
on run argv
  set noteName to item 1 of argv
  set notePrefix to item 2 of argv
  set noteHtml to item 3 of argv
  tell application "Notes"
    tell account "iCloud"
      if not (exists folder "书画贴图日更") then
        make new folder at it with properties {name:"书画贴图日更"}
      end if
      set targetFolder to folder "书画贴图日更"
      set oldNotes to every note of targetFolder whose name starts with notePrefix
      repeat with oldNote in oldNotes
        delete oldNote
      end repeat
      set newNote to make new note at targetFolder with properties {name:noteName, body:noteHtml}
      activate
      return id of newNote
    end tell
  end tell
end run
"""


def note_html(events: list[dict]) -> str:
    rows = "".join(
        f"<p><b>{esc(short_event_label(event['title']))}</b><br>{esc(news_fact(event))}</p>"
        for event in events[:3]
    )
    return (
        "<p><b>今日书画新闻</b></p>"
        f"{rows}"
        "<p>#书画艺术 #看展 #东方美学 #传统文化</p>"
    )


def write_note(name: str, prefix: str, body: str, image_path: Path) -> str:
    image_base64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
    image_html = (
        '<div><img src="data:image/png;base64,'
        f'{image_base64}" style="width:100%;max-width:100%;height:auto;"></div>'
        "<div><br></div>"
    )
    result = subprocess.run(
        [
            "/usr/bin/osascript",
            "-e",
            NOTE_APPLESCRIPT,
            "--",
            name,
            prefix,
            image_html + body,
        ],
        capture_output=True,
        text=True,
        timeout=90,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return result.stdout.strip()


def install_schedule(script_path: Path, run_time: str) -> Path:
    hour, minute = (int(part) for part in run_time.split(":", 1))
    start_minutes = hour * 60 + minute
    retry_times = [
        {
            "Hour": ((start_minutes + offset) // 60) % 24,
            "Minute": (start_minutes + offset) % 60,
        }
        for offset in (0, 30, 60, 90, 120, 180, 300, 420, 600)
    ]
    label = "com.guoweibo.shuhua-radar.daily-notes"
    plist_path = (
        Path.home() / "Library" / "LaunchAgents" / f"{label}.plist"
    )
    plist_path.parent.mkdir(parents=True, exist_ok=True)
    log_dir = DAILY_ROOT / ".logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    payload = {
        "Label": label,
        "ProgramArguments": [
            sys.executable,
            str(script_path),
            "--once-per-day",
        ],
        "WorkingDirectory": str(ROOT),
        "StartCalendarInterval": retry_times,
        "ProcessType": "Interactive",
        "StandardOutPath": str(log_dir / "daily-notes.out.log"),
        "StandardErrorPath": str(log_dir / "daily-notes.err.log"),
        "EnvironmentVariables": {
            "PATH": (
                f"{Path.home() / '.local' / 'bin'}:/usr/local/bin:"
                "/usr/bin:/bin:/usr/sbin:/sbin"
            ),
            "PYTHONUNBUFFERED": "1",
        },
    }
    plist_path.write_bytes(plistlib.dumps(payload))
    domain = f"gui/{os.getuid()}"
    subprocess.run(
        ["launchctl", "bootout", domain, str(plist_path)],
        capture_output=True,
    )
    result = subprocess.run(
        ["launchctl", "bootstrap", domain, str(plist_path)],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return plist_path


def main() -> None:
    parser = argparse.ArgumentParser(description="生成书画日评贴图并写入备忘录")
    parser.add_argument("--no-notes", action="store_true")
    parser.add_argument("--force-refresh", action="store_true")
    parser.add_argument("--install-schedule", action="store_true")
    parser.add_argument("--once-per-day", action="store_true")
    parser.add_argument("--run-time", default="08:00")
    args = parser.parse_args()

    script_path = Path(__file__).resolve()
    if args.install_schedule:
        plist = install_schedule(script_path, args.run_time)
        print(f"scheduled: {plist}")
        return

    generated_at = collector.now_cn()
    day_dir = DAILY_ROOT / generated_at.strftime("%Y-%m-%d")
    completion_marker = day_dir / ".complete"
    if args.once_per_day and completion_marker.exists():
        print(f"already completed for {generated_at.strftime('%Y-%m-%d')}")
        return

    bootstrap_history()
    if args.force_refresh:
        snapshot = collector.collect_snapshot(force=True)
    else:
        snapshot = collector.collect_snapshot(force=False)
    excluded_ids, excluded_titles, excluded_urls = recent_exclusions(generated_at)
    events = choose_events(
        snapshot,
        excluded_ids=excluded_ids,
        excluded_titles=excluded_titles,
        excluded_urls=excluded_urls,
    )
    if len(events) < 3:
        raise RuntimeError("今日可用的书画事件不足三条")
    title, lead = headline_for(events)
    image_path = render_editorial(
        generated_at,
        events,
        day_dir / "01-editorial.png",
    )
    metadata = {
        "generated_at": collector.iso(generated_at),
        "title": title.replace("\n", ""),
        "lead": lead,
        "image_title": "今日书画新闻",
        "events": [
            {
                "id": event["id"],
                "title": event["title"],
                "comment": editorial_comment(event),
                "sources": event.get("sources", []),
            }
            for event in events
        ],
        "image": str(image_path),
    }
    collector.write_json(day_dir / "editorial.json", metadata)
    print(f"image: {image_path}")
    if not args.no_notes:
        note_prefix = f"{generated_at.month}月{generated_at.day}日书画"
        note_name = f"{note_prefix}新闻"
        note_id = write_note(
            note_name,
            note_prefix,
            note_html(events),
            image_path,
        )
        print(f"note: {note_id}")
        print(f"folder: 书画贴图日更 / {note_name}")
        record_history(generated_at, events)
        if args.once_per_day:
            completion_marker.write_text(
                collector.iso(collector.now_cn()),
                encoding="utf-8",
            )


if __name__ == "__main__":
    main()
