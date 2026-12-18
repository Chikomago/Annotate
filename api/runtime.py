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


@bp.post("/appearance")
def save_appearance():
    mode = (request.get_json(silent=True) or {}).get("mode")
    data_dir = os.environ.get("ANNOTATE_DATA_DIR")
    if mode not in ("light", "dark", "system") or not data_dir:
        return '', 204
    directory = Path(data_dir)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "appearance.txt").write_text(mode, encoding="utf-8")
    return '', 204


_exports = {}


def safe_export_name(filename):
    return re.sub(r'[\/:*?"<>|\x00-\x1f]', '_', (filename or '').replace(chr(92), '_')).strip(' .')


def copy_export_file(stream, directory, name):
    from itertools import count
    from shutil import copyfileobj

    directory.mkdir(parents=True, exist_ok=True)
    stem, suffix = Path(name).stem, Path(name).suffix
    for index in count():
        target = directory / (name if index == 0 else f"{stem} ({index}){suffix}")
        try:
            output = target.open('xb')
        except FileExistsError:
            continue
        try:
            with output:
                copyfileobj(stream, output)
        except OSError:
            target.unlink(missing_ok=True)
            raise
        return target


def register_export(target):
    from uuid import uuid4
    identifier = uuid4().hex
    _exports[identifier] = target
    return identifier


def save_export_file(stream, filename):
    name = safe_export_name(filename)
    if Path(name).suffix.lower() not in {'.docx', '.png', '.jpg'}:
        raise ValueError("不支持此导出格式")
    target = copy_export_file(stream, Path.home() / "Downloads", name)
    return {"id": register_export(target), "filename": target.name}


@bp.post("/delivery-exports")
def export_delivery_screenshots():
    from PIL import Image

    folders = {'project': '项目', 'task': '制版任务', 'standalone': '独立截图'}
    suffixes = {'PNG': '.png', 'JPEG': '.jpg', 'WEBP': '.webp', 'GIF': '.gif'}
    try:
        entries = json.loads(request.form.get('entries', '[]'))
        files = request.files.getlist('files')
        if not isinstance(entries, list) or not entries or len(entries) != len(files):
            return jsonify(error='请选择要导出的交付截图'), 400
        destination = Path.home() / 'Downloads' / '交付截图'
        prepared = []
        for entry, file in zip(entries, files):
            if not isinstance(entry, dict) or entry.get('type') not in folders:
                return jsonify(error='截图分类无效'), 400
            month = entry.get('month') or '未记录月份'
            if not isinstance(month, str) or (month != '未记录月份' and not re.fullmatch(r'\d{4}-(0[1-9]|1[0-2])', month)):
                return jsonify(error='截图月份无效'), 400
            name = entry.get('name')
            if not isinstance(name, str):
                return jsonify(error='截图名称无效'), 400
            with Image.open(file.stream) as image:
                suffix = suffixes.get(image.format)
            if not suffix:
                return jsonify(error='截图格式不受支持'), 400
            file.stream.seek(0)
            stem = (safe_export_name(name) or '未命名').encode('utf-8')[:200].decode('utf-8', 'ignore')
            prepared.append((file.stream, destination / folders[entry['type']] / month, stem + suffix))
    except (ValueError, OSError, Image.DecompressionBombError):
        return jsonify(error='无法读取截图，请检查图片格式'), 400

    written = []
    try:
        for stream, directory, name in prepared:
            written.append(copy_export_file(stream, directory, name))
    except OSError:
        for path in written:
            path.unlink(missing_ok=True)
        return jsonify(error='无法写入下载目录，请检查目录权限'), 500
    return jsonify(id=register_export(destination), count=len(written))


@bp.post("/exports")
def save_export():
    file = request.files.get("file")
    if not file:
        return jsonify(error="请选择要保存的导出文件"), 400
    try:
        return jsonify(save_export_file(file.stream, file.filename))
    except ValueError as error:
        return jsonify(error=str(error)), 400
    except OSError:
        return jsonify(error="无法写入下载目录，请检查目录权限"), 500


@bp.post("/exports/<identifier>/<action>")
def open_export(identifier, action):
    import subprocess
    import sys
    target = _exports.get(identifier)
    if target is None or not target.exists() or action not in {'file', 'folder'}:
        return jsonify(error="找不到导出文件"), 404
    if action == 'folder' and target.is_file():
        target = target.parent
    if action == 'file' and not target.is_file():
        return jsonify(error="找不到导出文件"), 404
    try:
        if sys.platform == 'win32':
            os.startfile(target)
        else:
            command = 'open' if sys.platform == 'darwin' else 'xdg-open'
            subprocess.run([command, str(target)], check=True, timeout=10, capture_output=True)
    except (OSError, subprocess.SubprocessError):
        return jsonify(error="无法打开导出文件，请检查系统默认打开方式"), 500
    return '', 204


