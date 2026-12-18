'use strict';

const encoder = new TextEncoder();
const cryptoApi = globalThis.crypto;
const iterations = 600000;
const root = typeof document === 'undefined' ? null : document.getElementById('vault');
const picker = root && new URLSearchParams(location.search).has('pick');
const pickerSystem = root && new URLSearchParams(location.search).get('system');
let key;
let entries = [];
let snapshot;
let busy = false;
let lockTimer;
let storedVault = null;
let parentOrigin = '';
let pendingWrite;
let pendingTouchId;
let hasTouchId = false;
let vaultConfig;
let accountCatalog = [];
let generator = {length:20, lower:true, upper:true, numbers:true, symbols:true};

function rsaPublicKey(jwk) {
    const decode = value => base64ToBytes(value.replace(/-/g, '+').replace(/_/g, '/'));
    const tlv = (tag, bytes) => {
        const length = bytes.length;
        const size = length < 128 ? [length] : length < 256 ? [129, length] : [130, length >> 8, length & 255];
        return [tag, ...size, ...bytes];
    };
    const integer = bytes => tlv(2, bytes[0] & 128 ? [0, ...bytes] : bytes);
    return bytesToBase64(Uint8Array.from(tlv(48, [...integer(decode(jwk.n)), ...integer(decode(jwk.e))])));
}

async function touchIdKey(create) {
    const pair = await cryptoApi.subtle.generateKey({
        name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
    }, false, ['encrypt', 'decrypt']);
    const publicKey = rsaPublicKey(await cryptoApi.subtle.exportKey('jwk', pair.publicKey));
    const encrypted = await new Promise((resolve, reject) => {
        const requestId = cryptoApi.randomUUID();
        const timer = setTimeout(() => {
            pendingTouchId = null;
            reject(new Error('Touch ID 验证超时'));
        }, 120000);
        pendingTouchId = {requestId, finish(message) {
            clearTimeout(timer);
            pendingTouchId = null;
            if (message.error) reject(new Error(message.error));
            else resolve(message.value);
        }};
        window.parent.postMessage({type: 'anno-vault-touch-id', requestId, publicKey, create}, parentOrigin);
    });
    const raw = new Uint8Array(await cryptoApi.subtle.decrypt({name: 'RSA-OAEP'}, pair.privateKey, base64ToBytes(encrypted)));
    try {
        return await cryptoApi.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    } finally {
        raw.fill(0);
    }
}


function storeEncrypted(value, previous) {
    return new Promise((resolve, reject) => {
        if (!parentOrigin) { reject(new Error('无法访问本地存储')); return; }
        const requestId = cryptoApi.randomUUID();
        const timer = setTimeout(() => {
            pendingWrite = null;
            reject(new Error('本地存储响应超时'));
        }, 3000);
        pendingWrite = {requestId, value, finish(ok) {
            clearTimeout(timer);
            pendingWrite = null;
            if (!ok) { reject(new Error('密码本已变更或本地存储不可用')); return; }
            storedVault = value;
            resolve();
        }};
        window.parent.postMessage({type: 'anno-vault-save', requestId, value, previous}, parentOrigin);
    });
}

