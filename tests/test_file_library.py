import io
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from services import file_library_store as library


class Upload:
    def __init__(self, name, content):
        self.filename = name
        self.stream = io.BytesIO(content)


class FileLibraryTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name)
        self.config = self.base / 'config.json'
        self.env = patch.dict(os.environ, {'ANNOTATE_FILE_LIBRARY_CONFIG': str(self.config)})
        self.env.start()
        self.addCleanup(self.env.stop)
        self.root = self.base / 'files'
        self.root.mkdir()
        library.set_root(str(self.root))

    def test_files_are_copied_to_workspace_and_move_with_association(self):
        library.create_folder('', '资料')
        path = library.upload_file('', Upload('说明.anything', b'original bytes'))
        self.assertEqual((self.root / path).read_bytes(), b'original bytes')
        library.set_association(path, 'business-1')
        moved = library.move_item(path, '资料')
        self.assertEqual(moved, '资料/说明.anything')
        self.assertEqual(library.associations()[moved], 'business-1')
        self.assertEqual(library.list_items('资料')[0]['name'], '说明.anything')
        library.delete_item('资料')
        self.assertFalse((self.root / '资料').exists())
        self.assertNotIn(moved, library.associations())

    def test_path_traversal_and_folder_cycles_are_rejected(self):
        library.create_folder('', '一级')
        library.create_folder('一级', '二级')
        with self.assertRaises(ValueError):
            library.resolve_path('../outside')
        with self.assertRaises(ValueError):
            library.move_item('一级', '一级/二级')
        with self.assertRaises(ValueError):
            library.delete_item('')
        with self.assertRaises(ValueError):
            library.create_folder('', '../outside')

    def test_existing_file_is_not_overwritten(self):
        library.upload_file('', Upload('same.bin', b'first'))
        with self.assertRaises(FileExistsError):
            library.upload_file('', Upload('same.bin', b'second'))
        self.assertEqual((self.root / 'same.bin').read_bytes(), b'first')

    def test_workspace_switch_preserves_each_workspace_links(self):
        library.upload_file('', Upload('a.bin', b'a'))
        library.set_association('a.bin', 'business-1')
        second = self.base / 'other'
        second.mkdir()
        library.set_root(str(second))
        self.assertEqual(library.associations(), {})
        library.set_root(str(self.root))
        self.assertEqual(library.associations()['a.bin'], 'business-1')


if __name__ == '__main__':
    unittest.main()
