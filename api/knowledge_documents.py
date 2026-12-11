"""Markdown documents stored alongside the workspace records."""
import hashlib
import io
import os
import re
import subprocess
import sys
import threading
from pathlib import Path

from flask import jsonify, request

from .workspace import bp, root, write_file

DOCUMENT_ID = re.compile(r'[A-Za-z0-9_-]{1,160}')
MAX_DOCUMENT_BYTES = 20 * 1024 * 1024
document_lock = threading.Lock()


def render_markdown(text):
    from markdown_it import MarkdownIt

    parser = MarkdownIt('commonmark', {'html': False}).enable(['table', 'strikethrough'])
    return parser.render(text)


def document_version(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


@bp.post('/knowledge/preview')
def preview_knowledge():
    data = request.get_json(silent=True)
    body = data.get('body') if isinstance(data, dict) else None
    if not isinstance(body, str):
        return jsonify(message='文档正文无效'), 400
    if len(body.encode('utf-8')) > MAX_DOCUMENT_BYTES:
        return jsonify(message='正文超过 20 MB，无法预览'), 413
    return jsonify(html=render_markdown(body))


@bp.route('/knowledge/<document_id>', methods=['POST', 'PUT', 'DELETE'])
def knowledge_document(document_id):
    if not DOCUMENT_ID.fullmatch(document_id):
        return jsonify(message='文档编号无效'), 400
    target = root() / 'knowledge' / f'{document_id}.md'
    data = request.get_json(silent=True) or {}
    try:
        with document_lock:
            if request.method == 'DELETE':
                target.unlink(missing_ok=True)
                return '', 204
            exists = target.is_file()
            if request.method == 'PUT':
                body = data.get('body')
                if not isinstance(body, str):
                    return jsonify(message='文档正文无效'), 400
                expected = data.get('version')
                if expected and (not exists or document_version(target.read_text(encoding='utf-8')) != expected):
                    return jsonify(message='文件已在外部修改，请重新打开后再保存'), 409
                write_file(target, io.BytesIO(body.encode('utf-8')))
                return '', 204
            if not exists:
                body = data.get('body')
                if not isinstance(body, str):
                    return jsonify(message='找不到 Markdown 文件'), 404
                write_file(target, io.BytesIO(body.encode('utf-8')))
            if data.get('initialize') is True:
                return '', 204
            if data.get('external') is True:
                if sys.platform == 'win32':
                    os.startfile(target)
                else:
                    command = 'open' if sys.platform == 'darwin' else 'xdg-open'
                    subprocess.run([command, str(target.resolve())], check=True, timeout=10, capture_output=True)
                return '', 204
            body = target.read_text(encoding='utf-8')
            return jsonify(body=body, html=render_markdown(body), version=document_version(body))
    except (OSError, UnicodeError, subprocess.SubprocessError):
        return jsonify(message='无法访问文档，请检查文件格式、数据目录或默认打开方式'), 500


def word_markdown(stream):
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    document = Document(stream)
    parts = []
    for block in document.element.body:
        if block.tag.endswith('}p'):
            paragraph = Paragraph(block, document)
            text = ''.join(
                ('**' if run.bold and run.text.strip() else '') +
                ('*' if run.italic and run.text.strip() else '') + run.text +
                ('*' if run.italic and run.text.strip() else '') +
                ('**' if run.bold and run.text.strip() else '')
                for run in paragraph.runs
            ) or paragraph.text
            style = paragraph.style.name
            heading = re.fullmatch(r'Heading ([1-6])', style)
            if heading:
                text = '#' * int(heading[1]) + ' ' + text
            elif style == 'Title':
                text = '# ' + text
            elif style.startswith('List Bullet'):
                text = '- ' + text
            elif style.startswith('List Number'):
                text = '1. ' + text
            if text.strip():
                parts.append(text)
        elif block.tag.endswith('}tbl'):
            rows = [[cell.text.replace('|', r'\|').replace('\n', ' ') for cell in row.cells]
                    for row in Table(block, document).rows]
            if rows and rows[0]:
                rows.insert(1, ['---'] * len(rows[0]))
                parts.append('\n'.join('| ' + ' | '.join(row) + ' |' for row in rows))
    return '\n\n'.join(parts)


@bp.post('/knowledge/import')
def import_knowledge():
    upload = request.files.get('file')
    if not upload or not upload.filename:
        return jsonify(message='请选择 Markdown 或 Word 文件'), 400
    name = Path(upload.filename)
    extension = name.suffix.lower()
    if extension not in {'.md', '.markdown', '.docx'}:
        return jsonify(message='支持 .md、.markdown 和 .docx'), 400
    content = upload.read(MAX_DOCUMENT_BYTES + 1)
    if len(content) > MAX_DOCUMENT_BYTES:
        return jsonify(message='请选择小于 20 MB 的文件'), 413
    try:
        body = word_markdown(io.BytesIO(content)) if extension == '.docx' else content.decode('utf-8-sig')
    except (ValueError, OSError, KeyError):
        return jsonify(message='无法读取文档，请检查文件格式'), 400
    except Exception:
        return jsonify(message='无法转换 Word 文档，请用 Word 另存为 .docx 后再导入'), 400
    return jsonify(title=name.stem, body=body)
