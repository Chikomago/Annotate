'use strict';
let currentField;
let panel;
let toolbarPanel = false;
const host = document.createElement('div');
host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;display:none';
const shadow = host.attachShadow({mode:'closed'});
const style = document.createElement('style');
style.textContent = 'button[hidden]{display:none}button{display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid #ccd6e0;border-radius:7px;background:#fff;color:#106099;cursor:pointer;font:18px system-ui;}iframe{position:absolute;right:0;top:34px;width:320px;height:370px;border:1px solid #ccd6e0;border-radius:10px;background:#fff;box-shadow:0 8px 24px #18253533;}';
const trigger = document.createElement('button');
trigger.type = 'button';
const icon = document.createElement('img');
icon.src = chrome.runtime.getURL('icon-32.png');
icon.alt = '';
icon.width = 20;
icon.height = 20;
trigger.append(icon);
trigger.title = 'Anno 密码本';
trigger.setAttribute('aria-label','打开 Anno 密码本');
shadow.append(style,trigger);
document.documentElement.append(host);
const isLoginField = field => field instanceof HTMLInputElement && !field.disabled && !field.readOnly &&
    (field.type === 'password' || field.type === 'email' || ['username','current-password','new-password'].includes(field.autocomplete) ||
    (['text','tel'].includes(field.type) && /user|account|login|email|phone|账号|用户名/i.test(`${field.name} ${field.id} ${field.placeholder}`)));
function position() {
    if (toolbarPanel && panel) {
        host.style.left = 'auto';
        host.style.top = '12px';
        host.style.right = '12px';
        return;
    }
    host.style.right = 'auto';
    if (!currentField?.isConnected) {
        if (panel) return;
        return hide();
    }
    const rect = currentField.getBoundingClientRect();
    host.style.left = `${Math.max(2, Math.min(innerWidth-30, rect.right-30))}px`;
    host.style.top = `${Math.max(2, Math.min(innerHeight-30, rect.top+(rect.height-28)/2))}px`;
    if (panel) {
        const rect = host.getBoundingClientRect();
        const width = Math.min(320, innerWidth - 16);
        const above = rect.top;
        const below = innerHeight - rect.bottom;
        const opensAbove = below < 380 && above > below;
        const height = Math.min(370, Math.max(100, (opensAbove ? above : below) - 12));
        Object.assign(panel.style, {
            position:'fixed', width:width+'px', height:height+'px',
            left:Math.max(8, Math.min(innerWidth - width - 8, rect.right - width))+'px',
            right:'auto', top:(opensAbove ? Math.max(8, rect.top - height - 6) : rect.bottom + 6)+'px',
            bottom:'auto'
        });
    }
}
function closePanel() { panel?.remove(); panel = null; toolbarPanel = false; trigger.hidden = false; if (currentField?.isConnected) position(); else host.style.display = 'none'; }
function hide() { closePanel(); host.style.display = 'none'; currentField = null; }
document.addEventListener('focusin',event => {
    if (isLoginField(event.target)) {
        currentField = event.target;
        host.style.display = 'block';
        position();
    } else if (event.target !== host) hide();
},true);
document.addEventListener('pointerdown',event => {
    if (event.target !== host && event.target !== currentField) closePanel();
},true);
window.addEventListener('scroll',position,true);
window.addEventListener('resize',position);
trigger.addEventListener('pointerdown',event=>event.preventDefault());
function openPanel(id, fromToolbar = false) {
    closePanel();
    toolbarPanel = fromToolbar;
    panel = document.createElement('iframe');
    panel.title = 'Anno 密码本';
    panel.src = chrome.runtime.getURL('picker.html') + '?id=' + encodeURIComponent(id);
    host.style.display = 'block';
    if (fromToolbar) {
        trigger.hidden = true;
        Object.assign(panel.style, {position:'fixed', top:'12px', right:'12px', left:'auto', bottom:'auto', width:'min(320px, calc(100vw - 24px))', height:'min(370px, calc(100vh - 24px))'});
        shadow.append(panel);
        position();
        return;
    }
    if (currentField?.isConnected) position();
    else {
        host.style.left = `${innerWidth-34}px`;
        host.style.top = '24px';
    }
    shadow.append(panel);
    position();
}
trigger.addEventListener('click',async event => {
    if (!event.isTrusted) return;
    if (panel) return closePanel();
    const result = await chrome.runtime.sendMessage({type:'open'});
    if (result?.id) openPanel(result.id);
});
function setField(field,value) {
    if (!field || field.disabled || field.readOnly) return;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);
    field.dispatchEvent(new Event('input',{bubbles:true}));
    field.dispatchEvent(new Event('change',{bubbles:true}));
}
chrome.runtime.onMessage.addListener((message,sender,respond) => {
    if (sender.id !== chrome.runtime.id || message.site !== location.origin) return;
    if (message.type === 'open-picker') {
        if (isLoginField(document.activeElement)) currentField = document.activeElement;
        openPanel(message.id, true);
        respond({opened:true});
        return;
    }
    if (message.type !== 'fill') return;
    const fields = [...document.querySelectorAll('input')].filter(field=>isLoginField(field)&&field.getClientRects().length);
    const active = currentField?.isConnected ? currentField : document.activeElement;
    const scope = active instanceof HTMLInputElement ? active.form : null;
    const candidates = scope ? fields.filter(field=>field.form===scope) : fields;
    const password = active?.type === 'password' ? active : candidates.find(field=>field.type==='password' && field.autocomplete!=='new-password');
    const account = active instanceof HTMLInputElement && active.type!=='password' && isLoginField(active) ? active : candidates.find(field=>field.type!=='password');
    if (account) setField(account,message.account);
    if (password) setField(password,message.password);
    hide();
    respond({filled:Boolean(account||password)});
});
