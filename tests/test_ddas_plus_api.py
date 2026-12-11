import os
import re
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import openpyxl
from app import create_app
from services.ddas_plus.common.config_schema import PIM_HEADERS


class DdasPlusApiTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        settings = patch.dict(os.environ, {'ANNOTATE_DATA_DIR': temporary.name})
        settings.start()
        self.addCleanup(settings.stop)
        self.app = create_app()
        self.client = self.app.test_client()
        self.addCleanup(self.close_workbench_logs)

    def close_workbench_logs(self):
        import logging
        root = logging.getLogger()
        for handler in list(root.handlers):
            if getattr(handler, 'ddas_plus_handler', False):
                root.removeHandler(handler)
                handler.close()

    def call(self, operation, *args):
        response = self.client.post('/api/ddas-plus/call/' + operation, json=list(args),
                                    headers={'X-Anno-DDAS': '1', 'Origin': 'http://localhost'})
        self.assertEqual(response.status_code, 200, response.json)
        self.assertTrue(response.json['ok'], response.json)
        return response.json.get('value')

    def test_assets_and_lazy_start(self):
        home = self.client.get('/')
        self.assertIn(b'id="nav-plugins"', home.data)
        self.assertNotIn(b'id="nav-ddas-plus"', home.data)
        home.close()
        page = self.client.get('/assets/ddas-plus/index.html')
        self.assertEqual(page.status_code, 200)
        bundle = re.search(rb'src="\./([^"]+\.js)"', page.data).group(1).decode()
        page.close()
        response = self.client.get('/assets/ddas-plus/' + bundle)
        self.assertEqual(response.status_code, 200)
        self.assertIn(b'/api/ddas-plus/call/', response.data)
        response.close()
        self.assertNotIn('ddas_plus', self.app.extensions)
        self.assertEqual(self.call('bootstrap')['version'], '2.1.10')
        self.assertFalse(self.call('poll')['running'])
        self.assertTrue((self.directory / 'ddas-plus/logs/ddas_plus.log').is_file())

    def test_edit_configuration_and_poll_events(self):
        workbook_path = self.directory / '测试配置.xlsx'
        workbook = openpyxl.Workbook()
        workbook.active.append(PIM_HEADERS)
        workbook.active.append(['原值', 'PC', '移动', '', ''])
        workbook.save(workbook_path)
        workbook.close()
        document = self.call('load_data', str(workbook_path))
        rows = document['rows']
        rows[0][0] = '更新值'
        self.call('save_data', str(workbook_path), rows, document['token'])
        self.assertEqual(self.call('load_data', str(workbook_path))['rows'][0][0], '更新值')
        self.assertTrue(any(event['kind'] == 'message' for event in self.call('poll')['events']))

    def test_task_confirmation_round_trip(self):
        workbook_path = self.directory / 'task.xlsx'
        workbook = openpyxl.Workbook()
        workbook.active.append(PIM_HEADERS)
        workbook.active.append(['选项', 'PC 值', '', '', ''])
        workbook.save(workbook_path)
        workbook.close()
        finished = threading.Event()
        answers = []

        class LocalTask:
            def __init__(self, request, callbacks, stop_event, settings):
                self.callbacks = callbacks

            def run(self):
                answers.append(self.callbacks.confirm('提交前确认'))
                finished.set()

        with patch('services.ddas_plus.pim.task.PimTask', LocalTask):
            self.assertTrue(self.call('start_task', 'pim', {
                'file': str(workbook_path), 'options': [False, True, False, False],
            }))
        try:
            event = None
            for _ in range(3):
                events = self.call('poll', 1000)['events']
                event = next((item for item in events if item['kind'] == 'confirm'), None)
                if event:
                    break
            self.assertIsNotNone(event)
            self.call('respond', event['id'], True)
            self.assertTrue(finished.wait(1))
            self.assertEqual(answers, [True])
        finally:
            self.call('stop_task')

    def test_reject_cross_origin_and_unlisted_operations(self):
        endpoint = '/api/ddas-plus/call/bootstrap'
        for headers in [
            {},
            {'Origin': 'http://localhost:7000', 'X-Anno-DDAS': '1'},
            {'Origin': 'https://other.example', 'X-Anno-DDAS': '1'},
            {'Host': 'other.example', 'X-Anno-DDAS': '1'},
        ]:
            response = self.client.post(endpoint, json=[], headers=headers)
            self.assertEqual(response.status_code, 403)
            self.assertNotIn('Access-Control-Allow-Origin', response.headers)
        response = self.client.post('/api/ddas-plus/call/configure_logging', json=[],
                                    headers={'X-Anno-DDAS': '1'})
        self.assertEqual(response.status_code, 404)
        self.assertNotIn('ddas_plus', self.app.extensions)
