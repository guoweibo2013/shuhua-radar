#!/usr/bin/env python3
"""Build a static GitHub Pages snapshot of Shuhua Radar."""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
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


def load_source_config() -> Path:
    config_path = Path(
        os.environ.get("SHUHUA_RADAR_SOURCE_ENV", ROOT / ".art-sources.env")
    ).expanduser()
    if not config_path.exists():
        return config_path
    for raw_line in config_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].strip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value
    return config_path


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


def fetch_json(url: str, headers: dict | None = None, timeout: int = 8) -> dict:
    data, _ = collector.fetch_bytes(url, timeout=timeout)
    return json.loads(data.decode("utf-8", errors="replace"))


def met_artwork(query: str, index: int) -> dict | None:
    offset = (index * 3) % 24
    url = (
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
    payload = fetch_json(url)
    for object_id in payload.get("objectIDs", [])[:6]:
        item = fetch_json(
            "https://collectionapi.metmuseum.org/"
            f"public/collection/v1/objects/{object_id}"
        )
        image_url = item.get("primaryImageSmall") or item.get("primaryImage")
        if item.get("isPublicDomain") and image_url:
            return {
                "image_url": image_url,
                "source": "大都会艺术博物馆",
                "license": "Public Domain",
                "title": item.get("title") or "开放馆藏作品",
                "creator": item.get("artistDisplayName") or item.get("culture") or "",
                "date": item.get("objectDate") or "",
                "page": item.get("objectURL") or "",
            }
    return None


def cleveland_artwork(query: str, index: int) -> dict | None:
    url = (
        "https://openaccess-api.clevelandart.org/api/artworks/?"
        + urllib.parse.urlencode(
            {"q": query, "cc0": 1, "skip": index % 20, "limit": 5}
        )
    )
    payload = fetch_json(url)
    for item in payload.get("data", []):
        image_url = item.get("images", {}).get("web", {}).get("url")
        if image_url:
            return {
                "image_url": image_url,
                "source": "克利夫兰艺术博物馆",
                "license": "CC0",
                "title": item.get("title") or "开放馆藏作品",
                "creator": item.get("creators", [{}])[0].get("description", "")
                if item.get("creators")
                else "",
                "date": item.get("creation_date") or "",
                "page": item.get("url") or "",
            }
    return None


def smithsonian_artwork(query: str, index: int) -> dict | None:
    api_key = os.environ.get("SMITHSONIAN_API_KEY", "DEMO_KEY")
    url = (
        "https://api.si.edu/openaccess/api/v1.0/search?"
        + urllib.parse.urlencode(
            {
                "api_key": api_key,
                "q": f"{query} AND online_media_type:Images",
                "rows": 6,
                "start": index % 6,
            }
        )
    )
    payload = fetch_json(url)
    for item in payload.get("response", {}).get("rows", []):
        detail = item.get("content", {}).get("descriptiveNonRepeating", {})
        media = detail.get("online_media", {}).get("media", [])
        for image in media:
            image_url = image.get("content") or image.get("thumbnail")
            if image_url and image.get("usage", {}).get("access") == "CC0":
                return {
                    "image_url": image_url,
                    "source": detail.get("data_source") or "史密森尼学会",
                    "license": "CC0",
                    "title": detail.get("title", {}).get("content")
                    or item.get("title")
                    or "开放馆藏作品",
                    "creator": "",
                    "date": "",
                    "page": detail.get("record_link") or item.get("url") or "",
                }
    return None


def aic_artwork(query: str, index: int) -> dict | None:
    url = (
        "https://api.artic.edu/api/v1/artworks/search?"
        + urllib.parse.urlencode(
            {
                "q": query,
                "limit": 8,
                "page": 1 + index % 3,
                "fields": "id,title,image_id,is_public_domain,artist_display,date_display",
            }
        )
    )
    data, _ = collector.fetch_bytes(url, timeout=10)
    payload = json.loads(data.decode("utf-8", errors="replace"))
    for item in payload.get("data", []):
        if item.get("is_public_domain") and item.get("image_id"):
            return {
                "image_url": (
                    "https://www.artic.edu/iiif/2/"
                    f"{item['image_id']}/full/843,/0/default.jpg"
                ),
                "source": "芝加哥艺术博物馆",
                "license": "CC0",
                "title": item.get("title") or "开放馆藏作品",
                "creator": item.get("artist_display") or "",
                "date": item.get("date_display") or "",
                "page": f"https://www.artic.edu/artworks/{item['id']}",
            }
    return None


def harvard_artwork(query: str, index: int) -> dict | None:
    api_key = os.environ.get("HARVARD_ART_MUSEUMS_API_KEY", "")
    if not api_key:
        return None
    url = (
        "https://api.harvardartmuseums.org/object?"
        + urllib.parse.urlencode(
            {
                "apikey": api_key,
                "q": query,
                "hasimage": 1,
                "size": 8,
                "page": 1 + index % 3,
            }
        )
    )
    payload = fetch_json(url)
    for item in payload.get("records", []):
        if item.get("primaryimageurl") and item.get("copyright") in (None, "", "Public Domain"):
            return {
                "image_url": item["primaryimageurl"],
                "source": "哈佛艺术博物馆",
                "license": item.get("copyright") or "Public Domain",
                "title": item.get("title") or "开放馆藏作品",
                "creator": item.get("people", [{}])[0].get("name", "")
                if item.get("people")
                else "",
                "date": item.get("dated") or "",
                "page": item.get("url") or "",
            }
    return None


def wikimedia_artwork(query: str, index: int) -> dict | None:
    url = (
        "https://commons.wikimedia.org/w/api.php?"
        + urllib.parse.urlencode(
            {
                "action": "query",
                "generator": "search",
                "gsrsearch": query,
                "gsrnamespace": 6,
                "gsrlimit": 8,
                "gsroffset": index % 8,
                "prop": "imageinfo",
                "iiprop": "url|extmetadata",
                "iiurlwidth": 1200,
                "format": "json",
            }
        )
    )
    payload = fetch_json(url)
    pages = payload.get("query", {}).get("pages", {}).values()
    allowed = ("public domain", "cc0", "cc by", "cc by-sa")
    for page in pages:
        info = (page.get("imageinfo") or [{}])[0]
        metadata = info.get("extmetadata", {})
        license_name = metadata.get("LicenseShortName", {}).get("value", "")
        if info.get("thumburl") and any(word in license_name.lower() for word in allowed):
            return {
                "image_url": info["thumburl"],
                "source": "Wikimedia Commons",
                "license": license_name,
                "title": metadata.get("ObjectName", {}).get("value")
                or page.get("title", "").removeprefix("File:"),
                "creator": metadata.get("Artist", {}).get("value", ""),
                "date": metadata.get("DateTimeOriginal", {}).get("value", ""),
                "page": info.get("descriptionurl") or "",
            }
    return None


def internet_archive_artwork(query: str, index: int) -> dict | None:
    search_url = (
        "https://archive.org/advancedsearch.php?"
        + urllib.parse.urlencode(
            {
                "q": (
                    f"title:({query}) AND mediatype:image "
                    "AND licenseurl:*publicdomain*"
                ),
                "fl[]": ["identifier", "title", "licenseurl"],
                "rows": 4,
                "page": 1 + index % 2,
                "output": "json",
            }
        )
    )
    payload = fetch_json(search_url)
    for item in payload.get("response", {}).get("docs", []):
        identifier = item.get("identifier")
        if not identifier:
            continue
        metadata = fetch_json(f"https://archive.org/metadata/{identifier}")
        for file in metadata.get("files", []):
            name = file.get("name", "")
            if name.lower().endswith((".jpg", ".jpeg", ".png")):
                return {
                    "image_url": f"https://archive.org/download/{identifier}/{urllib.parse.quote(name)}",
                    "source": "Internet Archive",
                    "license": "Public Domain",
                    "title": item.get("title") or "公共领域图像",
                    "creator": "",
                    "date": "",
                    "page": f"https://archive.org/details/{identifier}",
                }
    return None


def loc_artwork(query: str, index: int) -> dict | None:
    url = (
        "https://www.loc.gov/search/?"
        + urllib.parse.urlencode(
            {
                "q": query,
                "fa": "online-format:image",
                "fo": "json",
                "c": 6,
                "sp": 1 + index % 2,
            }
        )
    )
    payload = fetch_json(url, timeout=10)
    for item in payload.get("results", []):
        image_value = item.get("image_url")
        image_url = (
            image_value[0]
            if isinstance(image_value, list) and image_value
            else image_value if isinstance(image_value, str) else None
        )
        if image_url:
            return {
                "image_url": image_url,
                "source": "美国国会图书馆",
                "license": "No Known Copyright Restrictions",
                "title": item.get("title") or "公共领域图像",
                "creator": item.get("contributor", [""])[0]
                if item.get("contributor")
                else "",
                "date": item.get("date") or "",
                "page": item.get("id") or "",
            }
    return None


ARTWORK_PROVIDERS = (
    ("met", met_artwork),
    ("cleveland", cleveland_artwork),
    ("smithsonian", smithsonian_artwork),
    ("aic", aic_artwork),
    ("harvard", harvard_artwork),
    ("wikimedia", wikimedia_artwork),
    ("internet_archive", internet_archive_artwork),
    ("loc", loc_artwork),
)


def active_artwork_providers():
    providers = list(ARTWORK_PROVIDERS[:3])
    if os.environ.get("ENABLE_AIC_ART") == "true":
        providers.append(ARTWORK_PROVIDERS[3])
    if os.environ.get("HARVARD_ART_MUSEUMS_API_KEY"):
        providers.append(ARTWORK_PROVIDERS[4])
    if os.environ.get("ENABLE_ADDITIONAL_ART_PROVIDERS") == "true":
        providers.extend(ARTWORK_PROVIDERS[5:])
    return providers


def fetch_artwork(event: dict, index: int, artwork_dir: Path) -> None:
    query = artwork_query(event)
    providers = active_artwork_providers()
    primary = index % len(providers)
    provider_order = [providers[primary]]
    fallback = providers[0] if providers[primary][0] != "met" else providers[1]
    if fallback != providers[primary]:
        provider_order.append(fallback)
    seen_names = set()
    for _, provider in provider_order:
        if provider.__name__ in seen_names:
            continue
        seen_names.add(provider.__name__)
        try:
            result = provider(query, index)
            if not result:
                continue
            image_data, content_type = collector.fetch_bytes(
                result["image_url"], timeout=12
            )
            suffix = ".png" if "png" in content_type.lower() else ".jpg"
            filename = f"{event['id']}{suffix}"
            artwork_dir.mkdir(parents=True, exist_ok=True)
            (artwork_dir / filename).write_bytes(image_data)
            event["artwork"] = {
                "local_image": f"artworks/{filename}",
                "remote_image": result["image_url"],
                "source": result["source"],
                "license": result["license"],
                "title": result["title"],
                "creator": result["creator"],
                "date": result["date"],
                "page": result["page"],
            }
            return
        except Exception:
            continue
    return


def build(output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)

    print("[static] 抓取公开书画资讯…")
    snapshot = collector.collect_snapshot(force=True)
    artwork_dir = output / "artworks"
    all_studio_events = snapshot.get("events", [])[:24]
    events = all_studio_events[:12]
    print("[static] 匹配开放馆藏素材…")
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = [
            pool.submit(fetch_artwork, event, index, artwork_dir)
            for index, event in enumerate(events)
        ]
        for future in concurrent.futures.as_completed(futures):
            future.result()
    fallback_artworks = [
        event["artwork"] for event in all_studio_events if event.get("artwork")
    ]
    for index, event in enumerate(all_studio_events):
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
    artwork_count = sum(1 for event in all_studio_events if event.get("artwork"))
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
    load_source_config()
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default=str(ROOT / "dist"))
    args = parser.parse_args()
    build(Path(args.output).resolve())


if __name__ == "__main__":
    main()
