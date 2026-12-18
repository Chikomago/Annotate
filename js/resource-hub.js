/* Shared entry for independent scripts, knowledge, and disk files. */
const ResourceHub = {
    tabs: { scripts: '话术', knowledge: '知识库', delivery: '交付截图', vault: '密码本' },
    selected(value) { return Object.prototype.hasOwnProperty.call(this.tabs, value) ? value : 'scripts'; },
    searchKey: 'resourceHubSearch',
    timeKey: 'resourceHubTime',
    search() { return sessionStorage.getItem(this.searchKey) || ''; },
    time() { return sessionStorage.getItem(this.timeKey) || ''; },
    view(value = 'scripts', app) {
        const tab = this.selected(value);
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const tabBar = `<nav role="tablist" aria-label="资料库内容" class="workspace-tabs workspace-segment-tabs">${Object.entries(this.tabs).map(([key, label]) => `<a role="tab" aria-selected="${tab === key}" href="#resources?tab=${key}" data-resource-tab="${key}">${label}</a>`).join('')}</nav>`;
        if (tab === 'delivery') return this.deliveryView(tabBar, app);
        if (tab === 'vault') return BusinessProjects.shell('资料库', `<div class="vault-header-actions">
            ${[['settings','settings','密码本设置'],['extension','extension','安装 Chrome 扩展'],['lock','lock','锁定']].map(([action,icon,label]) => `<button type="button" class="workspace-action delivery-export-button" data-vault-action="${action}" ${action === 'extension' ? '' : 'disabled'}><span class="material-symbols-outlined" aria-hidden="true">${icon}</span>${label}</button>`).join('')}
            </div>`, `<div class="workspace-resources">${tabBar}
            <div class="workspace-vault-frame" data-password-vault></div></div>`);
        const entries = BusinessContent.entries().filter(entry => entry.type === tab)
            .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        const create = BusinessProjects.button(`新建${this.tabs[tab]}`, 'new-resource');
        const action = tab === 'knowledge' ? `<div class="knowledge-actions"><label class="workspace-secondary knowledge-upload"><input type="file" accept=".md,.markdown,.docx" data-knowledge-import><span>导入文档</span></label>${create}</div>` : create;
        const toolbar = `<div class="workspace-toolbar workspace-resource-toolbar">
            <label class="workspace-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input data-resource-search type="search" value="${escape(this.search())}" aria-label="搜索${this.tabs[tab]}" placeholder="搜索${this.tabs[tab]}"></label>
            <select data-resource-time aria-label="筛选修改时间"><option value="">全部时间</option><option value="7" ${this.time() === '7' ? 'selected' : ''}>近7天</option><option value="30" ${this.time() === '30' ? 'selected' : ''}>近30天</option></select>
        </div>`;
        const empty = tab === 'scripts' ? '还没有话术，可以先新建一条。' : '新建或导入一份文档，开始积累知识。';
        const body = `<div id="resource-list" class="workspace-resource-grid">${entries.map(entry => BusinessContent.entryCard(entry)).join('') || `<p class="workspace-resource-empty">${empty}</p>`}</div><p id="resource-filter-empty" class="hidden workspace-resource-empty">没有符合条件的${this.tabs[tab]}。</p>`;
        return BusinessProjects.shell('资料库', action, `<div class="workspace-resources"><div class="workspace-resource-controls">${tabBar}${toolbar}</div>${body}</div>`);
    },
    bind(value, app) {
        const tab = this.selected(value);
        const root = document.getElementById('business-root');
        if (!root) return;
        if (tab === 'delivery') return this.bindDelivery(root, app);
        if (tab === 'vault') {
            app.disposePasswordVault?.();
            app.disposePasswordVault = this.showVault(root.querySelector('[data-password-vault]'));
            return;
        }
        root.addEventListener('click', event => {
            if (event.target.closest('[data-business-action="new-resource"]')) BusinessContent.showForm(tab, app);
            const card = event.target.closest('[data-content-id]');
            if (card) {
                const entry = BusinessContent.entries().find(item => item.id === card.dataset.contentId);
                if (entry && tab === 'knowledge') KnowledgeDocuments.open(app, entry);
                else if (entry) BusinessContent.showForm(tab, app, entry);
            }
        });
        root.querySelector('[data-resource-search]')?.addEventListener('input', event => {
            sessionStorage.setItem(this.searchKey, event.target.value);
            this.applyFilters(root);
        });
        WorkspaceForm.enhance(root, '[data-resource-time]');
        root.querySelector('[data-resource-time]')?.addEventListener('change', event => {
            sessionStorage.setItem(this.timeKey, event.target.value);
            this.applyFilters(root);
        });
        const refresh = event => {
            if (!root.isConnected) { window.removeEventListener('storage', refresh); return; }
            if (event.key === BusinessContent.storageKey) app.router.reload();
        };
        window.addEventListener('storage', refresh);
        this.applyFilters(root);
        if (tab === 'knowledge') {
            BusinessContent.loadKnowledgeImages(root, app);
            root.querySelector('[data-knowledge-import]').addEventListener('change', event => {
                const file = event.target.files[0];
                event.target.value = '';
                if (file) KnowledgeDocuments.import(app, file);
            });
        }
    },
    vaultEnvelope: null,
    async initVaultStorage() {
        try {
            const response = await fetch('/api/runtime/vault-browser/envelope', {cache:'no-store'});
            if (!response.ok) throw new Error('无法读取密码本');
            this.vaultEnvelope = (await response.json()).value;
            const legacy = localStorage.getItem('annoPasswordVaultV1');
            if (this.vaultEnvelope === null && legacy) {
                if (!await this.writeVaultEnvelope(legacy, null)) throw new Error('密码本迁移失败');
            }
            if (legacy && legacy === this.vaultEnvelope) localStorage.removeItem('annoPasswordVaultV1');
        } catch(error) { console.error(error.message); }
    },
    async writeVaultEnvelope(value, previous) {
        const response = await fetch('/api/runtime/vault-browser/envelope', {
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({value,previous})
        });
        if (!response.ok) return false;
        this.vaultEnvelope = (await response.json()).value;
        return true;
    },
    initVaultSession() {
        // Keep the isolated document alive across route changes. Moving an iframe reloads it.
        if (!this.vaultFrame) {
            const frame = document.createElement('iframe');
            frame.title = '密码本';
            frame.allow = 'clipboard-write';
            frame.className = 'vault-session';
            frame.hidden = true;
            document.body.append(frame);
            this.mountVault(frame);
            this.vaultFrame = frame;
        }
        return this.vaultFrame;
    },
    showVault(slot) {
        const frame = this.initVaultSession();
        const place = () => {
            const rect = slot.getBoundingClientRect();
            Object.assign(frame.style, {
                left: rect.left + 'px', top: rect.top + 'px',
                width: rect.width + 'px', height: rect.height + 'px'
            });
        };
        const observer = new ResizeObserver(place);
        observer.observe(slot);
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
        place();
        frame.hidden = false;
        const notify = visible => frame.contentWindow?.postMessage({type:'anno-vault-visible', visible}, new URL(frame.src).origin);
        notify(true);
        const actions = [...document.querySelectorAll('[data-vault-action]')];
        const update = () => actions.forEach(button => {
            button.disabled = button.dataset.vaultAction !== 'extension' && !this.vaultUnlocked;
        });
        this.updateVaultActions = update;
        update();
        actions.forEach(button => {
            button.onclick = () => {
                const action = button.dataset.vaultAction;
                if (action === 'extension') return this.showExtensionHelp();
                frame.contentWindow?.postMessage({type:'anno-vault-action', action}, new URL(frame.src).origin);
            };
        });
        return () => {
            frame.hidden = true;
            notify(false);
            this.clearVaultShade?.();
            observer.disconnect();
            window.removeEventListener('scroll', place, true);
            window.removeEventListener('resize', place);
        };
    },
    mountVault(frame, onSelect, onClose, system) {
        const url = new URL('/assets/password-vault.html', location.origin);
        url.hostname = location.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
        if (onSelect) { url.searchParams.set('pick', '1'); if (system) url.searchParams.set('system', system); }
        const listeners = new AbortController();
        const {signal} = listeners;
        const touchId = Boolean(window.__TAURI_INTERNALS__ && /Mac/.test(navigator.platform));
        const preferencesKey = 'annoVaultGenerator';
        const readAccounts = () => {
            try { return (JSON.parse(this.vaultEnvelope)?.accounts || []).map(({id,account,system}) => ({id,account,system})); }
            catch (_) { return []; }
        };
        const theme = () => {
            let generator, idleMinutes;
            try {
                generator = JSON.parse(localStorage.getItem(preferencesKey));
                const savedIdle = localStorage.getItem('annoVaultIdleMinutes');
                idleMinutes = savedIdle === null ? undefined : Number(savedIdle);
            } catch (_) {}
            frame.contentWindow?.postMessage({
                type: 'anno-vault-theme', theme: document.documentElement.dataset.theme, touchId,
                value: onSelect ? null : this.vaultEnvelope, accounts: readAccounts(), generator, idleMinutes, visible:!frame.hidden
            }, url.origin);
        };
        let shade;
        const removeShade = () => { shade?.remove(); shade = null; };
        if (!onSelect) this.clearVaultShade = removeShade;
        const placeShade = () => {
            if (!shade) return;
            const rect = frame.getBoundingClientRect();
            const cuts = [[0,0,innerWidth,rect.top],[0,rect.top,rect.left,rect.height],
                [rect.right,rect.top,innerWidth-rect.right,rect.height],[0,rect.bottom,innerWidth,innerHeight-rect.bottom]];
            [...shade.children].forEach((part,index) => {
                const [x,y,w,h] = cuts[index];
                Object.assign(part.style,{left:`${x}px`,top:`${y}px`,width:`${Math.max(0,w)}px`,height:`${Math.max(0,h)}px`});
            });
        };
        window.addEventListener('resize', placeShade, {signal});
        window.addEventListener('scroll', placeShade, {signal,capture:true});
        frame.addEventListener('load', theme, {signal});
        const appearance = new MutationObserver(theme);
        appearance.observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
        window.addEventListener('message', async event => {
            if (event.source !== frame.contentWindow || event.origin !== url.origin) return;
            const message = event.data;
            if (!onSelect && message?.type === 'anno-vault-state') {
                this.vaultUnlocked = message.unlocked === true;
                this.updateVaultActions?.();
            }
            if (onSelect && message?.type === 'anno-vault-account' && typeof message.account === 'string') {
                onSelect(message.account);
            }
            if (onClose && message?.type === 'anno-vault-close') onClose();
            if (message?.type === 'anno-vault-touch-id' && touchId && (!onSelect || !message.create)) {
                const reply = result => frame.contentWindow?.postMessage({
                    type: 'anno-vault-touch-id-result', requestId: message.requestId, ...result
                }, url.origin);
                void window.__TAURI_INTERNALS__.invoke('anno_vault_touch_id', {
                    publicKey: message.publicKey, create: message.create === true
                }).then(value => reply({value}), error => reply({error: String(error)}));
                return;
            }
            if (!onSelect && message?.type === 'anno-vault-modal') {
                if (frame.hidden) return;
                removeShade();
                if (message.open) {
                    shade = document.createElement('div');
                    shade.className = 'password-vault-shade';
                    for (let i=0;i<4;i++) shade.append(document.createElement('div'));
                    document.body.append(shade);
                    placeShade();
                }
            }
            if (!onSelect && message?.type === 'anno-vault-idle') {
                localStorage.setItem('annoVaultIdleMinutes', String(message.minutes));
            }
            if (!onSelect && message?.type === 'anno-vault-generator') {
                const value = message.value;
                const options = {length:Math.max(6,Math.min(128,Number(value?.length)||20))};
                for (const field of ['lower','upper','numbers','symbols']) options[field] = Boolean(value?.[field]);
                localStorage.setItem(preferencesKey, JSON.stringify(options));
            }
            if (!onSelect && message?.type === 'anno-vault-extension-help') {
                void this.showExtensionHelp();
            }
            if (message?.type !== 'anno-vault-save' || onSelect || (message.value !== null && typeof message.value !== 'string')) return;
            let ok = false;
            try {
                if (this.vaultEnvelope === message.previous) {
                    if (message.value === null) {
                        ok = await this.writeVaultEnvelope(null, message.previous);
                    } else {
                        const envelope = JSON.parse(message.value);
                        const isCipher = object => typeof object?.iv === 'string' && typeof object?.data === 'string'
                            && [object.iv,object.data].every(field => /^[A-Za-z0-9+/]+=*$/.test(field));
                        if (envelope.version === 2 && isCipher(envelope) && isCipher(envelope.password) &&
                            typeof envelope.password.salt === 'string' && (!envelope.touch || isCipher(envelope.touch)) &&
                            Array.isArray(envelope.accounts) && envelope.accounts.every(item => typeof item.id === 'string'
                                && typeof item.account === 'string' && ['pim','deep'].includes(item.system))) {
                            ok = await this.writeVaultEnvelope(message.value, message.previous);
                        }
                    }
                }
            } catch (_) { /* Preserve the existing encrypted record. */ }
            if (ok) {
                this.publishVaultCatalog();
                if (touchId && message.previous) {
                    const previous = JSON.parse(message.previous);
                    const current = message.value ? JSON.parse(message.value) : null;
                    if ((previous.touch || previous.method === 'touch-id') && !current?.touch) {
                        await window.__TAURI_INTERNALS__.invoke('anno_vault_forget_device_key').catch(() => {});
                    }
                }
            }
            frame.contentWindow?.postMessage({type: 'anno-vault-saved', requestId: message.requestId, ok}, url.origin);
        }, {signal});
        frame.src = url.href;
        return () => { listeners.abort(); appearance.disconnect(); removeShade(); frame.remove(); };
    },
    pickVaultAccount(input, trigger, system, append = false) {
        if (trigger.getAttribute('aria-expanded') === 'true') {
            trigger.closeVaultPicker?.();
            return;
        }
        this.closeAccountPicker?.();
        const panel = document.createElement('div');
        panel.className = 'workspace-vault-picker';
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-label', '从密码本选取账号');
        panel.innerHTML = '<iframe title="密码本账号列表"></iframe>';
        (trigger.closest('.workspace-form-dialog') || document.body).append(panel);
        trigger.setAttribute('aria-expanded', 'true');
        const events = new AbortController();
        const {signal} = events;
        const close = () => {
            events.abort();
            dispose();
            panel.remove();
            trigger.setAttribute('aria-expanded', 'false');
            delete trigger.closeVaultPicker;
            if (this.closeAccountPicker === close) this.closeAccountPicker = null;
        };
        const dispose = this.mountVault(panel.querySelector('iframe'), account => {
            input.value = append && input.value ? [...new Set([...input.value.split('\n'), account])].join('\n') : account;
            input.dispatchEvent(new Event('change', {bubbles:true}));
            close();
            input.focus();
        }, () => { close(); trigger.focus(); }, system);
        trigger.closeVaultPicker = close;
        this.closeAccountPicker = close;
        const position = () => {
            const field = input.getBoundingClientRect();
            const below = innerHeight - field.bottom - 12;
            const above = field.top - 12;
            const openAbove = below < 240 && above > below;
            const height = Math.min(300, openAbove ? above : below);
            const width = Math.min(innerWidth - 24, Math.max(field.width, 290));
            panel.style.width = `${width}px`;
            panel.style.height = `${Math.max(0, height)}px`;
            panel.style.left = `${Math.min(field.left, innerWidth - width - 12)}px`;
            panel.style.top = `${openAbove ? field.top - height - 6 : field.bottom + 6}px`;
        };
        position();
        window.addEventListener('resize', position, {signal});
        window.addEventListener('scroll', position, {signal, capture: true});
        document.addEventListener('pointerdown', event => {
            if (!panel.contains(event.target) && !trigger.contains(event.target)) close();
        }, {signal, capture: true});
        document.addEventListener('keydown', event => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
            trigger.focus();
        }, {signal, capture: true});
    },
    publishVaultCatalog() {
        let accounts = [];
        try { accounts = (JSON.parse(this.vaultEnvelope)?.accounts || []).map(({id,account,system}) => ({id,account,system})); } catch (_) {}
        this.catalogQueue = (this.catalogQueue || Promise.resolve()).catch(() => {}).then(() =>
            fetch('/api/runtime/vault-browser/catalog', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({accounts})})
        ).catch(() => {});
    },
    async showExtensionHelp() {
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = WorkspaceForm.dialog('vault-extension-title','安装 Chrome 扩展',`
            <ol class="vault-extension-guide">
                <li>下载扩展 ZIP 并解压，在 Chrome 中打开 <a href="chrome://extensions/" data-chrome-extensions class="workspace-text-link">chrome://extensions/</a>。</li>
                <li>开启右上角的开发者模式。</li>
                <li>点击「加载已解压的扩展程序」，选择解压后包含 manifest.json 的文件夹。</li>
                <li>在账号或密码输入框旁点击密码本图标，或按 Cmd/Ctrl + Shift + L 呼出选择器。</li>
                <li>已解锁时直接填充，锁定时在扩展中使用主密码或 Touch ID 解锁。</li>
            </ol><div class="vault-download-result"><p role="alert"></p><button type="button" class="workspace-text-link" data-extension-folder hidden>打开文件夹</button></div>`, '<button type="button" class="workspace-action delivery-export-button" data-open-extension><span class="material-symbols-outlined" aria-hidden="true">download</span>下载扩展</button>');
        const close = () => {
            document.removeEventListener('keydown', onKey);
            overlay.remove();
        };
        const onKey = event => {
            if (event.key === 'Escape') { event.preventDefault(); close(); }
        };
        document.addEventListener('keydown', onKey);
        overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-close]')) close(); });
        const status = overlay.querySelector('[role=alert]');
        overlay.querySelector('[data-chrome-extensions]').onclick = async event => {
            event.preventDefault();
            try {
                const response = await fetch('/api/runtime/vault-browser/extension-open', {method:'POST'});
                if (!response.ok) throw new Error((await response.json()).error);
            } catch (error) { status.textContent = error.message; }
        };
        const folder = overlay.querySelector('[data-extension-folder]');
        folder.onclick = async () => {
            try {
                const response = await fetch(`/api/runtime/exports/${folder.dataset.exportId}/folder`, {method:'POST'});
                if (!response.ok) throw new Error((await response.json()).error);
            } catch (error) { status.textContent = error.message; }
        };
        const download = overlay.querySelector('[data-open-extension]');
        download.onclick = async () => {
            download.disabled = true;
            try {
                const response = await fetch('/api/runtime/vault-browser/extension-download', {method:'POST'});
                const result = await response.json();
                if (!response.ok) throw new Error(result.error);
                folder.dataset.exportId = result.id;
                folder.hidden = false;
                status.textContent = '已保存到下载目录 · ' + result.path.split(/[\\/]/).pop();
            } catch (error) { status.textContent = error.message; }
            finally { download.disabled = false; }
        };
        document.body.append(overlay);
        overlay.querySelector('[data-open-extension]').focus({preventScroll:true});
    },
    deliveryStorageKey: 'deliveryScreenshotsV1',
    standaloneDeliveries() {
        return BusinessProjects.read(this.deliveryStorageKey, []);
    },
    saveStandaloneDeliveries(records) {
        (globalThis.AnnoRecords || localStorage).setItem(this.deliveryStorageKey, JSON.stringify(records));
    },
    uploadDelivery(app) {
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = WorkspaceForm.dialog('standalone-delivery-title','上传截图', `
            <label>名称<input name="name" required></label>
            ${BusinessProjects.deliveryField()}
            <p role="alert"></p>`, '<button type="button" data-close>取消</button><button type="submit">保存</button>');
        const error = overlay.querySelector('[role=alert]');
        let saving = false;
        const field = BusinessProjects.bindDeliveryField(overlay, app.projectManager, null, error, () => saving);
        const close = () => {
            if (saving) return;
            document.removeEventListener('keydown', onKey);
            field.close();
            overlay.remove();
        };
        const onKey = event => {
            if (event.key === 'Escape' && !field.isPreviewOpen()) {
                event.preventDefault();
                close();
            }
        };
        document.addEventListener('keydown', onKey);
        overlay.querySelectorAll('[data-close]').forEach(button => button.onclick = close);
        overlay.onclick = event => { if (event.target === overlay) close(); };
        overlay.querySelector('form').onsubmit = async event => {
            event.preventDefault();
            if (saving) return;
            const name = event.currentTarget.elements.name.value.trim();
            if (!name) { error.textContent = '请输入名称'; return; }
            const submit = event.currentTarget.querySelector('[type=submit]');
            saving = submit.disabled = true;
            try {
                const data = await field.save();
                if (!data.deliveryScreenshots.length) throw new Error('请选择截图');
                const records = this.standaloneDeliveries();
                this.saveStandaloneDeliveries([...records, {id:crypto.randomUUID(), name, ...data}]);
                await globalThis.AnnoRecords?.flush(this.deliveryStorageKey);
                saving = false;
                close();
                app.router.reload();
            } catch (failure) { error.textContent = failure.message; }
            finally { saving = submit.disabled = false; }
        };
        document.body.append(overlay);
        overlay.querySelector('[name=name]').focus();
    },
    async deleteDelivery(app, entry) {
        const id = entry.key.slice(entry.type.length + 1);
        const changes = {deliveryScreenshots:[], deliveryScreenshotMonth:null};
        if (entry.type === 'standalone') {
            const records = this.standaloneDeliveries();
            const record = records.find(item => item.id === id);
            if (record?.deliveryScreenshots?.at(-1) !== entry.id) return false;
            this.saveStandaloneDeliveries(records.filter(item => item.id !== id));
            await BusinessProjects.removeReplacedDeliveryImages(app, record, changes, this.deliveryStorageKey);
        } else if (entry.type === 'task') {
            const task = app.projectManager.loadProject(id);
            if (task?.deliveryScreenshots?.at(-1) !== entry.id) return false;
            if (!BusinessProjects.updateTask(app, id, changes)) throw new Error('任务截图移除失败');
            await BusinessProjects.removeReplacedDeliveryImages(app, task, changes, app.projectManager.storageKey);
        } else {
            const projects = BusinessProjects.projects();
            const project = projects.find(item => item.id === id);
            if (project?.deliveryScreenshots?.at(-1) !== entry.id) return false;
            if (!BusinessProjects.save(projects.map(item => item.id === id ? {...item, ...changes} : item))) throw new Error('项目截图移除失败');
            await BusinessProjects.removeReplacedDeliveryImages(app, project, changes, BusinessProjects.storageKey);
        }
        return true;
    },
    deliveryEntries(app) {
        const records = [
            ...this.standaloneDeliveries().map(record => ({record, type:'standalone', name:record.name})),
            ...BusinessProjects.projects().map(record => ({record, type: 'project', name: BusinessProjects.projectName(record)})),
            ...(app?.projectManager?.listProjects() || []).map(record => ({record, type: 'task', name: record.name || '未命名制版任务'}))
        ];
        return records.flatMap(({record, type, name}) => {
            const month = record.deliveryScreenshotMonth || (record.updatedAt || record.createdAt || '').slice(0, 7);
            const id = record.deliveryScreenshots?.at(-1);
            return id ? [{key: `${type}:${record.id}`, id, name, type, month}] : [];
        }).sort((a, b) => b.month.localeCompare(a.month) || a.type.localeCompare(b.type) || a.name.localeCompare(b.name, 'zh-CN'));
    },
    deliveryView(tabBar, app) {
        const entries = this.deliveryEntries(app);
        const months = [...new Set(entries.map(entry => entry.month))];
        const escape = BusinessProjects.escape;
        const types = {task: '制版任务', project: '项目', standalone: '独立截图'};
        const groups = Object.entries(types).map(([type, label]) => `
            <section data-delivery-type="${type}">
                <h2>${label}</h2>
                ${months.map(month => {
                    const rows = entries.filter(entry => entry.month === month && entry.type === type);
                    if (!rows.length) return '';
                    return `<div data-delivery-month="${escape(month)}">
                    <div class="delivery-month-heading"><h3>${escape(month || '未记录月份')}</h3><label class="delivery-library-toolbar"><input type="checkbox" data-delivery-all aria-label="全选 ${escape(label)} ${escape(month)}">全选</label></div>
                    ${rows.map(entry => `<article class="delivery-library-row">
                        <input type="checkbox" data-delivery-key="${escape(entry.key)}" aria-label="选择 ${escape(entry.name)}">
                        <button type="button" class="delivery-library-image" data-delivery-preview="${escape(entry.key)}" aria-label="预览 ${escape(entry.name)}">
                            <span class="material-symbols-outlined" aria-hidden="true">image</span>
                            <img alt="" hidden>
                        </button>
                        <div class="delivery-library-name">${escape(entry.name)}</div>
                    </article>`).join('')}
                    </div>`;
                }).join('')}
                <p data-delivery-empty class="workspace-resource-empty" hidden></p>
            </section>`).join('');
        return BusinessProjects.shell('资料库', '<button type="button" class="workspace-action delivery-export-button" data-delivery-export disabled><span class="material-symbols-outlined" aria-hidden="true">download</span>导出截图</button>',
            `<div class="workspace-resources"><div class="workspace-resource-controls">${tabBar}</div>
            <div class="delivery-library-controls">
                <div class="delivery-library-toolbar">
                    <button type="button" class="workspace-secondary" data-delivery-upload-new><span class="material-symbols-outlined" aria-hidden="true">upload</span>上传截图</button>
                </div>
                <div class="workspace-resource-toolbar delivery-library-filters">
                    <label class="workspace-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input type="search" data-delivery-search aria-label="搜索交付截图" placeholder="搜索名称"></label>
                    <select data-delivery-month-filter aria-label="筛选月份"><option value="">全部月份</option>${months.filter(Boolean).map(month => `<option>${escape(month)}</option>`).join('')}</select>
                    <button type="button" class="workspace-secondary delivery-delete-button" data-delivery-delete disabled><span class="material-symbols-outlined" aria-hidden="true">delete</span>删除</button>
                </div>
            </div>
            <div class="delivery-library-list">${groups}</div></div>`);
    },
    bindDelivery(root, app) {
        const entries = new Map(this.deliveryEntries(app).map(entry => [entry.key, entry]));
        const rows = [...root.querySelectorAll('[data-delivery-key]')];
        const monthSelectors = [...root.querySelectorAll('[data-delivery-all]')];
        const month = root.querySelector('[data-delivery-month-filter]');
        const search = root.querySelector('[data-delivery-search]');
        const button = root.querySelector('[data-delivery-export]');
        const remove = root.querySelector('[data-delivery-delete]');
        root.querySelector('[data-delivery-upload-new]').onclick = () => this.uploadDelivery(app);
        const dialog = document.createElement('dialog');
        dialog.className = 'task-delivery-preview';
        dialog.setAttribute('aria-label', '交付截图预览');
        const fullImage = document.createElement('img');
        dialog.append(fullImage);
        root.append(dialog);
        let previewUrl;
        let previewRequest = 0;
        const clearPreview = () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = null;
            fullImage.removeAttribute('src');
        };
        dialog.addEventListener('close', clearPreview);
        dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
        const thumbnails = new IntersectionObserver(items => {
            for (const item of items) {
                if (!item.isIntersecting) continue;
                const button = item.target;
                thumbnails.unobserve(button);
                const entry = entries.get(button.dataset.deliveryPreview);
                void app.projectManager.loadRichImage(entry.id).then(blob => {
                    if (!blob || !button.isConnected) return;
                    const image = button.querySelector('img');
                    const url = URL.createObjectURL(blob);
                    image.onload = () => {
                        URL.revokeObjectURL(url);
                        image.hidden = false;
                        button.querySelector('.material-symbols-outlined').hidden = true;
                    };
                    image.onerror = () => URL.revokeObjectURL(url);
                    image.src = url;
                }).catch(() => {});
            }
        }, {rootMargin: '180px'});
        root.querySelectorAll('[data-delivery-preview]').forEach(button => thumbnails.observe(button));
        app.disposeDeliveryLibrary = () => {
            thumbnails.disconnect();
            if (dialog.open) dialog.close();
            clearPreview();
        };
        root.addEventListener('click', async event => {
            const button = event.target.closest('[data-delivery-preview]');
            if (!button) return;
            const entry = entries.get(button.dataset.deliveryPreview);
            const request = ++previewRequest;
            button.setAttribute('aria-busy', 'true');
            try {
                const blob = await app.projectManager.loadRichImage(entry.id);
                if (!root.isConnected || request !== previewRequest) return;
                if (!blob) throw new Error('无法读取这张截图');
                clearPreview();
                previewUrl = URL.createObjectURL(blob);
                fullImage.alt = entry.name;
                fullImage.src = previewUrl;
                if (!dialog.open) dialog.showModal();
            } catch (error) {
                app.showSaveNotification('error', error.message);
            } finally {
                button.removeAttribute('aria-busy');
            }
        });
        let exporting = false;
        const visible = () => rows.filter(row => !row.closest('[data-delivery-month]').hidden && !row.closest('.delivery-library-row').hidden);
        const selected = () => visible().filter(row => row.checked);
        const refresh = () => {
            const count = selected().length;
            monthSelectors.forEach(selector => {
                const group = selector.closest('[data-delivery-month]');
                const items = visible().filter(row => group.contains(row));
                const checked = items.filter(row => row.checked).length;
                selector.checked = items.length > 0 && checked === items.length;
                selector.indeterminate = checked > 0 && checked < items.length;
                selector.disabled = items.length === 0;
            });
            button.disabled = exporting || count === 0;
            remove.disabled = exporting || count === 0;
        };
        const filter = () => {
            const query = search.value.trim().toLocaleLowerCase();
            rows.forEach(row => {
                row.closest('.delivery-library-row').hidden = !entries.get(row.dataset.deliveryKey).name.toLocaleLowerCase().includes(query);
            });
            root.querySelectorAll('[data-delivery-month]').forEach(group => {
                group.hidden = Boolean(month.value && group.dataset.deliveryMonth !== month.value)
                    || !group.querySelector('.delivery-library-row:not([hidden])');
            });
            root.querySelectorAll('[data-delivery-type]').forEach(column => {
                const empty = column.querySelector('[data-delivery-empty]');
                empty.hidden = Boolean(column.querySelector('[data-delivery-month]:not([hidden])'));
                empty.textContent = query || month.value ? '没有匹配的交付截图' : '还没有交付截图';
            });
            refresh();
        };
        monthSelectors.forEach(selector => {
            selector.onchange = () => {
                const group = selector.closest('[data-delivery-month]');
                visible().filter(row => group.contains(row)).forEach(row => { row.checked = selector.checked; });
                refresh();
            };
        });
        root.addEventListener('change', event => { if (event.target.matches('[data-delivery-key]')) refresh(); });
        month.onchange = search.oninput = filter;
        WorkspaceForm.enhance(root, '[data-delivery-month-filter]');
        remove.onclick = async () => {
            const batch = selected().map(row => entries.get(row.dataset.deliveryKey));
            if (!batch.length || exporting) return;
            if (!await modalDialog.confirm(`删除选中的 ${batch.length} 张截图？对应项目和制版资料中的截图也会移除，删除后无法恢复。`)) return;
            exporting = true;
            refresh();
            let count = 0;
            try {
                for (const entry of batch) if (await this.deleteDelivery(app, entry)) count++;
                if (count) app.showSaveNotification('success', `已删除 ${count} 张截图`);
            } catch (error) { app.showSaveNotification('error', error.message || '截图删除失败'); }
            finally { app.router.reload(); }
        };
        button.onclick = async () => {
            const current = new Map(this.deliveryEntries(app).map(entry => [entry.key, entry]));
            const batch = selected().map(row => current.get(row.dataset.deliveryKey)).filter(Boolean);
            if (!batch.length || exporting) return;
            exporting = true;
            refresh();
            try {
                const data = new FormData();
                data.append('entries', JSON.stringify(batch));
                for (const entry of batch) {
                    const blob = await app.projectManager.loadRichImage(entry.id);
                    if (!blob) throw new Error(`无法读取截图「${entry.name}」`);
                    data.append('files', blob, entry.id);
                }
                const response = await fetch('/api/runtime/delivery-exports', {method: 'POST', body: data});
                const result = await response.json();
                if (!response.ok) throw new Error(result.error);
                app.showExportNotification('success', `已整理 ${result.count} 张交付截图`, result.id, {folderOnly: true});
            } catch (error) {
                app.showSaveNotification('error', error.message || '导出失败，请检查下载目录');
            } finally {
                exporting = false;
                refresh();
            }
        };
        filter();
    },
    applyFilters(root) {
        const query = root.querySelector('[data-resource-search]')?.value.trim().toLowerCase() || '';
        const days = Number(root.querySelector('[data-resource-time]')?.value || 0);
        const cutoff = days ? Date.now() - days * 86400000 : 0;
        const entries = new Map(BusinessContent.entries().map(entry => [entry.id, entry]));
        let visible = 0;
        root.querySelectorAll('[data-content-card]').forEach(card => {
            const entry = entries.get(card.dataset.contentCard);
            if (!entry) return;
            const text = `${entry.title || ''} ${entry.body || ''}`.toLowerCase();
            const updated = Date.parse(entry.updatedAt || entry.createdAt || '') || 0;
            const show = (!query || text.includes(query)) && (!cutoff || updated >= cutoff);
            card.style.display = show ? '' : 'none';
            if (show) visible++;
        });
        root.querySelector('#resource-filter-empty')?.classList.toggle('hidden', visible > 0 || !root.querySelector('[data-content-card]'));
    }
};
