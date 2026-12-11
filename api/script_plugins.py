"""Path selection and file IO for registered Anno script plugins."""
import base64
import errno
import json
import os
import re
from pathlib import Path
from secrets import token_hex
import subprocess
import tempfile

from flask import Blueprint, jsonify, request, send_file
from itsdangerous import BadData, URLSafeTimedSerializer

from api.workspace import root as workspace_root
from services.native_dialogs import FileDialog, NativeDialogs
from services.script_plugins.runtime import MAX_INPUT, MAX_OUTPUT, run_python

bp = Blueprint('script_plugins', __name__)
_picker = NativeDialogs()
_paths = URLSafeTimedSerializer(token_hex(32), salt='anno-script-path')
_script_id = re.compile(r'[a-zA-Z0-9_-]{1,80}')
_asset_root = Path(os.environ.get('ANNOTATE_ASSET_DIR') or Path(__file__).resolve().parents[1])
_worker = _asset_root / 'js' / 'plugins' / 'script-worker.js'


@bp.get('/worker')
def worker():
    result = send_file(_worker, mimetype='text/javascript')
    result.headers['Content-Security-Policy'] = "default-src 'none'; script-src 'unsafe-eval'; connect-src 'none'"
    return result


@bp.before_request
def local_only():
    if request.endpoint == 'script_plugins.worker':
        return None
    origin = request.host_url.rstrip('/')
    if (request.host.split(':', 1)[0] not in ('localhost', '127.0.0.1')
            or request.headers.get('Origin') != origin
            or request.headers.get('Sec-Fetch-Site') not in (None, 'same-origin')
            or request.headers.get('X-Anno-Script') != '1'):
        return jsonify(message='请从 Anno 打开脚本插件'), 403


def payload():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get('tool'), str) or not _script_id.fullmatch(data['tool']):
        raise ValueError('请选择可用的脚本插件')
    return data


def selected_path(data, role, allowed_modes=None):
    try:
        tool, mode, name = _paths.loads(data.get(role, ''), max_age=8 * 3600)
        if tool == data['tool'] and mode in (allowed_modes or (role,)):
            return Path(name), mode
    except (BadData, TypeError, ValueError):
        pass
    raise ValueError('路径选择已失效，请重新选择输入或输出')


def response(handler):
    try:
        return jsonify(handler())
    except FileExistsError:
        return jsonify(message='目标文件已存在，请选择其他文件名'), 409
    except (ValueError, UnicodeError) as error:
        return jsonify(message=str(error)), 400
    except RuntimeError as error:
        return jsonify(message=str(error)), 502
    except (OSError, subprocess.SubprocessError):
        return jsonify(message='文件操作失败，请检查路径和权限'), 500


def _register_selected_path(data, selected):
    """Validate a path chosen by the client (native dialog) and mint its token."""
    kind = data.get('kind')
    if kind not in ('input', 'input-directory', 'output', 'directory'):
        raise ValueError('请选择输入或输出位置')
    if not isinstance(selected, str) or not selected.strip():
        return {'cancelled': True}
    path = Path(selected).expanduser()
    try:
        path = path.resolve(strict=False)
    except (OSError, RuntimeError):
        pass
    if not path.is_absolute():
        raise ValueError('请选择有效的本机路径')
    if kind == 'input' and not path.is_file():
        raise ValueError('找不到输入文件，请重新选择')
    if kind.endswith('directory') and not path.is_dir():
        raise ValueError('找不到目录，请重新选择')
    role = 'output-directory' if kind == 'directory' else kind
    return {'path': str(path), 'token': _paths.dumps((data['tool'], role, str(path)))}


@bp.post('/register-path')
def register_path():
    """Token minting for Tauri desktop, where the native dialog runs in the shell."""
    def action():
        data = payload()
        return _register_selected_path(data, data.get('path'))
    return response(action)


@bp.post('/pick')
def pick():
    def action():
        data = payload()
        kind = data.get('kind')
        if kind == 'input':
            mode, default = FileDialog.OPEN, ''
        elif kind == 'input-directory':
            mode, default = FileDialog.FOLDER, ''
        elif kind in ('output', 'directory'):
            source, _ = input_path(data)
            stem = (source.name if source.is_dir() else source.stem) + '-输出'
            mode = FileDialog.SAVE if kind == 'output' else FileDialog.FOLDER
            default = stem
        else:
            raise ValueError('请选择输入或输出位置')
        selected = _picker.create_file_dialog(mode, save_filename=default)
        if not selected:
            return {'cancelled': True}
        return _register_selected_path(data, selected[0])
    return response(action)


