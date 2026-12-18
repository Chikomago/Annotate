const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const assert = require('node:assert/strict');
const test = require('node:test');

const source = fs.readFileSync('js/password-vault.js', 'utf8');
const vault = vm.runInNewContext(source + '\n({passwordSlot, unlockPassword, wrapKey, sealVault, unseal, importDataKey, decryptBytes, randomPassword, parseCsv})', {
    crypto:webcrypto, TextEncoder, TextDecoder, Uint8Array, btoa, atob
});

test('password and device key can independently recover the same vault and password can be changed', async () => {
    const dataKey = await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt','decrypt']);
    const deviceKey = await webcrypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const config = {password:await vault.passwordSlot(dataKey,'abc123'),touch:await vault.wrapKey(dataKey,deviceKey)};
    const records = [{id:'test',account:'alice',system:'deep',password:'private-password-xyz'}];
    const sealed = await vault.sealVault(records,dataKey,config);
    assert.doesNotMatch(sealed,/private-password-xyz/);
    const envelope = JSON.parse(sealed);
    assert.deepEqual(envelope.accounts,[{id:'test',account:'alice',system:'deep'}]);
    const passwordKey = await vault.unlockPassword(envelope,'abc123');
    assert.equal((await vault.unseal(envelope,passwordKey))[0].password,records[0].password);
    const touchKey = await vault.importDataKey(await vault.decryptBytes(envelope.touch,deviceKey));
    assert.equal((await vault.unseal(envelope,touchKey))[0].password,records[0].password);
    const changed = JSON.parse(await vault.sealVault(records,dataKey,{password:await vault.passwordSlot(dataKey,'new123'),touch:null}));
    assert.equal(changed.touch,null);
    await assert.rejects(vault.unlockPassword(changed,'abc123'));
    assert.equal((await vault.unseal(changed,await vault.unlockPassword(changed,'new123')))[0].account,'alice');
});

test('generator remembers the chosen complexity contract and CSV classifies imported accounts', () => {
    const generated = vault.randomPassword({length:32,lower:false,upper:true,numbers:true,symbols:false});
    assert.equal(generated.length,32);
    assert.match(generated,/^[A-Z2-9]+$/);
    assert.match(generated,/[A-Z]/);
    assert.match(generated,/[2-9]/);
    assert.throws(()=>vault.randomPassword({length:12}));
    const rows = vault.parseCsv('系统,账号,密码\r\n深绘,user,"x,y"\r\nPIM,other,"a""b"');
    assert.equal(rows[0].system,'deep');
    assert.equal(rows[0].password,'x,y');
    assert.equal(rows[1].system,'pim');
    assert.equal(rows[1].password,'a"b');
});
