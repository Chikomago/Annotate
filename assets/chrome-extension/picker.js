'use strict';
const endpoint='http://127.0.0.1:45387/api/runtime/vault-browser/';
const status=document.getElementById('status');
const list=document.getElementById('accounts');
const search=document.getElementById('search');
let context;
let accounts=[];
let waiting=false;
let selectedSystem = "deep";
const systems = document.getElementById("systems");
async function api(action,data={}) {
    const response=await fetch(endpoint+action,{method:'POST',headers:{'Content-Type':'application/json','X-Anno-Extension':'1'},body:JSON.stringify(data),cache:'no-store'});
    const result=await response.json();
    if(!response.ok) throw new Error(result.error);
    return result;
}
function bytes(value){return Uint8Array.from(atob(value),ch=>ch.charCodeAt(0));}
function openUnlock(request, challenge) {
    const existing = document.getElementById('unlock');
    if (existing) return;
    const form = document.createElement('form');
    form.id = 'unlock';
    status.textContent = '';
    form.innerHTML = '<label>主密码<input type="password" autocomplete="current-password" required></label><button type="submit">解锁</button>';
    const password = form.querySelector('input');
    const submit = async (method) => {
        for (const button of form.querySelectorAll('button')) button.disabled = true;
        status.textContent = '';
        try {
            let packet;
            if (method === 'password') {
                const publicKey = await crypto.subtle.importKey('jwk', challenge.publicKey, {name:'RSA-OAEP',hash:'SHA-256'}, false, ['encrypt']);
                const temporary = await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
                const raw = new Uint8Array(await crypto.subtle.exportKey('raw',temporary));
                let wrapped;
                try { wrapped = await crypto.subtle.encrypt({name:'RSA-OAEP'},publicKey,raw); }
                finally { raw.fill(0); }
                const iv = crypto.getRandomValues(new Uint8Array(12));
                const data = await crypto.subtle.encrypt({name:'AES-GCM',iv},temporary,new TextEncoder().encode(password.value));
                const encode = value => btoa(String.fromCharCode(...new Uint8Array(value)));
                packet = {key:encode(wrapped),iv:encode(iv),data:encode(data)};
            }
            password.value = '';
            await api('unlock-submit', {...request,method,packet});
        } catch(error) {
            status.textContent = error.message;
            for (const button of form.querySelectorAll('button')) button.disabled = false;
        }
    };
    form.onsubmit = event => { event.preventDefault(); void submit('password'); };
    if (challenge.touch) {
        const touch = document.createElement('button');
        touch.type = 'button';
        touch.textContent = '使用 Touch ID';
        touch.onclick = () => submit('touch');
        form.append(touch);
    }
    list.hidden = true;
    search.hidden = true;
    systems.hidden = true;
    list.after(form);
    password.focus();
}

async function choose(account) {
    if(waiting)return;
    waiting=true;
    status.textContent='';
    try {
        const pair=await crypto.subtle.generateKey({name:'RSA-OAEP',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},false,['encrypt','decrypt']);
        const publicKey=await crypto.subtle.exportKey('jwk',pair.publicKey);
        const request=await api('request',{accountId:account.id,site:context.site,publicKey});
        const deadline=Date.now()+180000;
        let nextKeepalive = 0;
        while(Date.now()<deadline){
            if (Date.now() >= nextKeepalive) {
                const alive=await chrome.runtime.sendMessage({type:'keepalive',id:context.id});
                if(alive?.error)throw new Error(alive.error);
                nextKeepalive = Date.now() + 3000;
            }
            const result=await api('result',request);
            if (result.challenge) openUnlock(request, result.challenge);
            if (result.error) {
                status.textContent = result.error;
                document.querySelectorAll('#unlock button').forEach(button => button.disabled = false);
            }
            if(result.status==='denied')throw new Error('已拒绝填充请求');
            if(result.status==='approved'){
                const raw=new Uint8Array(await crypto.subtle.decrypt({name:'RSA-OAEP'},pair.privateKey,bytes(result.packet.key)));
                let key;
                try{key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['decrypt']);}finally{raw.fill(0);}
                const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(result.packet.iv)},key,bytes(result.packet.data));
                const credentials=JSON.parse(new TextDecoder().decode(plain));
                const filled=await chrome.runtime.sendMessage({type:'fill',id:context.id,...credentials});
                if(filled?.error)throw new Error(filled.error);
                status.textContent='已填充';
                if(window.top===window)window.close();
                return;
            }
            await new Promise(resolve=>setTimeout(resolve,200));
        }
        throw new Error('填充请求已超时，请重新选择');
    } catch(error){status.textContent=error.message;}
    finally{waiting=false;document.getElementById('unlock')?.remove();list.hidden=false;search.hidden=false;systems.hidden=false;}
}
function render(){
    list.replaceChildren();
    const query=search.value.trim().toLowerCase();
    for(const item of accounts.filter(item=>item.system===selectedSystem && item.account.toLowerCase().includes(query))){
        const button=document.createElement('button');
        const name=document.createElement('span');name.textContent=item.account;
        button.append(name);
        button.onclick=event=>{if(event.isTrusted)void choose(item);};
        list.append(button);
    }
    if(!list.childElementCount)list.textContent='暂无账号';
}
(async()=>{
    try{
        const id = new URLSearchParams(location.search).get('id');
        if (!id) {
            const launched = await chrome.runtime.sendMessage({type:'launch'});
            if (launched?.error) throw new Error(launched.error);
            window.close();
            return;
        }
        context=await chrome.runtime.sendMessage({type:'context',id});
        if(context?.error)throw new Error(context.error);
        accounts=(await api('accounts')).accounts;
        render();
        search.oninput=render;
        systems.addEventListener('click', event => {
            const tab = event.target.closest('[data-system]');
            if (!tab || waiting) return;
            selectedSystem = tab.dataset.system;
            for (const item of systems.children) item.setAttribute('aria-pressed', String(item === tab));
            render();
        });
    }catch(error){status.textContent=error.message==='Failed to fetch'?'请先打开正在运行的 Anno。':error.message;}
})();
