"""HTTP bridge for the embedded DDAS PLUS workbench."""
import threading

from flask import Blueprint, current_app, jsonify, request

bp = Blueprint('ddas_plus', __name__)
_init_lock = threading.Lock()

# The HTTP client can call these business operations only.
OPERATIONS = frozenset({
    'bootstrap', 'poll', 'respond', 'start_task', 'stop_task',
    'collage_open', 'collage_form', 'collage_select', 'collage_update_form',
    'collage_save_template', 'collage_delete_template', 'collage_save',
    'choose_path', 'expand_image_sources', 'preview_image_config',
    'save_image_config', 'generate_config', 'open_file', 'report_ui_timing',
    'read_clipboard', 'write_clipboard', 'load_data', 'save_data', 'save_settings',
    'test_browser', 'download_browser', 'clear_log', 'import_field_config',
    'export_field_config', 'export_log',
})


def _workbench():
    with _init_lock:
        bridge = current_app.extensions.get('ddas_plus')
        if bridge is None:
            from services.ddas_plus.common.desktop_api import DesktopAPI
            from services.ddas_plus.common.embedded_dialogs import NativeDialogs

            bridge = DesktopAPI()
            bridge.window = NativeDialogs()
            bridge.configure_logging()
            current_app.extensions['ddas_plus'] = bridge
        return bridge


@bp.post('/call/<operation>')
def invoke(operation):
    origin = request.headers.get('Origin')
    if (request.host.split(':', 1)[0] not in {'localhost', '127.0.0.1'}
            or (origin and origin != request.host_url.rstrip('/'))
            or request.headers.get('Sec-Fetch-Site') not in (None, 'same-origin')
            or request.headers.get('X-Anno-DDAS') != '1'):
        return jsonify(ok=False, message='请在 Anno 内打开 DDAS PLUS'), 403
    if operation not in OPERATIONS:
        return jsonify(ok=False, message='没有这个 DDAS PLUS 操作'), 404
    payload = request.get_json(silent=True)
    if not isinstance(payload, list):
        return jsonify(ok=False, message='DDAS PLUS 请求格式无效'), 400
    try:
        bridge = _workbench()
    except (ImportError, OSError):
        current_app.logger.exception('DDAS PLUS startup failed')
        return jsonify(ok=False, message='无法启动 DDAS PLUS，请检查 Python 依赖和数据目录权限'), 503
    return jsonify(getattr(bridge, operation)(*payload))
