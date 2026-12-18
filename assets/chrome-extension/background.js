'use strict';
const sessions = new Map();
const picker = chrome.runtime.getURL('picker.html');

function originOf(url) {
    try {
        const parsed = new URL(url);
        return ['http:', 'https:'].includes(parsed.protocol) ? parsed.origin : null;
    } catch (_) { return null; }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    const handle = async () => {
        const now = Date.now();
        for (const [id, session] of sessions) if (session.expires <= now) sessions.delete(id);
        if (message.type === 'open' && sender.tab && originOf(sender.url)) {
            const id = crypto.randomUUID();
            sessions.set(id, {tabId: sender.tab.id, frameId: sender.frameId, site: originOf(sender.url), expires: now + 240000});
            return {id};
        }
        if (!sender.url?.startsWith(picker)) throw new Error('无效的扩展页面');
        if (message.type === 'launch') {
            const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
            const site = originOf(tab?.url);
            if (!tab || !site) throw new Error('请先打开需要填写账号的网页');
            const id = crypto.randomUUID();
            sessions.set(id,{tabId:tab.id,frameId:0,site,expires:now+240000});
            await chrome.tabs.sendMessage(tab.id,{type:'open-picker',id,site},{frameId:0});
            return {ok:true};
        }
        if (message.type === 'keepalive') {
            const session = sessions.get(message.id);
            if (!session || (sender.tab && sender.tab.id !== session.tabId)) throw new Error('填充会话已失效');
            return {ok:true};
        }
        if (message.type === 'context') {
            let session = sessions.get(message.id);
            if (!message.id) {
                const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
                const site = originOf(tab?.url);
                if (!tab || !site) throw new Error('请先打开需要填写账号的网页');
                const id = crypto.randomUUID();
                session = {tabId:tab.id,frameId:0,site,expires:now+240000};
                sessions.set(id,session);
                return {id,site};
            }
            if (!session || sender.tab?.id !== session.tabId) throw new Error('选择器已失效，请重新打开');
            return {id:message.id,site:session.site};
        }
        if (message.type === 'fill') {
            const session = sessions.get(message.id);
            if (!session || (sender.tab && sender.tab.id !== session.tabId)) throw new Error('填充会话已失效');
            const tab = await chrome.tabs.get(session.tabId);
            if (!tab || (tab.url && originOf(tab.url) !== session.site)) throw new Error('网页已切换，请重新选择');
            sessions.delete(message.id);
            const result = await chrome.tabs.sendMessage(session.tabId,{
                type:'fill', site:session.site, account:message.account, password:message.password
            }, {frameId:session.frameId});
            if (!result?.filled) throw new Error('未找到可填写的输入框');
            return {ok:true};
        }
        throw new Error('未知请求');
    };
    handle().then(respond,error=>respond({error:error.message}));
    return true;
});
