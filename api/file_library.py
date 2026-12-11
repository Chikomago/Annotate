"""Local disk file library API."""
import subprocess
import sys
from urllib.parse import urlparse
from flask import Blueprint, jsonify, request, send_file
from services import file_library_store as store

bp = Blueprint('file_library', __name__)


@bp.before_request
def only_local_page():
    origin = request.headers.get('Origin')
    if origin:
        parsed = urlparse(origin)
        if parsed.hostname not in ('127.0.0.1', 'localhost'):
            return jsonify({'message': '请从本地应用页面操作文件库'}), 403


def respond(action):
    try:
        return action()
    except FileExistsError as error:
        return jsonify({'message': str(error)}), 409
    except ValueError as error:
        return jsonify({'message': str(error)}), 400
    except OSError:
        return jsonify({'message': '文件操作失败，请检查目录权限和可用空间'}), 500


@bp.get('/config')
def config():
    return respond(lambda: jsonify(root=store.configured_root(), managed=store.managed_root() is not None))


def native_folder_dialog():
    if sys.platform == 'darwin':
        result = subprocess.run(['osascript', '-e', 'POSIX path of (choose folder with prompt "选择文件库目录")'], capture_output=True, text=True)
    elif sys.platform == 'win32':
        script = ('Add-Type -AssemblyName System.Windows.Forms; '
                  '$d = New-Object System.Windows.Forms.FolderBrowserDialog; '
                  '$d.Description = "选择文件库目录"; '
                  'if ($d.ShowDialog() -eq "OK") { Write-Output $d.SelectedPath }')
        result = subprocess.run(['powershell', '-NoProfile', '-Command', script], capture_output=True, text=True)
    else:
        result = subprocess.run(['zenity', '--file-selection', '--directory', '--title=选择文件库目录'], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else ''


@bp.post('/choose-directory')
def choose_directory():
    if store.managed_root() is not None:
        return respond(lambda: jsonify(root=store.configured_root(), managed=True))
    try:
        selected = native_folder_dialog()
    except OSError:
        return jsonify({'message': '无法打开文件夹选择器，请检查系统权限'}), 501
    if not selected:
        return jsonify({'cancelled': True})
    return respond(lambda: jsonify({'root': store.set_root(selected)}))


@bp.get('/items')
def items():
    return respond(lambda: jsonify({'items': store.list_items(request.args.get('path', ''))}))


@bp.get('/linked')
def linked():
    return respond(lambda: jsonify({'items': store.linked_items(request.args.get('projectId', ''))}))


@bp.post('/folders')
def create_folder():
    data = request.get_json(silent=True) or {}
    return respond(lambda: jsonify({'path': store.create_folder(data.get('parent', ''), data.get('name', ''))}))


@bp.post('/upload')
def upload():
    file = request.files.get('file')
    if not file:
        return jsonify({'message': '请选择文件'}), 400
    return respond(lambda: jsonify({'path': store.upload_file(request.form.get('parent', ''), file)}))


@bp.post('/move')
def move():
    data = request.get_json(silent=True) or {}
    return respond(lambda: jsonify({'path': store.move_item(data.get('path', ''), data.get('destination', ''), data.get('name'))}))


@bp.delete('/items')
def delete():
    return respond(lambda: (store.delete_item(request.args.get('path', '')), jsonify({'ok': True}))[1])


@bp.post('/associate')
def associate():
    data = request.get_json(silent=True) or {}
    return respond(lambda: (store.set_association(data.get('path', ''), data.get('projectId', '')), jsonify({'ok': True}))[1])


@bp.get('/download')
def download():
    def send():
        target = store.resolve_path(request.args.get('path', ''))
        if not target.is_file():
            raise ValueError('文件不存在')
        return send_file(target, as_attachment=True, download_name=target.name)
    return respond(send)
