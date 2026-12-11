"""Writable storage for DDAS PLUS within Anno."""
import os
import sys
from pathlib import Path


def app_data_dir():
    if configured := os.environ.get('ANNOTATE_DATA_DIR'):
        return Path(configured) / 'ddas-plus'
    if sys.platform == 'darwin':
        return Path.home() / 'Library/Application Support/Annotate/ddas-plus'
    if sys.platform == 'win32':
        return Path(os.environ.get('APPDATA', str(Path.home() / 'AppData/Roaming'))) / 'Annotate/ddas-plus'
    return Path(os.environ.get('XDG_DATA_HOME', str(Path.home() / '.local/share'))) / 'annotate/ddas-plus'
