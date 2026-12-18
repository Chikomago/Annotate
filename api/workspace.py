"""On-disk storage for Anno's workbench records and annotation assets."""
import io
import json
import os
import shutil
import threading
import re
import tempfile
from pathlib import Path

from flask import Blueprint, jsonify, request, send_file

bp = Blueprint('workspace', __name__)
KEY = re.compile(
    r'(projects|businessProjectsV1|businessProjectLabelsV1|businessContentV1|deliveryScreenshotsV1|businessTodosV1|scriptWorkbenchV1|scriptWorkbenchJsV1|scriptWorkbenchPythonV1|sidebarNavigationOrderV1'
    r'|quickTexts|hotkeys|settings|autoSave|imageQuality|project_history_[A-Za-z0-9_-]+|sticky_note_[a-f0-9-]{36})'
)
ASSET = re.compile(r'(project_|rich_)[A-Za-z0-9_-]+')
_asset_lock = threading.Lock()


def root():
    return Path(os.environ.get('ANNOTATE_DATA_DIR') or Path(__file__).resolve().parents[1] / 'data')


@bp.before_request
def local_only():
    if (request.host.split(':', 1)[0] not in ('localhost', '127.0.0.1')
            or request.headers.get('Origin', request.host_url.rstrip('/')) != request.host_url.rstrip('/')
            or request.headers.get('Sec-Fetch-Site') not in (None, 'same-origin')
            or request.headers.get('X-Anno-Workspace') != '1'):
        return jsonify(message='请从 Anno 打开工作区'), 403


def write_file(target, source):
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as stream:
            temporary = Path(stream.name)
            shutil.copyfileobj(source, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, target)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


@bp.get('/records')
def records():
    folder = root() / 'records'
    result = {}
    for file in folder.glob('*.json'):
        if KEY.fullmatch(file.stem):
            result[file.stem] = file.read_text(encoding='utf-8')
    return jsonify(result)


@bp.route('/records/<key>', methods=['PUT', 'DELETE'])
def record(key):
    if not KEY.fullmatch(key):
        return '', 404
    target = root() / 'records' / (key + '.json')
    if request.method == 'DELETE':
        target.unlink(missing_ok=True)
    else:
        content = request.get_data()
        try:
            json.loads(content)
        except (ValueError, UnicodeError):
            return '', 400
        write_file(target, io.BytesIO(content))
    return '', 204


@bp.route('/assets/<kind>/<key>', methods=['GET', 'PUT', 'DELETE'])
def asset(kind, key):
    mime_types = {'scenes': 'application/json', 'legacy-images': 'text/plain',
                  'rich-images': 'application/octet-stream'}
    if kind not in mime_types or not ASSET.fullmatch(key):
        return '', 404
    target = root() / kind / key
    if request.method == 'GET':
        if not target.is_file():
            return '', 404
        return send_file(target, mimetype=mime_types[kind], conditional=False, max_age=0)
    with _asset_lock:
        if request.method == 'DELETE':
            target.unlink(missing_ok=True)
        elif request.headers.get('If-None-Match') != '*' or not target.exists():
            write_file(target, request.stream)
    return '', 204
