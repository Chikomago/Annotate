"""Local desktop runtime information for the browser UI."""

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

from flask import Blueprint, jsonify, request


bp = Blueprint("runtime", __name__)
ANSI_COLOR = re.compile(r"\x1b\[[0-9;]*m")


@bp.before_request
def allow_local_page_only():
    host = request.host.split(":", 1)[0].lower()
    origin = request.headers.get("Origin", "")
    if host not in {"127.0.0.1", "localhost"}:
        return jsonify(error="仅支持本机访问"), 403
    if origin and origin != f"{request.scheme}://{request.host}":
        return jsonify(error="仅支持从 Annotate 页面访问"), 403
    if request.headers.get("Sec-Fetch-Site") == "cross-site":
        return jsonify(error="仅支持从 Annotate 页面访问"), 403


@bp.get("/log")
def get_log():
    log_path = os.environ.get("ANNOTATE_LOG_FILE")
    if not log_path:
        return jsonify(available=False, lines=[])
    try:
        with Path(log_path).open("rb") as source:
            source.seek(0, 2)
            source.seek(max(0, source.tell() - 131072))
            data = source.read().decode("utf-8", errors="replace")
        return jsonify(available=True, lines=ANSI_COLOR.sub("", data).splitlines()[-200:])
    except OSError:
        return jsonify(available=False, lines=[])


@bp.get("/update/status")
def update_status():
    available = bool(os.environ.get("ANNOTATE_BRIDGE_PORT") and os.environ.get("ANNOTATE_BRIDGE_TOKEN"))
    return jsonify(available=available, installAvailable=available and os.environ.get("ANNOTATE_UPDATE_INSTALL") != "0")


@bp.get("/update/history")
def update_history():
    assets = os.environ.get("ANNOTATE_ASSET_DIR")
    root = Path(assets) if assets else Path(__file__).resolve().parents[1]
    try:
        return jsonify(notes=(root / "CHANGELOG.md").read_text(encoding="utf-8"))
    except OSError:
        return jsonify(error="当前版本的更新记录无法读取"), 404


def call_updater(action, data=b""):
    port = os.environ.get("ANNOTATE_BRIDGE_PORT")
    token = os.environ.get("ANNOTATE_BRIDGE_TOKEN")
    if not port or not token:
        return jsonify(error="当前服务未连接桌面更新器，请从 Annotate 应用启动"), 503
    try:
        port = int(port)
        if not 1 <= port <= 65535:
            raise ValueError("port out of range")
        bridge_request = urllib.request.Request(
            f"http://127.0.0.1:{port}/{action}",
            data=data,
            headers={"X-Annotate-Token": token},
            method="POST",
        )
        with urllib.request.urlopen(bridge_request, timeout=600 if action == "install" else 30) as response:
            return jsonify(json.load(response))
    except urllib.error.HTTPError as error:
        try:
            message = json.load(error).get("error")
        except (ValueError, OSError):
            message = "更新器没有返回详细原因"
        return jsonify(error=message), error.code
    except (OSError, ValueError) as error:
        return jsonify(error=f"无法连接桌面更新器：{error}"), 503


@bp.post("/update/check")
def check_update():
    payload = request.get_json(silent=True) if request.is_json else {}
    prefix = payload.get("mirror", "") if isinstance(payload, dict) else None
    if not isinstance(prefix, str):
        return jsonify(error="请输入有效的镜像前缀"), 400
    try:
        encoded = prefix.encode("utf-8")
    except UnicodeError:
        return jsonify(error="请输入有效的镜像前缀"), 400
    if len(encoded) > 2048:
        return jsonify(error="镜像前缀太长"), 400
    return call_updater("check", encoded)


@bp.post("/update/install")
def install_update():
    return call_updater("install")


@bp.get("/update/progress")
def update_progress():
    return call_updater("progress")


@bp.post("/update/restart")
def restart_after_update():
    return call_updater("restart")


@bp.post("/update/cancel")
def cancel_update():
    return call_updater("cancel")
