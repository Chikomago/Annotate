"""Ephemeral, user-approved local browser fill requests. Passwords stay encrypted in transit."""
import re
import secrets
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit
from flask import Blueprint, jsonify, request
from api.runtime import allow_local_page_only

bp = Blueprint('vault_browser', __name__)
EXTENSION_ORIGIN = 'chrome-extension://nepgjhalbkihoplobceglbhknjnallki'
_lock = threading.Lock()
_request_changed = threading.Condition(_lock)
_catalog = []
_requests = {}
TTL = 180


def _reply(**data):
    response = jsonify(data)
    response.headers['Cache-Control'] = 'no-store'
    return response


@bp.before_request
def authorize():
    host = request.host.split(':', 1)[0].lower()
    origin = request.headers.get('Origin', '')
    if host not in ('localhost', '127.0.0.1'):
        return jsonify(error='仅支持本机连接'), 403
    if request.endpoint in {'vault_browser.accounts', 'vault_browser.request_fill', 'vault_browser.result', 'vault_browser.unlock_submit'}:
        if origin == EXTENSION_ORIGIN and request.method == 'OPTIONS':
            return None
        if origin != EXTENSION_ORIGIN or request.headers.get('X-Anno-Extension') != '1':
            return jsonify(error='请通过 Anno Chrome 扩展访问'), 403
        return None
    return allow_local_page_only()


@bp.after_request
def extension_cors(response):
    if request.headers.get('Origin') == EXTENSION_ORIGIN and request.endpoint in {
        'vault_browser.accounts', 'vault_browser.request_fill', 'vault_browser.result', 'vault_browser.unlock_submit'
    }:
        response.headers['Access-Control-Allow-Origin'] = EXTENSION_ORIGIN
        response.headers['Access-Control-Allow-Headers'] = 'Content-Type, X-Anno-Extension'
        response.headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS'
        response.headers['Vary'] = 'Origin'
    response.headers['Cache-Control'] = 'no-store'
    return response


def _prune():
    now = time.monotonic()
    for identifier in [identifier for identifier, record in _requests.items() if now >= record['expires']]:
        del _requests[identifier]


@bp.post('/catalog')
def catalog():
    values = (request.get_json(silent=True) or {}).get('accounts')
    if not isinstance(values, list) or len(values) > 10000:
        return jsonify(error='账号目录无效'), 400
    accounts = []
    for item in values:
        if not isinstance(item, dict) or not isinstance(item.get('account'), str) or not isinstance(item.get('id'), str):
            return jsonify(error='账号目录无效'), 400
        if item.get('system') not in ('pim','deep'):
            return jsonify(error='账号分类无效'), 400
        accounts.append({field:item[field] for field in ('id','account','system')})
    with _lock:
        _catalog[:] = accounts
        _prune()
    return _reply(ok=True)


@bp.post('/accounts')
def accounts():
    with _lock:
        return _reply(accounts=list(_catalog))


@bp.post('/request')
def request_fill():
    data = request.get_json(silent=True) or {}
    public = data.get('publicKey')
    site = data.get('site', '')
    if not isinstance(site, str) or len(site) > 2000:
        return jsonify(error='网页地址无效'), 400
    try:
        parsed = urlsplit(site)
        if parsed.scheme not in ('http','https') or not parsed.hostname or parsed.username or parsed.password or parsed.path not in ('','/') or parsed.query or parsed.fragment:
            raise ValueError()
    except ValueError:
        return jsonify(error='网页地址无效'), 400
    if not isinstance(public, dict) or public.get('kty') != 'RSA' or public.get('e') != 'AQAB' or not isinstance(public.get('n'), str) or not re.fullmatch(r'[A-Za-z0-9_-]{342}', public['n']):
        return jsonify(error='传输密钥无效'), 400
    with _lock:
        _prune()
        if len(_requests) >= 20:
            return jsonify(error='请求太多，请稍后再试'), 429
        account = next((entry for entry in _catalog if entry['id'] == data.get('accountId')), None)
        if not account:
            return jsonify(error='账号已变更，请重新选择'), 404
        identifier, token = secrets.token_urlsafe(24), secrets.token_urlsafe(32)
        _requests[identifier] = dict(accountId=account['id'], account=account['account'], site=site,
                                     publicKey={key:public[key] for key in ('kty','n','e')},
                                     token=token, expires=time.monotonic()+TTL, status='pending')
        _request_changed.notify_all()
    return _reply(id=identifier, token=token)