def storage_categories():
    from api.workspace import root
    directory = root()
    records = directory / 'records'
    rich = directory / 'rich-images'
    screenshots = set()
    for filename in ('projects.json', 'businessProjectsV1.json', 'deliveryScreenshotsV1.json'):
        try:
            data = json.loads((records / filename).read_text(encoding='utf-8'))
            values = data.values() if isinstance(data, dict) else data if isinstance(data, list) else []
            for item in values:
                if isinstance(item, dict):
                    for identifier in item.get('deliveryScreenshots', []):
                        if isinstance(identifier, str) and re.fullmatch(r'rich_[A-Za-z0-9_-]+', identifier):
                            screenshots.add(rich / identifier)
        except (OSError, ValueError, TypeError):
            pass

    def files(path):
        if path.is_symlink():
            return []
        if path.is_file():
            return [path]
        return [item for item in path.rglob('*') if item.is_file() and not item.is_symlink()] if path.is_dir() else []

    rich_files = set(files(rich))
    record_files = set(files(records))
    project_records = {path for path in record_files if path.stem in ('projects','businessProjectsV1','businessProjectLabelsV1')}
    history = {path for path in record_files if path.stem.startswith('project_history_')}
    knowledge_records = {path for path in record_files if path.stem == 'businessContentV1'}
    todo_records = {path for path in record_files if path.stem == 'businessTodosV1'}
    categories = [
        ('delivery','交付截图',rich,screenshots & rich_files),
        ('images','制版原图',directory/'images',files(directory/'images')),
        ('scenes','深绘画布和历史版本',directory/'scenes',files(directory/'scenes')),
        ('legacy','PIM 图像存储',directory/'legacy-images',files(directory/'legacy-images')),
        ('annotations','制版历史记录',records,history),
        ('projects','项目及制版资料',records,project_records),
        ('knowledge','资料库文档和话术',directory/'knowledge',files(directory/'knowledge') + list(knowledge_records)),
        ('rich','其他富文本图片',rich,rich_files-screenshots),
        ('todos','待办',records,todo_records),
        ('vault','密码本',directory/'vault',files(directory/'vault') + files(directory/'vault-enclave-key-v1')),
        ('templates','Word 模板',directory,files(directory/'pim-template.docx')),
        ('plugins','插件数据',directory/'ddas-plus',files(directory/'ddas-plus')),
        ('library','资料库文件',directory/'library',files(directory/'library')),
        ('exports','旧导出缓存',directory/'exports',files(directory/'exports')),
        ('preferences','便签及其他设置',records,record_files-project_records-history-knowledge_records-todo_records),
    ]
    return directory, categories, files


@bp.get('/storage')
def storage_usage():
    directory, categories, files = storage_categories()
    seen = set()
    values = []
    def count(paths):
        size = total = 0
        for path in paths:
            if path in seen:
                continue
            seen.add(path)
            try:
                size += path.stat().st_size
                total += 1
            except OSError:
                pass
        return size,total
    for key,label,path,paths in categories:
        size,total = count(paths)
        values.append(dict(key=key,label=label,bytes=size,count=total,path=str(path)))
    other_size,other_count = count(files(directory))
    if other_count:
        values.append(dict(key='other',label='其他本地数据',bytes=other_size,count=other_count,path=str(directory)))
    log_path = os.environ.get('ANNOTATE_LOG_FILE')
    if log_path:
        log = Path(log_path)
        size,total = count(files(log))
        values.append(dict(key='logs',label='运行日志',bytes=size,count=total,path=str(log.parent)))
    return jsonify(path=str(directory), items=values, total=sum(item['bytes'] for item in values))


@bp.post('/storage/open')
def open_storage_directory():
    import subprocess
    import sys
    directory, categories, _ = storage_categories()
    key = (request.get_json(silent=True) or {}).get('key')
    locations = {name:path for name,_,path,_ in categories}
    locations.update(root=directory, other=directory)
    if os.environ.get('ANNOTATE_LOG_FILE'):
        locations['logs'] = Path(os.environ['ANNOTATE_LOG_FILE']).parent
    if not isinstance(key,str) or key not in locations:
        return jsonify(error='存储分类无效'), 400
    target = locations[key]
    if not target.is_dir():
        target = target.parent
    try:
        if sys.platform == 'win32':
            os.startfile(target)
        else:
            subprocess.Popen(['open' if sys.platform == 'darwin' else 'xdg-open', str(target)])
    except OSError:
        return jsonify(error='无法打开存储目录'), 500
    return '', 204
