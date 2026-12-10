#!/usr/bin/env python3
"""Build a static GitHub Pages snapshot of Shuhua Radar."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import re
import shutil
import urllib.parse
from pathlib import Path

import collector


ROOT = Path(__file__).resolve().parent
STATIC_FILES = (
    "index.html",
    "styles.css",
    "app.js",
    "favicon.svg",
    "manifest.webmanifest",
    "digest.md",
    "digest.xml",
)


def artwork_query(event: dict) -> str:
    text = f"{event.get('title', '')} {event.get('summary', '')}"
    mappings = (
        ("莫奈", "Claude Monet"),
        ("齐白石", "Qi Baishi"),
        ("张大千", "Zhang Daqian"),
        ("书法", "Chinese calligraphy"),
        ("花鸟", "Chinese bird and flower painting"),
        ("山水", "Chinese landscape painting"),
        ("玉", "Chinese jade"),
        ("兵马俑", "Chinese tomb figure"),
        ("瓷器", "Chinese ceramics"),
        ("人物画", "Chinese figure painting"),
    )
    for keyword, query in mappings:
        if keyword in text:
            return query
    return "Chinese painting"


def fetch_artwork(event: dict, index: int, artwork_dir: Path) -> None:
    query = artwork_query(event)
    offset = (index * 3) % 24
    search_url = (
        "https://collectionapi.metmuseum.org/public/collection/v1.1/search?"
        + urllib.parse.urlencode(
            {
                "hasImages": "true",
                "isPublicDomain": "true",
                "q": query,
                "offset": offset,
                "limit": 6,
            }
        )
    )
    try:
        data, _ = collector.fetch_bytes(search_url, timeout=15)
        payload = json.loads(data.decode("utf-8", errors="replace"))
        for object_id in payload.get("objectIDs", [])[:6]:
            try:
                object_data, _ = collector.fetch_bytes(
                    "https://collectionapi.metmuseum.org/"
                    f"public/collection/v1/objects/{object_id}",
                    timeout=15,
                )
                item = json.loads(object_data.decode("utf-8", errors="replace"))
                image_url = item.get("primaryImageSmall") or item.get("primaryImage")
                if not item.get("isPublicDomain") or not image_url:
                    continue
                image_data, content_type = collector.fetch_bytes(image_url, timeout=20)
                suffix = ".png" if "png" in content_type.lower() else ".jpg"
                filename = f"{event['id']}{suffix}"
                artwork_dir.mkdir(parents=True, exist_ok=True)
                (artwork_dir / filename).write_bytes(image_data)
                event["artwork"] = {
                    "local_image": f"artworks/{filename}",
                    "remote_image": image_url,
                    "source": "大都会艺术博物馆",
                    "license": "Public Domain",
                    "title": item.get("title") or "开放馆藏作品",
                    "creator": item.get("artistDisplayName")
                    or item.get("culture")
                    or "",
                    "date": item.get("objectDate") or "",
                    "page": item.get("objectURL") or "",
                }
                return
            except Exception:
                continue
    except Exception:
        return


def build(output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)

    print("[static] 抓取公开书画资讯…")
    snapshot = collector.collect_snapshot(force=True)
    artwork_dir = output / "artworks"
    events = snapshot.get("events", [])[:24]
    print("[static] 匹配开放馆藏素材…")
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [
            pool.submit(fetch_artwork, event, index, artwork_dir)
            for index, event in enumerate(events)
        ]
        for future in concurrent.futures.as_completed(futures):
            future.result()
    fallback_artworks = [
        event["artwork"] for event in events if event.get("artwork")
    ]
    for index, event in enumerate(events):
        if event.get("artwork") or not fallback_artworks:
            continue
        source = fallback_artworks[index % len(fallback_artworks)]
        source_path = output / source["local_image"]
        suffix = source_path.suffix or ".jpg"
        target_name = f"{event['id']}{suffix}"
        shutil.copy2(source_path, artwork_dir / target_name)
        event["artwork"] = {
            **source,
            "local_image": f"artworks/{target_name}",
        }
    artwork_count = sum(1 for event in events if event.get("artwork"))
    print(f"[static] 已嵌入 {artwork_count} 件开放馆藏素材")
    collector.write_json(output / "data.json", snapshot)

    for name in STATIC_FILES:
        shutil.copy2(ROOT / name, output / name)

    (output / ".nojekyll").write_text("", encoding="utf-8")
    print(
        f"[static] 已生成 {snapshot['stats']['events']} 个事件，"
        "贴图将在浏览器中实时生成"
    )
    print(f"[static] 输出目录：{output}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default=str(ROOT / "dist"))
    args = parser.parse_args()
    build(Path(args.output).resolve())


if __name__ == "__main__":
    main()
