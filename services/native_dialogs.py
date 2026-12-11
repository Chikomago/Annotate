"""Native file selection for Anno workbenches."""
from enum import Enum
import json
import os
import subprocess
import sys
import threading


class FileDialog(Enum):
    OPEN = 'open'
    SAVE = 'save'
    FOLDER = 'folder'
    SOURCES = 'sources'


_MAC_DIALOG = r"""
ObjC.import('AppKit');
function run(argv) {
    const config = JSON.parse(argv[0]);
    const save = config.mode === 'save';
    const panel = save ? $.NSSavePanel.savePanel : $.NSOpenPanel.openPanel;
    if (!save) {
        panel.canChooseFiles = config.mode !== 'folder';
        panel.canChooseDirectories = ['folder','sources'].includes(config.mode) || config.app;
        panel.allowsMultipleSelection = config.multiple;
    } else {
        panel.nameFieldStringValue = $(config.filename);
    }
    if (config.directory) panel.directoryURL = $.NSURL.fileURLWithPath($(config.directory));
    if (config.extensions.length) panel.allowedFileTypes = $(config.extensions);
    $.NSApplication.sharedApplication.activateIgnoringOtherApps(true);
    if (panel.runModal !== 1) return '[]';
    const urls = save ? [panel.URL] : ObjC.unwrap(panel.URLs);
    return JSON.stringify(urls.map(url => ObjC.unwrap(url.path)));
}
"""

_WINDOWS_DIALOG = r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$c = ConvertFrom-Json $env:ANNO_NATIVE_DIALOG
if ($c.mode -eq 'folder') {
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    if ($dialog.ShowDialog() -eq 'OK') {
        ConvertTo-Json -InputObject @($dialog.SelectedPath) -Compress
    }
} else {
    if ($c.mode -eq 'save') {
        $dialog = New-Object System.Windows.Forms.SaveFileDialog
        $dialog.FileName = $c.filename
    } else {
        $dialog = New-Object System.Windows.Forms.OpenFileDialog
        $dialog.Multiselect = $c.multiple
    }
    $dialog.InitialDirectory = $c.directory
    if ($c.extensions.Count -gt 0) {
        $patterns = ($c.extensions | ForEach-Object { "*.$_" }) -join ';'
        $dialog.Filter = "支持的文件|$patterns"
    }
    if ($dialog.ShowDialog() -eq 'OK') {
        ConvertTo-Json -InputObject @($dialog.FileNames) -Compress
    }
}
"""


class NativeDialogs:
    def __init__(self):
        self._lock = threading.Lock()

    def create_file_dialog(self, mode, *, allow_multiple=False, file_types=(),
                           directory='', save_filename='', app=False):
        extensions = [pattern[2:] for label in file_types
                      for pattern in label.rsplit('(', 1)[-1].rstrip(')').split(';')
                      if pattern.startswith('*.')]
        config = json.dumps({
            'mode': mode.value, 'multiple': allow_multiple, 'directory': directory,
            'filename': save_filename, 'extensions': extensions, 'app': app,
        })
        with self._lock:
            if sys.platform == 'darwin':
                try:
                    result = subprocess.run(
                        ['osascript', '-l', 'JavaScript', '-e', _MAC_DIALOG, config],
                        capture_output=True, text=True, encoding='utf-8', check=True, timeout=120,
                    )
                except subprocess.TimeoutExpired as error:
                    raise ValueError('文件选择超时，请重新打开选择器') from error
                return json.loads(result.stdout)
            if sys.platform == 'win32':
                result = subprocess.run(
                    ['powershell', '-NoProfile', '-STA', '-Command', _WINDOWS_DIALOG],
                    env={**os.environ, 'ANNO_NATIVE_DIALOG': config},
                    capture_output=True, text=True, encoding='utf-8', check=True,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                )
                return json.loads(result.stdout or '[]')
            command = ['zenity', '--file-selection', '--separator=\n']
            if mode == FileDialog.FOLDER:
                command.append('--directory')
            if mode == FileDialog.SAVE:
                command.extend(['--save', '--confirm-overwrite'])
            if directory or save_filename:
                command.append('--filename=' + os.path.join(directory, save_filename))
            if allow_multiple:
                command.append('--multiple')
            if extensions:
                command.append('--file-filter=' + ' '.join('*.' + ext for ext in extensions))
            result = subprocess.run(command, capture_output=True, text=True, encoding='utf-8')
            if result.returncode == 1:
                return []
            result.check_returncode()
            return result.stdout.splitlines()
