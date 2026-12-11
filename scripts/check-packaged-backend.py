"""Smoke-test the compiled server and its bundled script interpreter before packaging."""
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path


def main():
    resources = Path(sys.argv[1]).resolve()
    assets = resources / 'app'
    windows = sys.platform == 'win32'
    backend = resources / 'backend' / ('anno-backend.exe' if windows else 'anno-backend')
    interpreter = resources / ('python/python.exe' if windows else 'python/bin/python3')
    for path in (assets / 'app.py', assets / 'api', assets / 'models', assets / 'services'):
        if path.exists():
            raise RuntimeError(f'Application source was staged: {path}')
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'

    def request(path, payload=None, marker=None):
        body = json.dumps(payload).encode() if payload is not None else None
        headers = {'Origin': origin, 'Content-Type': 'application/json'}
        if marker:
            headers[marker] = '1'
        with urllib.request.urlopen(urllib.request.Request(origin + path, data=body, headers=headers), timeout=5) as response:
            return response.read()

    with tempfile.TemporaryDirectory(prefix='anno-backend-smoke-') as folder:
        data = Path(folder)
        log = data / 'backend.log'
        environment = dict(os.environ, ANNOTATE_ASSET_DIR=str(assets), ANNOTATE_DATA_DIR=folder,
                           ANNOTATE_SCRIPT_PYTHON=str(interpreter), ANNOTATE_PORT=str(port),
                           ANNOTATE_NO_AUTO_OPEN='1', PYTHONIOENCODING='utf-8', PYTHONUTF8='1')
        with log.open('wb') as stream:
            child = subprocess.Popen([backend], cwd=assets, env=environment, stdout=stream, stderr=subprocess.STDOUT)
            try:
                for _ in range(60):
                    if child.poll() is not None:
                        raise RuntimeError('Compiled backend exited before becoming ready')
                    try:
                        request('/api/health')
                        break
                    except urllib.error.URLError:
                        time.sleep(.5)
                else:
                    raise RuntimeError('Compiled backend did not become ready')
                assert b'js/app.js' in request('/')
                assert b'AppAnnotation' in request('/js/app/annotation.js')
                assert request('/api/script-plugins/worker')
                assert 'available' in json.loads(request('/api/runtime/update/status'))
                preview = request('/api/workspace/knowledge/preview', {'body': '**smoke**'}, 'X-Anno-Workspace')
                assert b'<strong>smoke</strong>' in preview
                source, target = data / 'input.txt', data / 'output.txt'
                source.write_text('Anno', encoding='utf-8')
                tool = 'python-workbench'
                def script(action, **payload):
                    return json.loads(request(f'/api/script-plugins/{action}', {'tool': tool, **payload}, 'X-Anno-Script'))

                selected_input = script('register-path', kind='input', path=str(source))['token']
                selected_output = script('register-path', kind='output', path=str(target))['token']
                script('run', language='python', input=selected_input, output=selected_output, code='output(input)')
                assert target.read_bytes() == b'Anno'
            except Exception:
                print(log.read_text(encoding='utf-8', errors='replace')[-12000:])
                raise
            finally:
                if child.poll() is None:
                    child.terminate()
                    try:
                        child.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        child.kill()
                        child.wait()
    print('Compiled backend, static assets, update endpoint and Python workbench passed.')


if __name__ == '__main__':
    main()