@bp.post('/pending')
def pending():
    data = request.get_json(silent=True) or {}
    unlocked = data.get('unlocked') is True
    with _request_changed:
        _prune()
        if data.get('wait') is True:
            def actionable():
                _prune()
                return any(record['status'] == 'pending' and (
                    unlocked or not record.get('challenge') or record.get('unlock')
                ) for record in _requests.values())
            _request_changed.wait_for(actionable, timeout=10)
        _prune()
        requests = [dict(id=identifier, **{field:record[field] for field in ('accountId','account','site','publicKey')}, challenge=record.get('challenge'), unlock=record.pop('unlock', None))
                    for identifier, record in _requests.items() if record['status'] == 'pending']
        return _reply(requests=requests)


@bp.post('/unlock-challenge')
def unlock_challenge():
    data = request.get_json(silent=True) or {}
    identifier = data.get('id')
    if not isinstance(identifier, str):
        return jsonify(error='请求无效'), 400
    with _lock:
        _prune()
        record = _requests.get(identifier)
        if not record or record['status'] != 'pending':
            return jsonify(error='请求已失效'), 404
        challenge = data.get('challenge')
        if challenge:
            record['challenge'] = challenge
        elif data.get('error'):
            record['unlockError'] = data['error']
            record['unlockBusy'] = False
        return _reply(ok=True)


@bp.post('/unlock-submit')
def unlock_submit():
    data = request.get_json(silent=True) or {}
    identifier, token = data.get('id'), data.get('token')
    if not isinstance(identifier, str) or not isinstance(token, str):
        return jsonify(error='请求无效'), 400
    method = data.get('method')
    packet = data.get('packet')
    with _lock:
        _prune()
        record = _requests.get(identifier)
        if not record or not secrets.compare_digest(token, record['token']) or record['status'] != 'pending':
            return jsonify(error='请求已失效'), 404
        challenge = record.get('challenge') or {}
        if record.get('unlockBusy') or record.get('attempts', 0) >= 5:
            return jsonify(error='验证次数过多或正在验证，请重新选择账号'), 429
        if method == 'touch' and challenge.get('touch'):
            unlock = {'method':'touch'}
        elif method == 'password' and challenge.get('publicKey') and isinstance(packet, dict) and all(
            isinstance(packet.get(field), str) and len(packet[field]) < 10000 and re.fullmatch(r'[A-Za-z0-9+/]+=*', packet[field])
            for field in ('key','iv','data')
        ):
            unlock = {'method':'password', 'packet':packet}
        else:
            return jsonify(error='解锁请求无效'), 400
        record['unlockBusy'] = True
        record['attempts'] = record.get('attempts', 0) + 1
        record.pop('unlockError', None)
        record['unlock'] = unlock
        _request_changed.notify_all()
    return _reply(ok=True)


@bp.post('/approve')
def approve():
    data = request.get_json(silent=True) or {}
    identifier = data.get('id')
    if not isinstance(identifier, str):
        return jsonify(error='请求无效'), 400
    approved = data.get('approved') is True
    if approved:
        packet = data.get('packet')
        if not isinstance(packet, dict) or not all(isinstance(packet.get(field), str) and re.fullmatch(r'[A-Za-z0-9+/]+=*', packet[field]) and len(packet[field]) < 100000 for field in ('key','iv','data')):
            return jsonify(error='填充数据无效'), 400
    with _lock:
        _prune()
        record = _requests.get(identifier)
        if not record or record['status'] != 'pending':
            return jsonify(error='请求已失效'), 404
        record['status'] = 'approved' if approved else 'denied'
        if approved:
            record['packet'] = {field:packet[field] for field in ('key','iv','data')}
    return _reply(ok=True)


