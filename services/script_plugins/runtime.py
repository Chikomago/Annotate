"""Run a registered Python script with its own verified, pure-Python wheels."""
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from urllib.error import URLError
from urllib.request import urlopen

WHEEL_URL = (
    'https://files.pythonhosted.org/packages/40/44/'
    '4a5f08c96eb108af5cb50b41f76142f0afa346dfa99d5296fe7202a11854/'
    'tabulate-0.9.0-py3-none-any.whl'
)
WHEEL_SHA256 = '024ca478df22e9340661486f85298cff5f6dcdba14f3813e8830015b9ed1948f'


MAX_INPUT = 2 * 1024 * 1024
MAX_OUTPUT = 8 * 1024 * 1024
_wheel_lock = threading.Lock()
def csv_dependency(data_root):
    path = data_root / 'script-plugins' / 'csv-markdown' / 'dependencies' / 'tabulate-0.9.0-py3-none-any.whl'
    with _wheel_lock:
        if path.is_file() and path.stat().st_size <= 128_000 and sha256(path.read_bytes()).hexdigest() == WHEEL_SHA256:
            return path, False
        try:
            with urlopen(WHEEL_URL, timeout=15) as response:
                wheel = response.read(128_001)
        except (URLError, OSError) as error:
            raise RuntimeError('无法下载 tabulate，请检查网络后重新运行') from error
        if len(wheel) > 128_000 or sha256(wheel).hexdigest() != WHEEL_SHA256:
            raise RuntimeError('tabulate 安装包校验失败，请重新运行')
        path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(wheel)
        try:
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)
        return path, True


_SCRIPT_ENTRY = """
import pathlib
import sys

code_path, input_path, output_path, wheel = sys.argv[1:]
if wheel:
    sys.path.insert(0, wheel)

def output(value):
    if isinstance(value, str):
        data = value.encode("utf-8")
    elif isinstance(value, (bytes, bytearray, memoryview)):
        data = bytes(value)
    else:
        raise TypeError("output() 需要接收字符串或字节")
    if len(data) > 8 * 1024 * 1024:
        raise ValueError("输出文件超过 8 MB")
    pathlib.Path(output_path).write_bytes(data)

scope = {
    "__name__": "__main__",
    "input": pathlib.Path(input_path).read_bytes(),
    "output": output,
}
source = pathlib.Path(code_path).read_text(encoding="utf-8")
exec(compile(source, "<Anno 脚本>", "exec"), scope)
"""


def run_python(code, contents, data_root, dependency=''):
    interpreter = os.environ.get('ANNOTATE_SCRIPT_PYTHON')
    if not interpreter:
        if getattr(sys, 'frozen', False) or '__compiled__' in globals():
            raise RuntimeError('当前 Anno 版本没有可独立调用的 Python 解释器')
        interpreter = sys.executable
    if dependency not in ('', 'tabulate'):
        raise ValueError('请选择受支持的 Python 依赖')
    wheel, installed = csv_dependency(data_root) if dependency else (None, False)
    with tempfile.TemporaryDirectory(prefix='anno-script-') as directory:
        root = Path(directory)
        source, snapshot, destination = root / 'script.py', root / 'input.txt', root / 'output.txt'
        source.write_text(code, encoding='utf-8')
        snapshot.write_bytes(contents)
        log_path = root / 'log.txt'
        env = {key: value for key, value in os.environ.items() if key in
               ('PATH', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'LANG')}
        try:
            with log_path.open('wb') as log:
                result = subprocess.run(
                    [interpreter, '-I', '-S', '-X', 'utf8', '-c', _SCRIPT_ENTRY, str(source),
                     str(snapshot), str(destination), str(wheel) if wheel else ''],
                    cwd=directory, env=env, stdout=log, stderr=subprocess.STDOUT,
                    timeout=20, check=False,
                )
        except subprocess.TimeoutExpired as error:
            raise RuntimeError('Python 脚本运行超过 20 秒，已停止') from error
        with log_path.open('rb') as log:
            output_log = log.read(24_000).decode('utf-8', errors='replace').strip()
        if result.returncode:
            raise ValueError(output_log or f'Python 退出，退出码 {result.returncode}')
        if not destination.is_file():
            raise ValueError('请调用 output(字符串) 写出结果')
        if destination.stat().st_size > MAX_OUTPUT:
            raise ValueError('输出文件超过 8 MB')
        return destination.read_bytes(), output_log, installed
