#!/usr/bin/env python3
"""Build a static GitHub Pages snapshot of Shuhua Radar."""

from __future__ import annotations

import argparse
import shutil
import time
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


def build(output: Path) -> None:
    output.mkdir(parents=True, exist_ok=True)
    cards_dir = output / "cards"
    cards_dir.mkdir(parents=True, exist_ok=True)

    print("[static] 抓取公开书画资讯…")
    snapshot = collector.collect_snapshot(force=True)
    collector.write_json(output / "data.json", snapshot)

    for name in STATIC_FILES:
        shutil.copy2(ROOT / name, output / name)

    generated = 0
    started = time.time()
    for event in snapshot.get("events", []):
        for style in ("hot", "knowledge", "interaction"):
            collector.render_card(event, style, cards_dir / f"{event['id']}-{style}.png")
            generated += 1
    (output / ".nojekyll").write_text("", encoding="utf-8")
    print(
        f"[static] 已生成 {snapshot['stats']['events']} 个事件、{generated} 张贴图，"
        f"用时 {time.time() - started:.1f}s"
    )
    print(f"[static] 输出目录：{output}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", default=str(ROOT / "dist"))
    args = parser.parse_args()
    build(Path(args.output).resolve())


if __name__ == "__main__":
    main()