@bp.post('/result')
def result():
    data = request.get_json(silent=True) or {}
    identifier, token = data.get('id'), data.get('token')
    if not isinstance(identifier, str) or not isinstance(token, str):
        return jsonify(error='请求无效'), 400
    with _lock:
        _prune()
        record = _requests.get(identifier)
        if not record or not secrets.compare_digest(token, record['token']):
            return jsonify(error='请求已失效'), 404
        status = record['status']
        if status == 'pending':
            return _reply(status=status, challenge=record.get('challenge'), error=record.get('unlockError'))
        del _requests[identifier]
        return _reply(status=status, packet=record.get('packet'))


@bp.post('/extension-download')
def extension_download():
    import io
    import os
    import zipfile
    from api.runtime import copy_export_file, register_export

    root = Path(os.environ.get('ANNOTATE_ASSET_DIR') or Path(__file__).resolve().parents[1])
    folder = root / 'assets' / 'chrome-extension'
    if not (folder / 'manifest.json').is_file():
        return jsonify(error='扩展资源不存在'), 404
    try:
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zipped:
            for item in sorted(folder.rglob('*')):
                if item.is_file() and not item.is_symlink() and not any(part.startswith('.') for part in item.relative_to(folder).parts):
                    zipped.write(item, item.relative_to(folder))
        archive.seek(0)
        target = copy_export_file(archive, Path.home() / 'Downloads', 'Anno-Chrome-Extension.zip')
    except OSError:
        return jsonify(error='无法保存扩展 ZIP，请检查下载目录权限'), 500
    return _reply(path=str(target), id=register_export(target))


@bp.post('/extension-open')
def extension_open():
    import os
    import subprocess
    import sys
    from shutil import which

    url = 'chrome://extensions/'
    try:
        if sys.platform == 'darwin':
            subprocess.run(['open', '-a', 'Google Chrome', url], check=True, capture_output=True)
        elif sys.platform == 'win32':
            subprocess.Popen(['cmd', '/c', 'start', '', 'chrome', url])
        else:
            chrome = which('google-chrome') or which('chromium') or which('chromium-browser')
            if not chrome:
                raise FileNotFoundError()
            subprocess.Popen([chrome, url])
    except (OSError, subprocess.CalledProcessError):
        return jsonify(error='无法打开 Chrome，请在 Chrome 地址栏输入 chrome://extensions/'), 500
    return _reply(ok=True)


def _envelope_path():
    import os
    return Path(os.environ.get('ANNOTATE_DATA_DIR') or Path(__file__).resolve().parents[1] / 'data') / 'vault' / 'password-vault.json'


@bp.route('/envelope', methods=['GET','POST'])
def envelope():
    import json
    from api.workspace import write_file
    from io import BytesIO
    path = _envelope_path()
    with _lock:
        try:
            current = path.read_text(encoding='utf-8') if path.is_file() else None
            if request.method == 'GET':
                return _reply(value=current)
            payload = request.get_json(silent=True) or {}
            if payload.get('previous') != current:
                return jsonify(error='密码本已变更，请重新打开'), 409
            value = payload.get('value')
            if value is None:
                path.unlink(missing_ok=True)
                return _reply(value=None)
            if not isinstance(value, str) or len(value) > 20_000_000:
                return jsonify(error='密码本格式无效'), 400
            parsed = json.loads(value)
            if not isinstance(parsed, dict) or parsed.get('version') not in (1,2) or not isinstance(parsed.get('data'), str):
                return jsonify(error='密码本格式无效'), 400
            write_file(path,BytesIO(value.encode('utf-8')))
            return _reply(value=value)
        except (OSError,ValueError,UnicodeError):
            return jsonify(error='无法读写本地密码本'), 500
