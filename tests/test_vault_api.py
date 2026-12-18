import base64
import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from flask import Flask
from api import runtime, vault_browser


class VaultApiTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        environment = patch.dict(os.environ, {'ANNOTATE_DATA_DIR': str(self.root)})
        environment.start()
        self.addCleanup(environment.stop)
        app = Flask(__name__)
        app.register_blueprint(vault_browser.bp, url_prefix='/api/runtime/vault-browser')
        app.register_blueprint(runtime.bp, url_prefix='/api/runtime')
        self.client = app.test_client()
        self.prefix = '/api/runtime/vault-browser/'
        self.extension = {'Origin': vault_browser.EXTENSION_ORIGIN, 'X-Anno-Extension': '1'}
        vault_browser._catalog.clear()
        vault_browser._requests.clear()

    def post(self, path, data, headers=None):
        return self.client.post(self.prefix + path, json=data, headers=headers or {})

    def test_encrypted_file_conflict_and_delete(self):
        record = json.dumps({'version': 2, 'data': 'ciphertext', 'accounts': []})
        self.assertEqual(self.post('envelope', {'previous':None,'value':record}).status_code, 200)
        self.assertEqual((self.root/'vault'/'password-vault.json').read_text(), record)
        self.assertEqual(self.post('envelope', {'previous':None,'value':record}).status_code, 409)
        self.assertEqual(self.client.get(self.prefix+'envelope').json['value'], record)
        self.assertEqual(self.post('envelope', {'previous':record,'value':None}).status_code, 200)
        self.assertFalse((self.root/'vault'/'password-vault.json').exists())

    def test_browser_requires_origin_approval_and_one_time_token(self):
        account = {'id':'test','account':'alice','system':'pim','password':'ignored'}
        self.assertEqual(self.post('catalog', {'accounts':[account]}).status_code, 200)
        self.assertEqual(self.post('accounts', {}).status_code, 403)
        self.assertEqual(self.post('accounts', {}, {'Origin':'https://example.com','X-Anno-Extension':'1'}).status_code, 403)
        accounts = self.post('accounts', {}, self.extension).json['accounts']
        self.assertNotIn('password', accounts[0])
        public = {'kty':'RSA','e':'AQAB','n':'A'*342}
        result = self.post('request', {'accountId':'test','site':'https://example.com','publicKey':public}, self.extension)
        self.assertEqual(result.status_code,200)
        handle = result.json
        self.assertEqual(self.post('result',handle,self.extension).json['status'],'pending')
        pending = self.post('pending',{}).json['requests'][0]
        self.assertNotIn('token',pending)
        packet = {'key':'YWJj','data':'YWJj','iv':'YWJj'}
        self.assertEqual(self.post('approve',{'id':handle['id'],'approved':True,'packet':packet},self.extension).status_code,403)
        self.assertEqual(self.post('approve',{'id':handle['id'],'approved':True,'packet':packet}).status_code,200)
        self.assertEqual(self.post('result',{'id':handle['id'],'token':'wrong'},self.extension).status_code,404)
        self.assertEqual(self.post('result',handle,self.extension).json['packet'],packet)
        self.assertEqual(self.post('result',handle,self.extension).status_code,404)

    def test_extension_unlock_requires_token_and_delivers_packet_once(self):
        self.post('catalog', {'accounts':[{'id':'test','account':'alice','system':'pim'}]})
        public = {'kty':'RSA','e':'AQAB','n':'A'*342}
        handle = self.post('request', {'accountId':'test','site':'https://example.com','publicKey':public}, self.extension).json
        self.post('unlock-challenge', {'id':handle['id'],'challenge':{'publicKey':public,'touch':True}})
        self.assertEqual(self.post('result',handle,self.extension).json['challenge']['publicKey'], public)
        packet = {'key':'YWJj','data':'YWJj','iv':'YWJj'}
        payload = {**handle,'method':'password','packet':packet}
        self.assertEqual(self.post('unlock-submit', {**payload,'token':'wrong'}, self.extension).status_code,404)
        self.assertEqual(self.post('unlock-submit', payload).status_code,403)
        self.assertEqual(self.post('unlock-submit', payload, self.extension).status_code,200)
        self.assertEqual(self.post('pending',{}).json['requests'][0]['unlock']['packet'],packet)
        self.assertIsNone(self.post('pending',{}).json['requests'][0]['unlock'])
        self.assertEqual(self.post('unlock-submit', payload,self.extension).status_code,429)
        self.post('unlock-challenge', {'id':handle['id'],'error':'主密码有误'})
        self.assertEqual(self.post('unlock-submit', {**handle,'method':'touch'},self.extension).status_code,200)
        self.assertEqual(self.post('pending',{}).json['requests'][0]['unlock'],{'method':'touch'})

    def test_storage_categories_do_not_double_count_delivery_images(self):
        (self.root/'records').mkdir()
        (self.root/'rich-images').mkdir()
        (self.root/'records'/'projects.json').write_text(json.dumps({'project_1':{'deliveryScreenshots':['rich_delivery']}}))
        (self.root/'rich-images'/'rich_delivery').write_bytes(b'12345')
        (self.root/'rich-images'/'rich_other').write_bytes(b'123')
        result = self.client.get('/api/runtime/storage').json
        values = {item['key']:item['bytes'] for item in result['items']}
        self.assertEqual(values['delivery'],5)
        self.assertEqual(values['rich'],3)
        self.assertEqual(result['total'],sum(item['bytes'] for item in result['items']))

    def test_extension_id_matches_manifest_public_key(self):
        manifest = json.loads(Path('assets/chrome-extension/manifest.json').read_text())
        digest = hashlib.sha256(base64.b64decode(manifest['key'])).hexdigest()[:32]
        extension_id = ''.join(chr(97+int(value,16)) for value in digest)
        self.assertEqual(vault_browser.EXTENSION_ORIGIN,'chrome-extension://'+extension_id)
        self.assertNotIn('storage',manifest['permissions'])
