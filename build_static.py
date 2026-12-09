#!/usr/bin/env python3
"""Build a static GitHub Pages snapshot of Shuhua Radar."""

from __future__ import annotations

import argparse
import shutil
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

    print("[static] 抓取公开书画资讯…")
    snapshot = collector.collect_snapshot(force=True)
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