def input_path(data):
    return selected_path(data, 'input', ('input', 'input-directory'))


def snapshot_directory(source):
    if not source.is_dir():
        raise ValueError('找不到输入目录，请重新选择')
    entries = []
    size = 2
    visited = 0

    def raise_error(error):
        raise error

    for folder, directories, files in os.walk(source, onerror=raise_error):
        directories.sort()
        visited += len(directories) + len(files)
        if visited > 2000:
            raise ValueError('输入目录最多支持 2000 个文件和子目录')
        for name in sorted(files):
            file = Path(folder) / name
            if file.is_symlink() or not file.is_file():
                continue
            with file.open('rb') as stream:
                contents = stream.read(MAX_INPUT - size + 1)
            item = json.dumps({
                'path': file.relative_to(source).as_posix(),
                'data': base64.b64encode(contents).decode('ascii'),
            }, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            size += len(item) + bool(entries)
            if size > MAX_INPUT:
                raise ValueError('目录输入超过 2 MB，请缩小输入范围')
            entries.append(item)
    return b'[' + b','.join(entries) + b']'


def read_source(data):
    source, mode = input_path(data)
    if mode == 'input-directory':
        return source, snapshot_directory(source)
    if not source.is_file():
        raise ValueError('找不到输入文件，请重新选择')
    with source.open('rb') as stream:
        contents = stream.read(MAX_INPUT + 1)
    if len(contents) > MAX_INPUT:
        raise ValueError('输入文件超过 2 MB，请拆分后运行')
    return source, contents


def publish(destination, contents):
    if len(contents) > MAX_OUTPUT:
        raise ValueError('输出文件超过 8 MB，请拆分后运行')
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(contents)
    try:
        # Publish without replacing an existing file, including in a concurrent run.
        os.link(temporary, destination)
    except OSError as error:
        if error.errno != errno.EEXIST and os.name == 'nt':
            # Windows rename is atomic and refuses an existing destination.
            temporary.rename(destination)
        else:
            raise
    finally:
        temporary.unlink(missing_ok=True)


@bp.post('/read')
def read():
    def action():
        data = payload()
        _, contents = read_source(data)
        # Return raw bytes as base64 so scripts handle any file format.
        return {'data': base64.b64encode(contents).decode('ascii')}
    return response(action)


@bp.post('/run')
def run():
    def action():
        data = payload()
        destination, mode = selected_path(data, 'output', ('output', 'output-directory'))
        if mode == 'output' and destination.exists():
            raise FileExistsError
        language = data.get('language')
        if language == 'js':
            input_path(data)
            encoded = data.get('data')
            if not isinstance(encoded, str):
                raise ValueError('请调用 output() 写出结果')
            try:
                contents = base64.b64decode(encoded, validate=True)
            except (ValueError, base64.binascii.Error):
                raise ValueError('脚本输出的数据无效') from None
            log, installed = '', False
        elif language == 'python':
            code = data.get('code')
            if not isinstance(code, str) or not code.strip() or len(code) > 100_000:
                raise ValueError('请输入脚本，最多 100,000 字符')
            _, source_bytes = read_source(data)
            contents, log, installed = run_python(code, source_bytes, workspace_root(), data.get('dependency', ''))
        else:
            raise ValueError('请选择 JS 或 Python 脚本')
        if mode == 'output-directory':
            source, source_mode = input_path(data)
            stem = source.name if source_mode == 'input-directory' else source.stem
            for index in range(1000):
                suffix = f'-{index + 1}' if index else ''
                candidate = destination / f'{stem}-输出{suffix}'
                try:
                    publish(candidate, contents)
                except FileExistsError:
                    continue
                destination = candidate
                break
            else:
                raise RuntimeError('同名输出太多，请选择其他目录')
        else:
            publish(destination, contents)
        return {'path': str(destination), 'log': log, 'dependencyInstalled': installed}
    return response(action)
