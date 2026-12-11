"""Filesystem-backed library. Browser storage holds no uploaded file bytes."""
import json
import os
import shutil
import sys
import tempfile
import threading
from pathlib import Path, PurePosixPath


_migration_lock = threading.Lock()


def managed_root():
    data = os.environ.get('ANNOTATE_DATA_DIR')
    return (Path(data) / 'library').resolve() if data else None


def configured_root():
    managed = managed_root()
    if managed is None:
        return read_config().get('root', '')
    with _migration_lock:
        config = read_config()
        previous = config.get('root')
        if previous == str(managed):
            managed.mkdir(parents=True, exist_ok=True)
            return str(managed)

        if previous:
            source = Path(previous).resolve()
            if not source.is_dir():
                raise ValueError('原文件库目录不可访问，请连接该目录后重试')
            if managed.is_relative_to(source) or source.is_relative_to(managed):
                raise ValueError('原文件库与 Anno 数据目录重叠，无法自动复制')
            if managed.exists():
                raise ValueError('Anno 文件库已存在，请先检查其中的文件')
            managed.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(dir=managed.parent, prefix='.library-') as staging:
                target = Path(staging) / 'library'
                shutil.copytree(source, target, ignore=lambda folder, names: [
                    name for name in names if (Path(folder) / name).is_symlink()
                ])
                config['root'] = str(managed)
                target.rename(managed)
                try:
                    write_config(config)
                except OSError:
                    managed.rename(target)
                    raise
        else:
            managed.mkdir(parents=True, exist_ok=True)
            config['root'] = str(managed)
            write_config(config)
        return str(managed)


def config_path():
    override = os.environ.get('ANNOTATE_FILE_LIBRARY_CONFIG')
    if not override and managed_root() is not None:
        return managed_root().parent / 'file-library.json'
    if override:
        return Path(override)
    if sys.platform == 'darwin':
        base = Path.home() / 'Library' / 'Application Support' / 'Annotate'
    elif sys.platform == 'win32':
        base = Path(os.environ.get('APPDATA', str(Path.home()))) / 'Annotate'
    else:
        base = Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local' / 'share'))) / 'Annotate'
    return base / 'file-library.json'


def read_config():
    try:
        value = json.loads(config_path().read_text(encoding='utf-8'))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def write_config(value):
    target = config_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=target.parent, prefix='.files-', delete=False) as output:
            temporary = Path(output.name)
            json.dump(value, output, ensure_ascii=False)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, target)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def root_path():
    configured = configured_root()
    if not configured:
        raise ValueError('请先选择文件库目录')
    root = Path(configured)
    if not root.is_dir():
        raise ValueError('文件库目录无法访问，请重新选择')
    return root.resolve()


def set_root(path):
    if managed_root() is not None:
        raise ValueError('文件库保存在 Anno 数据目录中')
    root = Path(path).expanduser()
    if not root.is_absolute() or not root.is_dir():
        raise ValueError('请选择已有的本机文件夹')
    config = read_config()
    chosen = str(root.resolve())
    previous = config.get('root')
    by_root = config.setdefault('associationsByRoot', {})
    if previous:
        by_root[previous] = config.get('associations', {})
    config['root'] = chosen
    config['associations'] = by_root.get(chosen, {})
    write_config(config)
    return config['root']


def valid_name(name):
    if not isinstance(name, str) or not name or name in ('.', '..') or name != name.strip():
        raise ValueError('请输入有效名称')
    if any(char in name for char in ('/', '\\', '\0')) or any(ord(char) < 32 for char in name):
        raise ValueError('名称不能包含路径分隔符或控制字符')
    if sys.platform == 'win32' and any(char in name for char in '<>:"|?*'):
        raise ValueError('名称包含 Windows 不支持的字符')
    return name


