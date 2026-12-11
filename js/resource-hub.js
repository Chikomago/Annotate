/* Shared entry for independent scripts, knowledge, and disk files. */
const ResourceHub = {
    tabs: { scripts: '话术', knowledge: '知识库' },
    selected(value) { return Object.prototype.hasOwnProperty.call(this.tabs, value) ? value : 'scripts'; },
    searchKey: 'resourceHubSearch',
    timeKey: 'resourceHubTime',
    search() { return sessionStorage.getItem(this.searchKey) || ''; },
    time() { return sessionStorage.getItem(this.timeKey) || ''; },
    view(value = 'scripts') {
        const tab = this.selected(value);
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const tabBar = `<nav role="tablist" aria-label="资料库内容" class="workspace-tabs workspace-segment-tabs">${Object.entries(this.tabs).map(([key, label]) => `<a role="tab" aria-selected="${tab === key}" href="#resources?tab=${key}" data-resource-tab="${key}">${label}</a>`).join('')}</nav>`;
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