function bytesToBase64(bytes) {
    let data = '';
    for (let i = 0; i < bytes.length; i += 8192) {
        data += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(data);
}

function base64ToBytes(value) {
    return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function deriveKey(password, keySalt) {
    const material = await cryptoApi.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    return cryptoApi.subtle.deriveKey(
        {name: 'PBKDF2', hash: 'SHA-256', salt: keySalt, iterations},
        material, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']
    );
}

async function encryptBytes(value, encryptionKey) {
    const iv = cryptoApi.getRandomValues(new Uint8Array(12));
    const ciphertext = await cryptoApi.subtle.encrypt({name:'AES-GCM', iv}, encryptionKey, value);
    return {iv:bytesToBase64(iv), data:bytesToBase64(new Uint8Array(ciphertext))};
}
async function decryptBytes(envelope, encryptionKey) {
    return new Uint8Array(await cryptoApi.subtle.decrypt(
        {name:'AES-GCM', iv:base64ToBytes(envelope.iv)}, encryptionKey, base64ToBytes(envelope.data)
    ));
}
async function importDataKey(raw) {
    try {
        return await cryptoApi.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt','decrypt']);
    } finally { raw.fill(0); }
}
async function wrapKey(dataKey, wrappingKey) {
    const raw = new Uint8Array(await cryptoApi.subtle.exportKey('raw', dataKey));
    try { return await encryptBytes(raw, wrappingKey); }
    finally { raw.fill(0); }
}
async function passwordSlot(dataKey, password) {
    const newSalt = cryptoApi.getRandomValues(new Uint8Array(16));
    const wrappingKey = await deriveKey(password, newSalt);
    return {salt:bytesToBase64(newSalt), ...await wrapKey(dataKey, wrappingKey)};
}
async function unlockPassword(envelope, password) {
    const slot = envelope.password;
    return importDataKey(await decryptBytes(slot, await deriveKey(password, base64ToBytes(slot.salt))));
}
function normalizeRecords(records) {
    return records.map(item => ({
        id: item.id || cryptoApi.randomUUID(),
        account: String(item.account || ''),
        password: String(item.password || ''),
        system: ['pim','deep'].includes(item.system) ? item.system : 'pim'
    }));
}
function accountsOf(records) {
    return records.map(({id, account, system}) => ({id, account, system}));
}
async function sealVault(records, encryptionKey, config) {
    return JSON.stringify({
        version:2, password:config.password, touch:config.touch || null,
        accounts:accountsOf(records),
        ...await encryptBytes(encoder.encode(JSON.stringify(records)), encryptionKey)
    });
}
async function unseal(envelope, encryptionKey) {
    return JSON.parse(new TextDecoder().decode(await decryptBytes(envelope, encryptionKey)));
}
function randomPassword(options = generator) {
    if (typeof options === 'number') options = {...generator, length:options};
    const length = Math.max(6, Math.min(128, Math.trunc(Number(options.length)) || 20));
    const groups = [
        options.lower && 'abcdefghijkmnopqrstuvwxyz',
        options.upper && 'ABCDEFGHJKLMNPQRSTUVWXYZ',
        options.numbers && '23456789',
        options.symbols && '!@#$%&*+-_'
    ].filter(Boolean);
    if (!groups.length) throw new Error('至少选择一种字符类型');
    const randomIndex = size => {
        const cutoff = 256 - 256 % size;
        let byte;
        do { byte = cryptoApi.getRandomValues(new Uint8Array(1))[0]; } while (byte >= cutoff);
        return byte % size;
    };
    const alphabet = groups.join('');
    const result = groups.map(group => group[randomIndex(group.length)]);
    while (result.length < length) result.push(alphabet[randomIndex(alphabet.length)]);
    for (let i = result.length - 1; i > 0; i--) {
        const j = randomIndex(i + 1);
        [result[i], result[j]] = [result[j], result[i]];
    }
    return result.join('');
}

function parseCsv(source) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;
    const text = source.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (quoted) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"' && !field) quoted = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\r' || ch === '\n') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field); rows.push(row); row = []; field = '';
        } else field += ch;
    }
    if (quoted) throw new Error('CSV 中有未闭合的引号');
    if (field || row.length) { row.push(field); rows.push(row); }
    const [header = [], ...data] = rows.filter(item => item.some(value => value.trim()));
    const columns = header.map(value => value.trim().toLowerCase());
    const account = columns.findIndex(value => ['账号', '用户名', 'username', 'account', 'login_username'].includes(value));
    const password = columns.findIndex(value => ['密码', 'password', 'login_password'].includes(value));
    const system = columns.findIndex(value => ['系统', 'system', '分类', 'category', 'folder'].includes(value));
    if (account < 0 || password < 0) throw new Error('CSV 表头需要包含账号和密码列');
    return data.map(item => ({id: cryptoApi.randomUUID(), system: /深绘|deep/i.test(item[system] || '') ? 'deep' : 'pim', account: item[account]?.trim() || '', password: item[password] || ''}))
        .filter(item => item.account && item.password);
}

function notice(message) { document.getElementById('vault-status').textContent = message; }

function lock() {
    clearTimeout(lockTimer);
    key = null;
    vaultConfig = null;
    postModal(false);
    entries = [];
    render();
}

const idleChoices = [15, 30, 60, 120, 240, 480, 1440, 0];
let idleMinutes = 30;
let lockDeadline = 0;
let vaultVisible = true;

function checkDeadline() {
    if (!key) return;
    if (idleMinutes && Date.now() >= lockDeadline) lock();
}

function armLock() {
    if (!key) return;
    clearTimeout(lockTimer);
    lockDeadline = idleMinutes ? Date.now() + idleMinutes * 60000 : Infinity;
    if (idleMinutes) lockTimer = setTimeout(checkDeadline, idleMinutes * 60000);
}

function trackActivity() {
    checkDeadline();
    if (vaultVisible) armLock();
}