def resolve_path(relative=''):
    if not isinstance(relative, str):
        raise ValueError('无效路径')
    root = root_path()
    if relative in ('', '.'):
        return root
    path = PurePosixPath(relative)
    if path.is_absolute() or any(part in ('', '.', '..') for part in relative.split('/')):
        raise ValueError('无效路径')
    target = root
    for part in path.parts:
        valid_name(part)
        target = target / part
        if target.is_symlink():
            raise ValueError('不能操作符号链接')
    if not target.resolve().is_relative_to(root):
        raise ValueError('路径不在文件库目录内')
    return target


def relative_path(path):
    return path.relative_to(root_path()).as_posix()


def associations():
    return read_config().get('associations', {})


def list_items(parent=''):
    directory = resolve_path(parent)
    if not directory.is_dir():
        raise ValueError('文件夹不存在')
    linked = associations()
    items = []
    for path in directory.iterdir():
        if path.is_symlink():
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        relative = relative_path(path)
        items.append({
            'name': path.name, 'path': relative, 'folder': path.is_dir(),
            'size': None if path.is_dir() else stat.st_size,
            'modified': stat.st_mtime, 'projectId': linked.get(relative, '')
        })
    items.sort(key=lambda item: (not item['folder'], item['name'].casefold()))
    return items


def linked_items(project_id):
    linked = associations()
    items = []
    for relative, value in linked.items():
        if value != project_id:
            continue
        try:
            target = resolve_path(relative)
            if target.exists():
                stat = target.stat()
                items.append({
                    'name': target.name, 'path': relative, 'folder': target.is_dir(),
                    'size': None if target.is_dir() else stat.st_size,
                    'modified': stat.st_mtime, 'projectId': project_id
                })
        except (OSError, ValueError):
            continue
    return sorted(items, key=lambda item: item['name'].casefold())


def create_folder(parent, name):
    directory = resolve_path(parent)
    if not directory.is_dir():
        raise ValueError('目标文件夹不存在')
    target = directory / valid_name(name)
    if target.exists():
        raise FileExistsError('同一文件夹已有同名文件或文件夹')
    target.mkdir()
    return relative_path(target)


def upload_file(parent, upload):
    directory = resolve_path(parent)
    if not directory.is_dir():
        raise ValueError('目标文件夹不存在')
    target = directory / valid_name(upload.filename)
    if target.exists():
        raise FileExistsError('同一文件夹已有同名文件或文件夹')
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, prefix='.upload-', delete=False) as output:
            temporary = Path(output.name)
            shutil.copyfileobj(upload.stream, output)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, target)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()
    return relative_path(target)


def _remap_links(old, new=None):
    config = read_config()
    current = config.get('associations', {})
    remapped = {}
    for key, project_id in current.items():
        if key == old or key.startswith(old + '/'):
            if new is not None:
                remapped[new + key[len(old):]] = project_id
        else:
            remapped[key] = project_id
    config['associations'] = remapped
    write_config(config)


def move_item(relative, destination, name=None):
    source = resolve_path(relative)
    if source == root_path() or not source.exists():
        raise ValueError('文件或文件夹不存在')
    folder = resolve_path(destination)
    if not folder.is_dir():
        raise ValueError('目标文件夹不存在')
    if source.is_dir() and (folder == source or source in folder.parents):
        raise ValueError('不能移动到自身或子文件夹')
    target = folder / valid_name(name if name is not None else source.name)
    if target == source:
        return relative
    if target.exists():
        raise FileExistsError('目标文件夹已有同名文件或文件夹')
    source.rename(target)
    old, new = relative_path(source), relative_path(target)
    _remap_links(old, new)
    return new


def delete_item(relative):
    target = resolve_path(relative)
    if target == root_path() or not target.exists():
        raise ValueError('文件或文件夹不存在')
    old = relative_path(target)
    if target.is_dir():
        shutil.rmtree(target)
    else:
        target.unlink()
    _remap_links(old)


def set_association(relative, project_id):
    target = resolve_path(relative)
    if not target.exists():
        raise ValueError('文件或文件夹不存在')
    config = read_config()
    linked = config.setdefault('associations', {})
    key = relative_path(target)
    if project_id:
        linked[key] = project_id
    else:
        linked.pop(key, None)
    write_config(config)
