import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import create_app
from services import file_library_store as library


class WorkspaceApiTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        env = patch.dict(os.environ, {
            'ANNOTATE_DATA_DIR': str(self.root / 'anno'),
            'ANNOTATE_FILE_LIBRARY_CONFIG': str(self.root / 'anno/file-library.json'),
        })
        env.start()
        self.addCleanup(env.stop)
        self.client = create_app().test_client()
        self.headers = {'X-Anno-Workspace': '1'}

    def test_records_round_trip_in_shared_directory(self):
        for key in ['projects', 'businessContentV1', 'businessTodosV1', 'project_history_project_1', 'sticky_note_12345678-1234-1234-1234-123456789012']:
            content = json.dumps({'label': '原有记录'}, ensure_ascii=False)
            response = self.client.put('/api/workspace/records/' + key, data=content, headers=self.headers)
            self.assertEqual(response.status_code, 204)
            self.assertEqual((self.root / 'anno/records' / (key + '.json')).read_text(), content)
        response = self.client.get('/api/workspace/records', headers=self.headers)
        self.assertEqual(json.loads(response.json['businessTodosV1']), {'label': '原有记录'})
        self.assertEqual(self.client.get('/api/workspace/records').status_code, 403)
        self.assertEqual(self.client.get('/api/workspace/records', headers={
            **self.headers, 'Origin': 'https://other.example',
        }).status_code, 403)

    def test_annotation_assets_migrate_without_overwriting_newer_files(self):
        for kind, asset_id in [('scenes', 'project_1'), ('legacy-images', 'project_1'), ('rich-images', 'rich_1')]:
            url = f'/api/workspace/assets/{kind}/{asset_id}'
            self.assertEqual(self.client.put(url, data=b'new', headers=self.headers).status_code, 204)
            self.client.put(url, data=b'old', headers={**self.headers, 'If-None-Match': '*'})
            response = self.client.get(url, headers=self.headers)
            self.assertEqual(response.data, b'new')
            response.close()
            self.assertEqual((self.root / 'anno' / kind / asset_id).read_bytes(), b'new')
            self.client.delete(url, headers=self.headers)
            self.assertEqual(self.client.get(url, headers=self.headers).status_code, 404)

    def test_library_copies_existing_files_and_keeps_associations(self):
        legacy = self.root / 'existing-library'
        legacy.mkdir()
        (legacy / '原有文件.txt').write_text('内容')
        library.write_config({'root': str(legacy), 'associations': {'原有文件.txt': 'business-1'}})
        response = self.client.get('/api/files/config')
        self.assertEqual(response.status_code, 200)
        managed = (self.root / 'anno/library').resolve()
        self.assertEqual(response.json, {'root': str(managed), 'managed': True})
        self.assertTrue((legacy / '原有文件.txt').is_file())
        self.assertTrue((managed / '原有文件.txt').is_file())
        items = self.client.get('/api/files/linked?projectId=business-1').json['items']
        self.assertEqual(items[0]['path'], '原有文件.txt')
        response = self.client.post('/api/files/upload', data={
            'parent': '', 'file': (io.BytesIO(b'new'), '新文件.txt'),
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual((managed / '新文件.txt').read_bytes(), b'new')
