import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import werkzeug
from app import create_app
from services import file_library_store as store

if not hasattr(werkzeug, '__version__'):
    werkzeug.__version__ = '3'


class FileLibraryApiTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.env = patch.dict(os.environ, {'ANNOTATE_FILE_LIBRARY_CONFIG': str(self.base / 'config.json')})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.client = create_app().test_client()
        self.root = self.base / 'workspace'
        self.root.mkdir()
        store.set_root(str(self.root))

    def test_upload_list_download_and_project_link(self):
        result = self.client.post('/api/files/upload', data={'parent': '', 'file': (io.BytesIO(b'anything'), 'sample.xyz')})
        self.assertEqual(result.status_code, 200)
        self.assertEqual((self.root / 'sample.xyz').read_bytes(), b'anything')
        self.assertEqual(self.client.post('/api/files/associate', json={'path': 'sample.xyz', 'projectId': 'business-1'}).status_code, 200)
        items = self.client.get('/api/files/items').json['items']
        self.assertEqual(items[0]['projectId'], 'business-1')
        linked = self.client.get('/api/files/linked?projectId=business-1').json['items']
        self.assertEqual(linked[0]['path'], 'sample.xyz')
        download = self.client.get('/api/files/download?path=sample.xyz')
        self.assertEqual(download.data, b'anything')
        download.close()

    def test_nonlocal_origin_cannot_modify_files(self):
        response = self.client.post('/api/files/folders', json={'parent': '', 'name': 'unsafe'}, headers={'Origin': 'https://other.example'})
        self.assertEqual(response.status_code, 403)
        self.assertFalse((self.root / 'unsafe').exists())


if __name__ == '__main__':
    unittest.main()
