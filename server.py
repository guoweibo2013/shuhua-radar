#!/usr/bin/env python3
"""Local web server for the Shuhua Radar dashboard."""

from __future__ import annotations

import argparse
import json
import mimetypes
import threading
import time
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import collector


ROOT = Path(__file__).resolve().parent
REFRESH_LOCK = threading.Lock()
REFRESH_STATE = {"running": False, "started_at": "", "last_error": ""}


def refresh_in_background(force: bool = True) -> bool:
    if not REFRESH_LOCK.acquire(blocking=False):
        return False

    def work() -> None:
        REFRESH_STATE["running"] = True
        REFRESH_STATE["started_at"] = collector.iso(collector.now_cn())
        REFRESH_STATE["last_error"] = ""
        try:
            collector.collect_snapshot(force=force)
        except Exception as exc:
            REFRESH_STATE["last_error"] = f"{type(exc).__name__}: {exc}"
        finally:
            REFRESH_STATE["running"] = False
            REFRESH_LOCK.release()

    threading.Thread(target=work, daemon=True, name="radar-refresh").start()
    return True


class Handler(SimpleHTTPRequestHandler):
    server_version = "ShuhuaRadar/1.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path == "/api/news":
            self.send_json(collector.collect_snapshot(force=False))
            return
        if path == "/api/health":
            snapshot = collector.read_json(collector.DATA_FILE, {})
            self.send_json(
                {
                    "ok": True,
                    "refresh": REFRESH_STATE,
                    "snapshot": {
                        "generated_at": snapshot.get("generated_at"),
                        "stats": snapshot.get("stats", {}),
                    },
                }
            )
            return
        if path.startswith("/api/card/"):
            remainder = path.removeprefix("/api/card/")
            event_id, _, filename = remainder.partition(".")
            style = filename.removesuffix(".png")
            try:
                image_path = collector.ensure_card(event_id, style)
            except KeyError:
                self.send_error(HTTPStatus.NOT_FOUND, "Event not found")
                return
            except Exception as exc:
                self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR, str(exc))
                return
            self.send_file(image_path, "image/png")
            return
        if path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/refresh":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        started = refresh_in_background(force=True)
        self.send_json(
            {
                "accepted": started,
                "message": "刷新已开始" if started else "已有刷新任务正在运行",
                "refresh": REFRESH_STATE,
            },
            status=HTTPStatus.ACCEPTED,
        )

    def send_json(self, payload: dict, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, path: Path, content_type: str) -> None:
        body = path.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt: str, *args) -> None:
        message = fmt % args
        print(f"[radar] {self.address_string()} {message}")


def background_refresh(stop: threading.Event) -> None:
    time.sleep(2)
    while not stop.wait(collector.REFRESH_SECONDS):
        refresh_in_background(force=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="书画热点雷达")
    parser.add_argument("--host", default="127.0.0.1", help="监听地址")
    parser.add_argument("--port", type=int, default=8765, help="监听端口")
    parser.add_argument("--open", action="store_true", help="启动后打开浏览器")
    parser.add_argument("--no-refresh", action="store_true", help="关闭后台自动刷新")
    args = parser.parse_args()

    if not collector.DATA_FILE.exists():
        print("[radar] 首次启动，正在抓取公开来源…")
        collector.collect_snapshot(force=True)

    stop = threading.Event()
    if not args.no_refresh:
        threading.Thread(
            target=background_refresh,
            args=(stop,),
            daemon=True,
            name="radar-auto-refresh",
        ).start()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    url = f"http://{args.host}:{args.port}"
    print(f"[radar] 书画热点雷达已启动：{url}")
    if args.open:
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        stop.set()
        server.server_close()


if __name__ == "__main__":
    main()