async function save(next, config = vaultConfig) {
    const activeKey = key;
    const previous = snapshot;
    const encrypted = await sealVault(next, activeKey, config);
    if (key !== activeKey) throw new Error('密码本已锁定');
    if (storedVault !== previous) throw new Error('密码本已在其他页面修改，请锁定后重新打开');
    await storeEncrypted(encrypted, previous);
    if (key !== activeKey) return;
    snapshot = encrypted;
    entries = next;
    vaultConfig = config;
    accountCatalog = accountsOf(next);
}
function postModal(open) {
    if (parentOrigin) window.parent.postMessage({type:'anno-vault-modal', open}, parentOrigin);
}
function openDialog(dialog) {
    root.append(dialog);
    postModal(true);
    dialog.addEventListener('close', () => { dialog.remove(); postModal(Boolean(root.querySelector('dialog[open]'))); }, {once:true});
    dialog.showModal();
}

function button(label, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.className = className;
    element.onclick = action;
    return element;
}

function moreActions(label, items) {
    const group = document.createElement('div');
    const menu = document.createElement('div');
    menu.className = 'vault-menu';
    menu.popover = 'auto';
    const trigger = button('•••', () => {
        if (menu.matches(':popover-open')) {
            menu.hidePopover();
            return;
        }
        menu.showPopover();
        const rect = trigger.getBoundingClientRect();
        menu.style.right = Math.max(2, innerWidth - rect.right) + 'px';
        const height = menu.offsetHeight;
        const above = rect.bottom + height + 6 > innerHeight && rect.top > innerHeight - rect.bottom;
        menu.style.top = Math.max(0, above ? rect.top - height - 5 : rect.bottom + 5) + 'px';
    }, 'vault-more');
    trigger.title = label;
    trigger.setAttribute('aria-label', label);
    menu.ontoggle = () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')));
    menu.addEventListener('click', () => menu.hidePopover(), true);
    menu.append(...items);
    group.append(trigger, menu);
    return group;
}

function eyeIcon() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
}
function edit(existing) {
    if (busy) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'account-editor';
    dialog.setAttribute('aria-labelledby', 'account-title');
    dialog.innerHTML = `<form autocomplete="off">
        <header>
            <h2 id="account-title">${existing ? '编辑账号' : '新建账号'}</h2>
            <button type="button" data-close aria-label="关闭">
                <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16"/></svg>
            </button>
        </header>
        <fieldset class="system-options">
            <legend>系统分类</legend>
            <label><input type="radio" name="system" value="pim" checked><span>PIM</span></label>
            <label><input type="radio" name="system" value="deep"><span>深绘</span></label>
        </fieldset>
        <label>账号<input name="account" required maxlength="1000" autocomplete="off" autofocus></label>
        <div class="account-secret">
            <label for="account-password">密码</label>
            <div class="password-input">
                <input id="account-password" name="password" type="text" required autocomplete="new-password">
                <button type="button" data-eye aria-label="隐藏密码">${eyeIcon()}</button>
            </div>
            <div class="generator">
                <button type="button" data-generate>生成随机密码</button>
                <details>
                    <summary>生成选项</summary>
                    <div class="generator-options">
                        <label>位数<input name="passwordLength" type="number" min="6" max="128"></label>
                        ${[['lower','小写'],['upper','大写'],['numbers','数字'],['symbols','符号']].map(([name,label]) => `<label><input type="checkbox" name="${name}">${label}</label>`).join('')}
                    </div>
                </details>
            </div>
        </div>
        <p role="alert"></p>
        <footer>
            ${existing ? '<button type="button" data-delete>删除账号</button>' : ''}
            <button type="button" data-cancel>取消</button>
            <button class="primary" type="submit">保存</button>
        </footer>
    </form>`;
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    const form = dialog.querySelector('form');
    for (const field of ['account', 'password']) form.elements[field].value = existing?.[field] || '';
    form.elements.system.value = existing?.system || 'pim';
    form.elements.passwordLength.value = generator.length;
    for (const name of ['lower','upper','numbers','symbols']) form.elements[name].checked = generator[name];
    const password = form.elements.password;
    const updateGenerator = () => {
        const next = {length:Math.max(6, Math.min(128, Math.trunc(Number(form.elements.passwordLength.value)) || 20))};
        for (const name of ['lower','upper','numbers','symbols']) next[name] = form.elements[name].checked;
        if (!Object.keys(next).slice(1).some(name => next[name])) throw new Error('至少选择一种字符类型');
        form.elements.passwordLength.value = next.length;
        generator = next;
        window.parent.postMessage({type:'anno-vault-generator', value: generator}, parentOrigin);
    };
    dialog.querySelector('[data-eye]').onclick = event => {
        password.type = password.type === 'password' ? 'text' : 'password';
        event.currentTarget.setAttribute('aria-label', password.type === 'password' ? '显示密码' : '隐藏密码');
        event.currentTarget.classList.toggle('is-hidden', password.type === 'password');
    };
    dialog.querySelector('.generator').addEventListener('change', () => {
        try { updateGenerator(); form.querySelector('[role=alert]').textContent = ''; }
        catch (error) { form.querySelector('[role=alert]').textContent = error.message; }
    });
    dialog.querySelector('[data-generate]').onclick = () => {
        try { updateGenerator(); password.value = randomPassword(); form.querySelector('[role=alert]').textContent = ''; }
        catch (error) { form.querySelector('[role=alert]').textContent = error.message; }
    };
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('[data-delete]')?.addEventListener('click', async () => {
        if (busy) return;
        const remove = dialog.querySelector('[data-delete]');
        if (!remove.dataset.confirmed) {
            remove.dataset.confirmed = 'true';
            remove.textContent = '确认删除';
            form.querySelector('[role=alert]').textContent = '删除后无法恢复此账号和密码。';
            return;
        }
        busy = true;
        try { await save(entries.filter(item => item.id !== existing.id)); dialog.close(); render(); }
        catch(error) { form.querySelector('[role=alert]').textContent = error.message; }
        finally { busy = false; }
    });
    form.onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        const data = {id:existing?.id || cryptoApi.randomUUID(), account:form.elements.account.value.trim(), password:password.value, system:form.elements.system.value};
        if (!data.account) { form.querySelector('[role=alert]').textContent = '请输入账号'; return; }
        busy = true;
        form.querySelector('[type=submit]').disabled = true;
        try {
            await save(existing ? entries.map(item => item.id === existing.id ? data : item) : [...entries, data]);
            dialog.close();
            render();
        } catch (error) {
            form.querySelector('[role=alert]').textContent = error.message;
        } finally {
            form.querySelector('[type=submit]').disabled = false;
            busy = false;
        }
    };
    openDialog(dialog);
}

