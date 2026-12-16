"""Assemble the Tauri resource directory without local project data."""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--python-home', type=Path, required=True)
    parser.add_argument('--compile-backend', action='store_true')
    parser.add_argument('--output', type=Path, default=ROOT / 'src-tauri' / 'resources')
    args = parser.parse_args()

    resources = args.output
    if resources.exists():
        shutil.rmtree(resources)
    resources.mkdir(parents=True)
    shutil.copytree(args.python_home, resources / 'python', symlinks=True)
    app = resources / 'app'
    app.mkdir()
    shutil.copy2(ROOT / 'index.html', app)
    shutil.copy2(ROOT / 'CHANGELOG.md', app)
    directories = ('js', 'css', 'assets') if args.compile_backend else ('api', 'services', 'models', 'js', 'css', 'assets')
    if not args.compile_backend:
        shutil.copy2(ROOT / 'app.py', app)
    for dirname in directories:
        shutil.copytree(ROOT / dirname, app / dirname,
                        ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '.DS_Store', '*.bak'))
    if args.compile_backend:
        with tempfile.TemporaryDirectory(prefix='anno-nuitka-') as build_dir:
            filename = 'anno-backend.exe' if sys.platform == 'win32' else 'anno-backend'
            command = [
                sys.executable, '-m', 'nuitka', '--mode=standalone', '--assume-yes-for-downloads',
                f'--output-dir={build_dir}', f'--output-filename={filename}',
                '--include-package=api', '--include-package=models', '--include-package=services',
                '--include-package-data=docx', '--include-package-data=DrissionPage',
                '--python-flag=unbuffered',
            ]
            if sys.platform == 'win32':
                command.append('--msvc=latest')
            subprocess.run([*command, str(ROOT / 'app.py')], cwd=ROOT, check=True)
            compiled = Path(build_dir) / 'app.dist'
            if not (compiled / filename).is_file():
                raise FileNotFoundError(f'Nuitka did not produce {filename}')
            shutil.copytree(compiled, resources / 'backend')
    data = app / 'data'
    data.mkdir()
    (data / 'statistics.json').write_text(json.dumps({'records': []}), encoding='utf-8')
    (data / 'users').mkdir()


if __name__ == '__main__':
    main()