async function copy(value) {
    try {
        await navigator.clipboard.writeText(value);
        notice('已复制');
    } catch (_) {
        const field = document.createElement('textarea');
        field.className = 'clipboard-fallback';
        field.value = value;
        document.body.append(field);
        field.select();
        try {
            notice(document.execCommand('copy') ? '已复制' : '无法复制，请检查剪贴板权限');
        } catch (_) {
            notice('无法复制，请检查剪贴板权限');
        } finally {
            field.remove();
        }
    }
}

async function browserApi(action, data = {}, signal) {
    const response = await fetch(`/api/runtime/vault-browser/${action}`, {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data), cache:'no-store', signal
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
}
let pollingBrowser = false;
let pendingBrowserPoll;
let lastRenderedUnlocked = false;

async function fillBrowserRequest(request) {
    const activeKey = key;
    const item = entries.find(entry => entry.id === request.accountId);
    if (!item) {
        await browserApi('approve', {id:request.id, approved:false});
        return;
    }
    const publicKey = await cryptoApi.subtle.importKey('jwk', request.publicKey, {name:'RSA-OAEP', hash:'SHA-256'}, false, ['encrypt']);
    const temporary = await cryptoApi.subtle.generateKey({name:'AES-GCM',length:256}, true, ['encrypt']);
    const raw = new Uint8Array(await cryptoApi.subtle.exportKey('raw', temporary));
    let wrapped;
    try { wrapped = await cryptoApi.subtle.encrypt({name:'RSA-OAEP'}, publicKey, raw); }
    finally { raw.fill(0); }
    const packet = {...await encryptBytes(encoder.encode(JSON.stringify({account:item.account,password:item.password})),temporary),key:bytesToBase64(new Uint8Array(wrapped))};
    checkDeadline();
    if (!key || key !== activeKey) return;
    await browserApi('approve', {id:request.id, approved:true, packet});
    armLock();
}

const browserUnlockKeys = new Map();

async function unlockBrowserRequest(request) {
    const stored = storedVault;
    const envelope = JSON.parse(stored);
    if (envelope.version !== 2) {
        await browserApi('unlock-challenge', {id:request.id, error:'请先在 Anno 中升级密码本'});
        return;
    }
    if (!browserUnlockKeys.has(request.id)) {
        const pair = await cryptoApi.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'}, false, ['encrypt','decrypt']);
        browserUnlockKeys.set(request.id, pair.privateKey);
        await browserApi('unlock-challenge', {id:request.id, challenge:{publicKey:await cryptoApi.subtle.exportKey('jwk', pair.publicKey), touch:Boolean(hasTouchId && envelope.touch)}});
        return;
    }
    if (!request.unlock) return;
    try {
        let dataKey;
        if (request.unlock.method === 'touch') {
            dataKey = await importDataKey(await decryptBytes(envelope.touch, await touchIdKey(false)));
        } else {
            const packet = request.unlock.packet;
            const raw = new Uint8Array(await cryptoApi.subtle.decrypt({name:'RSA-OAEP'}, browserUnlockKeys.get(request.id), base64ToBytes(packet.key)));
            let temporary;
            try { temporary = await cryptoApi.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']); }
            finally { raw.fill(0); }
            const plaintext = await decryptBytes(packet, temporary);
            try { dataKey = await unlockPassword(envelope, new TextDecoder().decode(plaintext)); }
            finally { plaintext.fill(0); }
        }
        const unlocked = normalizeRecords(await unseal(envelope, dataKey));
        if (storedVault !== stored) throw new Error('密码本已变更');
        key = dataKey;
        entries = unlocked;
        snapshot = stored;
        vaultConfig = {password:envelope.password, touch:envelope.touch};
        armLock();
        render();
    } catch (_) {
        await browserApi('unlock-challenge', {id:request.id,error:request.unlock.method === 'touch' ? 'Touch ID 验证未完成，请重试或使用主密码' : '主密码有误'});
    }
}

async function refreshBrowserRequests() {
    if (picker || !parentOrigin || pollingBrowser) return;
    pollingBrowser = true;
    try {
        checkDeadline();
        if (!key && !storedVault) return;
        pendingBrowserPoll = new AbortController();
        const {requests} = await browserApi('pending', {wait:true, unlocked:Boolean(key)}, pendingBrowserPoll.signal);
        pendingBrowserPoll = null;
        const pendingIds = new Set(requests.map(request => request.id));
        for (const id of browserUnlockKeys.keys()) if (!pendingIds.has(id)) browserUnlockKeys.delete(id);
        for (const request of requests) {
            checkDeadline();
            if (!key && !busy) await unlockBrowserRequest(request);
            if (key) await fillBrowserRequest(request);
        }
    } catch (_) { /* The local service or browser request may have expired. */ }
    finally {
        pendingBrowserPoll = null;
        pollingBrowser = false;
        if (!picker && parentOrigin && storedVault) setTimeout(refreshBrowserRequests, 150);
    }
}

function renderPicker() {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'picker-search';
    search.placeholder = '搜索账号';
    const list = document.createElement('div');
    list.className = 'picker-list';
    const populate = () => {
        list.replaceChildren();
        const query = search.value.trim().toLowerCase();
        const matches = accountCatalog.filter(item => (!pickerSystem || item.system === pickerSystem) && item.account.toLowerCase().includes(query));
        for (const item of matches) {
            const option = button(item.account, () => window.parent.postMessage({type:'anno-vault-account', account:item.account}, parentOrigin));
            option.className = 'picker-option';
            if (!pickerSystem) {
                const system = document.createElement('small');
                system.textContent = item.system === 'deep' ? '深绘' : 'PIM';
                option.append(system);
            }
            list.append(option);
        }
        if (!matches.length) list.textContent = query ? '没有匹配的账号' : '暂无账号，请先在密码本添加';
    };
    search.oninput = populate;
    root.append(search, list);
    populate();
}
async function createVault(password, enableTouch, records = []) {
    const previous = storedVault;
    const dataKey = await cryptoApi.subtle.generateKey({name:'AES-GCM', length:256}, true, ['encrypt','decrypt']);
    const config = {password:await passwordSlot(dataKey, password), touch:null};
    if (enableTouch) config.touch = await wrapKey(dataKey, await touchIdKey(true));
    const next = normalizeRecords(records);
    const encrypted = await sealVault(next, dataKey, config);
    if (storedVault !== previous) throw new Error('密码本已变更，请重新打开');
    await storeEncrypted(encrypted, previous);
    key = dataKey;
    vaultConfig = config;
    snapshot = encrypted;
    entries = next;
    accountCatalog = accountsOf(next);
    armLock();
}
function changePassword(legacyRecords = null) {
    const dialog = document.createElement('dialog');
    dialog.innerHTML = `<form><h2>${legacyRecords ? '设置恢复主密码' : '修改主密码'}</h2>
        ${legacyRecords ? '<p>为当前 Touch ID 密码本设置主密码，便于 Touch ID 失效后恢复。</p>' : '<label>当前主密码<input type="password" name="current" required autocomplete="current-password"></label>'}
        <label>新主密码<input type="password" name="password" required minlength="6" autocomplete="new-password"></label>
        <label>确认主密码<input type="password" name="confirm" required autocomplete="new-password"></label><p role="alert"></p>
        <footer><button type="button" data-cancel>取消</button><button class="primary" type="submit">保存</button></footer></form>`;
    const form = dialog.querySelector('form');
    dialog.querySelector('[data-cancel]').onclick = () => { dialog.close(); if (legacyRecords) lock(); };
    if (legacyRecords) dialog.addEventListener('cancel', () => lock());
    form.onsubmit = async event => {
        event.preventDefault();
        if (busy) return;
        const password = form.elements.password.value;
        if (password.length < 6 || password !== form.elements.confirm.value) {
            form.querySelector('[role=alert]').textContent = '主密码至少 6 个字符，两次输入须一致';
            return;
        }
        busy = true;
        try {
            if (legacyRecords) await createVault(password, true, legacyRecords);
            else {
                await unlockPassword(JSON.parse(snapshot), form.elements.current.value);
                await save(entries, {...vaultConfig, password:await passwordSlot(key, password)});
            }
            dialog.close();
            render();
            notice('主密码已保存');
        } catch (error) { form.querySelector('[role=alert]').textContent = error.message || '无法修改主密码，请检查当前主密码'; }
        finally { busy = false; }
    };
    openDialog(dialog);
}
function render() {
    if (lastRenderedUnlocked !== Boolean(key)) {
        lastRenderedUnlocked = Boolean(key);
        pendingBrowserPoll?.abort();
    }
    if (!picker && parentOrigin) window.parent.postMessage({type:'anno-vault-state', unlocked:Boolean(key)}, parentOrigin);
    root.replaceChildren();
    root.classList.toggle('locked', !key && !picker);
    notice('');
    if (picker) { renderPicker(); return; }
    if (!key) {
        const exists = storedVault !== null;
        let envelope;
        try { envelope = exists ? JSON.parse(storedVault) : null; } catch (_) { notice('密码本文件无法读取'); return; }
        const legacyTouch = envelope?.version === 1 && envelope.method === 'touch-id';
        const form = document.createElement('form');
        form.className = 'unlock';
        form.innerHTML = `<h2>${exists ? '解锁密码本' : '创建密码本'}</h2>
            ${legacyTouch ? '<p>请使用 Touch ID 解锁旧密码本并设置恢复主密码。</p>' : `
                <label>主密码<input name="master" type="password" autocomplete="${exists ? 'current-password' : 'new-password'}" required ${exists ? '' : 'minlength="6"'}></label>
                ${exists ? '' : '<label>确认主密码<input name="confirm" type="password" autocomplete="new-password" required></label><p>至少 6 个字符。请妥善保管主密码。</p>'}
                ${!exists && hasTouchId ? '<label class="touch-option"><input type="checkbox" name="touch">同时启用 Touch ID</label>' : ''}
                <button class="primary" type="submit">${exists ? '解锁' : '创建'}</button>`}`;
        const touchAvailable = hasTouchId && (legacyTouch || envelope?.touch);
        if (touchAvailable) {
            const touchButton = button('使用 Touch ID 解锁', async () => {
                if (busy) return;
                busy = touchButton.disabled = true;
                const stored = storedVault;
                try {
                    const deviceKey = await touchIdKey(false);
                    if (storedVault !== stored) return;
                    if (legacyTouch) {
                        const records = await unseal(envelope, deviceKey);
                        busy = false;
                        changePassword(records);
                        return;
                    }
                    const dataKey = await importDataKey(await decryptBytes(envelope.touch, deviceKey));
                    const unlocked = normalizeRecords(await unseal(envelope, dataKey));
                    key = dataKey; entries = unlocked; snapshot = stored;
                    vaultConfig = {password:envelope.password, touch:envelope.touch};
                    armLock(); render();
                } catch (error) { notice(error.message || 'Touch ID 解锁失败，请使用主密码'); }
                finally { busy = touchButton.disabled = false; }
            }, 'touch-unlock');
            form.insertBefore(touchButton, form.children[1] || null);
        }
        form.onsubmit = async event => {
            event.preventDefault();
            if (busy || legacyTouch) return;
            const password = form.elements.master.value;
            if (!exists && (password.length < 6 || password !== form.elements.confirm.value)) {
                notice('主密码至少 6 个字符，两次输入须一致'); return;
            }
            const submit = form.querySelector('[type=submit]');
            submit.disabled = busy = true;
            try {
                if (!exists) await createVault(password, Boolean(form.elements.touch?.checked));
                else if (envelope.version === 1) {
                    const oldKey = await deriveKey(password, base64ToBytes(envelope.salt));
                    await createVault(password, false, await unseal(envelope, oldKey));
                } else if (envelope.version === 2) {
                    const dataKey = await unlockPassword(envelope, password);
                    const unlocked = normalizeRecords(await unseal(envelope, dataKey));
                    if (storedVault !== savedAtRender) throw new Error('密码本已变更，请重新打开');
                    key = dataKey; entries = unlocked; snapshot = storedVault;
                    vaultConfig = {password:envelope.password,touch:envelope.touch};
                    armLock();
                } else throw new Error('密码本格式不受支持');
                render();
            } catch (_) { notice(exists ? '无法解锁，请检查主密码' : '无法创建密码本，请检查本地存储或 Touch ID'); }
            finally { submit.disabled = busy = false; }
        };
        const savedAtRender = storedVault;
        root.append(form);
        return;
    }

    const toolbar = document.createElement('div');
    toolbar.className = 'toolbar';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索账号';
    search.setAttribute('aria-label', '搜索账号');

    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.csv,text/csv';
    file.hidden = true;
    file.onchange = async () => {
        const csv = file.files[0];
        file.value = '';
        if (!csv || busy) return;
        busy = true;
        try {
            const imported = parseCsv(await csv.text());
            if (!imported.length) throw new Error('CSV 中没有可导入的账号');
            await save([...entries, ...imported]);
            render(); notice(`已导入 ${imported.length} 条`);
        } catch (error) { notice(error.message); }
        finally { busy = false; }
    };
    toolbar.append(button('新建账号', () => edit(), 'primary'),
        button('导入 CSV', () => { if (!busy) file.click(); }), file, search);
    const list = document.createElement('div');
    list.className = 'vault-columns';
    const populate = () => {
        list.replaceChildren();
        const query = search.value.trim().toLowerCase();
        for (const [system, label] of [['deep', '深绘'], ['pim', 'PIM']]) {
            const column = document.createElement('section');
            const heading = document.createElement('h2');
            heading.textContent = label;
            const rows = document.createElement('div');
            rows.className = 'entries';
            for (const item of entries) {
                if (item.system !== system || !item.account.toLowerCase().includes(query)) continue;
                const row = document.createElement('article');
                const title = button(item.account, () => edit(item), 'account-name');
                title.title = '编辑账号';
                const actions = document.createElement('div');
                actions.className = 'actions';
                actions.append(button('复制密码', () => copy(item.password), 'copy-password'),
                    moreActions('账号操作', [
                        button('复制账号', () => copy(item.account)),
                        button('复制账号和密码', () => copy(`${item.account}\n${item.password}`))
                    ]));
                row.append(title, actions);
                rows.append(row);
            }
            if (!rows.childElementCount) {
                const empty = document.createElement('p');
                empty.textContent = query ? '没有匹配的账号' : `还没有${label}账号`;
                rows.append(empty);
            }
            column.append(heading, rows);
            list.append(column);
        }
    };
    search.oninput = populate;
    root.append(toolbar, list);
    void refreshBrowserRequests();
    populate();
}

function vaultSettings() {
    if (busy) return;
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<h2>密码本设置</h2><div class="settings-actions"></div>';
    const actions = dialog.querySelector('.settings-actions');
    const timeout = document.createElement('label');
    timeout.className = 'idle-timeout';
    timeout.textContent = '闲置后自动锁定';
    const durationLabel = minutes => minutes === 0 ? '永不' : minutes < 60 ? minutes + ' 分钟' : minutes / 60 + ' 小时';
    const choices = document.createElement('div');
    choices.className = 'idle-select';
    const menu = document.createElement('div');
    menu.className = 'idle-menu';
    menu.popover = 'auto';
    const trigger = button(durationLabel(idleMinutes), () => {
        if (menu.matches(':popover-open')) {
            menu.hidePopover();
            return;
        }
        menu.showPopover();
        const rect = trigger.getBoundingClientRect();
        const below = innerHeight - rect.bottom;
        const above = rect.top;
        const upward = below < menu.offsetHeight + 8 && above > below;
        menu.style.maxHeight = Math.max(60, (upward ? above : below) - 12) + 'px';
        menu.style.minWidth = rect.width + 'px';
        menu.style.left = Math.max(4, rect.right - menu.offsetWidth) + 'px';
        menu.style.top = Math.max(4, upward ? rect.top - menu.offsetHeight - 4 : rect.bottom + 4) + 'px';
    });
    trigger.className = 'idle-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    menu.ontoggle = () => trigger.setAttribute('aria-expanded', String(menu.matches(':popover-open')));
    for (const minutes of idleChoices) {
        const option = button(durationLabel(minutes), () => {
            idleMinutes = minutes;
            armLock();
            trigger.textContent = durationLabel(minutes);
            menu.hidePopover();
            for (const item of menu.children) item.setAttribute('aria-pressed', String(Number(item.dataset.minutes) === minutes));
            window.parent.postMessage({type:'anno-vault-idle', minutes}, parentOrigin);
        });
        option.dataset.minutes = minutes;
        option.setAttribute('aria-pressed', String(minutes === idleMinutes));
        menu.append(option);
    }
    choices.append(trigger, menu);
    timeout.append(choices);
    actions.append(timeout);
    actions.append(button('修改主密码', () => { dialog.close(); changePassword(); }));
    if (hasTouchId || vaultConfig.touch) actions.append(button(vaultConfig.touch ? '移除 Touch ID 解锁' : '启用 Touch ID 解锁', async () => {
        if (busy) return;
        busy = true;
        try {
            const touch = vaultConfig.touch ? null : await wrapKey(key, await touchIdKey(true));
            await save(entries, {...vaultConfig, touch});
            dialog.close(); render(); notice(touch ? '已启用 Touch ID' : '已移除 Touch ID 解锁');
        } catch (error) { notice(error.message); }
        finally { busy = false; }
    }));
    const remove = button('删除密码本', async () => {
        if (busy) return;
        if (!remove.dataset.confirmed) {
            remove.dataset.confirmed = 'true';
            remove.textContent = '确认删除密码本';
            const warning = document.createElement('p');
            warning.textContent = '删除后，所有账号和密码将无法恢复。';
            actions.insertBefore(warning,remove);
            return;
        }
        busy = true;
        try { await storeEncrypted(null, snapshot); dialog.close(); accountCatalog = []; lock(); }
        catch (error) { notice(error.message); }
        finally { busy = false; }
    }, 'danger');
    actions.append(remove, button('关闭', () => dialog.close()));
    openDialog(dialog);
}

if (root) {
    const expectedParent = `${location.protocol}//${location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'}:${location.port}`;
    window.addEventListener('message', event => {
        if (event.source !== window.parent || event.origin !== expectedParent) return;
        if (event.data?.type === 'anno-vault-action' && !picker && vaultVisible) {
            checkDeadline();
            if (!key) return;
            if (event.data.action === 'settings') { armLock(); vaultSettings(); }
            if (event.data.action === 'lock') lock();
            return;
        }
        if (event.data?.type === 'anno-vault-visible') {
            vaultVisible = event.data.visible;
            checkDeadline();
            if (!vaultVisible) {
                root.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
                root.querySelectorAll(':popover-open').forEach(menu => menu.hidePopover());
            }
            return;
        }
        if (event.data?.type === 'anno-vault-theme') {
            const first = !parentOrigin;
            if (first && idleChoices.includes(event.data.idleMinutes)) idleMinutes = event.data.idleMinutes;
            if (first && typeof event.data.visible === 'boolean') vaultVisible = event.data.visible;
            parentOrigin = event.origin;
            hasTouchId = event.data.touchId === true;
            accountCatalog = Array.isArray(event.data.accounts) ? event.data.accounts : [];
            if (event.data.generator) generator = {...generator, ...event.data.generator};
            document.documentElement.dataset.theme = event.data.theme === 'dark' ? 'dark' : 'light';
            if (first || event.data.value !== storedVault || (picker && first)) {
                storedVault = event.data.value;
                lock();
            }
        } else if (event.data?.type === 'anno-vault-touch-id-result' && pendingTouchId?.requestId === event.data.requestId) {
            pendingTouchId.finish(event.data);
        } else if (event.data?.type === 'anno-vault-saved' && pendingWrite?.requestId === event.data.requestId) {
            pendingWrite.finish(event.data.ok);
        }
    });
    window.addEventListener('pagehide', lock);
    window.addEventListener('focus', checkDeadline);
    document.addEventListener('visibilitychange', checkDeadline);
    document.addEventListener('pointerdown', trackActivity, true);
    document.addEventListener('wheel', trackActivity, {passive:true});
    document.addEventListener('keydown', event => {
        trackActivity();
        if (picker && event.key === 'Escape' && parentOrigin) {
            window.parent.postMessage({type: 'anno-vault-close'}, parentOrigin);
        }
    });
    if (!picker) setInterval(refreshBrowserRequests, 1000);
    root.textContent = '正在打开密码本…';
}
