/* Files live in the selected local workspace, not in browser storage. */
const FileLibrary = {
    root: '',
    managed: false,
    current: '',
    items: [],
    embedded: false,
    escape(value) { return BusinessProjects.escape(value); },
    view() {
        return BusinessProjects.shell('文件库', '', '<div id="file-library-panel" role="region" aria-label="文件库"><p class="text-sm text-slate-500">正在读取工作区…</p></div>');
    },
    async api(path, options = {}) {
        const response = await fetch(`/api/files${path}`, options);
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || '文件操作失败，请重试');
        return data;
    },
    async bind() {
        this.panel = document.getElementById('file-library-panel');
        if (!this.panel) return;
        this.panel.addEventListener('click', event => this.handleClick(event));
        this.panel.addEventListener('change', event => this.handleChange(event));
        this.panel.addEventListener('input', event => {
            if (event.target.matches('[data-file-search]')) this.applyFilters();
        });
        this.panel.addEventListener('dragover', event => {
            if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
        });
        this.panel.addEventListener('drop', event => {
            if (!event.dataTransfer?.files.length) return;
            event.preventDefault();
            this.upload(event.dataTransfer.files);
        });
        if (location.protocol === 'file:') {
            this.panel.innerHTML = '<div class="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600 dark:border-border-dark dark:bg-surface-dark dark:text-slate-300"><p>文件库需要本地服务才能复制文件到工作区。</p><a href="http://127.0.0.1:5009/#file-library" class="mt-3 inline-block text-primary hover:underline">打开开发服务中的文件库</a></div>';
            return;
        }
        try {
            const config = await this.api('/config');
            this.root = config.root || '';
            this.managed = !!config.managed;
            await this.refresh();
        } catch (error) { this.showError(error.message); }
    },
    async refresh() {
        if (!this.panel) return;
        if (!this.root) { this.render(); return; }
        try {
            const data = await this.api(`/items?path=${encodeURIComponent(this.current)}`);
            this.items = data.items || [];
            this.render();
        } catch (error) { this.showError(error.message); }
    },
    showError(message) {
        const target = this.panel?.querySelector('[data-file-error]');
        if (target) { target.textContent = message; target.classList.remove('hidden'); }
        else if (this.panel) this.panel.innerHTML = `<p role="alert" class="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-700 dark:bg-red-950/20">${this.escape(message)}</p><button type="button" data-file-action="retry" class="mt-3 text-sm text-primary">重试</button>`;
    },
    bytes(value) {
        if (value == null) return '—';
        if (value < 1024) return `${value} B`;
        if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
        return `${(value / 1024 / 1024).toFixed(1)} MB`;
    },
    breadcrumbs() {
        const parts = this.current ? this.current.split('/') : [];
        const crumbs = [{ name: '全部文件', path: '' }];
        parts.forEach((name, index) => crumbs.push({ name, path: parts.slice(0, index + 1).join('/') }));
        return crumbs.map((item, index) => `<button type="button" data-file-action="open" data-path="${this.escape(item.path)}" class="${index === crumbs.length - 1 ? 'font-semibold text-slate-900 dark:text-white' : 'text-primary hover:underline'}">${this.escape(item.name)}</button>`).join('<span class="px-2 text-slate-400">/</span>');
    },
    render() {
        if (!this.panel) return;
        const workspace = `<div class="rounded-xl border border-slate-200 bg-white p-4 dark:border-border-dark dark:bg-surface-dark"><div class="flex flex-wrap items-center gap-3"><div class="min-w-0 flex-1"><p class="text-xs text-slate-500">工作区</p><p class="truncate text-sm font-medium" title="${this.escape(this.root)}">${this.root ? this.escape(this.root) : '尚未选择文件夹'}</p></div>${this.managed ? '' : `<button type="button" data-file-action="workspace" class="rounded-lg border border-slate-200 px-3 py-2 text-sm hover:border-primary dark:border-border-dark">${this.root ? '修改工作区' : '选择工作区'}</button>`}</div></div>`;
        if (!this.root) {
            this.panel.innerHTML = `${workspace}<p data-file-error role="alert" class="hidden mt-3 text-sm text-red-500"></p><p class="mt-6 rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500 dark:border-border-dark">选择一个本机文件夹作为文件库工作区。</p>`;
            return;
        }
        const rows = this.items.map(item => {
            const icon = item.folder ? 'folder' : 'draft';
            const name = item.folder
                ? `<button type="button" data-file-action="open" data-path="${this.escape(item.path)}" class="max-w-full truncate text-left font-medium hover:text-primary">${this.escape(item.name)}</button>`
                : `<a href="/api/files/download?path=${encodeURIComponent(item.path)}" class="block max-w-full truncate font-medium hover:text-primary" title="下载 ${this.escape(item.name)}">${this.escape(item.name)}</a>`;
            return `<tr data-file-row data-name="${this.escape(item.name.toLowerCase())}" data-modified="${Number(item.modified) || 0}" class="border-t border-slate-100 dark:border-border-dark"><td class="min-w-64 px-4 py-3"><div class="flex items-center gap-3"><span class="material-symbols-outlined text-primary">${icon}</span>${name}</div></td><td class="px-4 py-3 text-sm text-slate-500">${this.bytes(item.size)}</td><td class="px-4 py-3 text-sm text-slate-500">${new Date(item.modified * 1000).toLocaleDateString('zh-CN')}</td><td class="px-4 py-3"><div class="flex gap-3 text-sm"><button type="button" data-file-action="rename" data-path="${this.escape(item.path)}" class="text-primary hover:underline">重命名</button><button type="button" data-file-action="move" data-path="${this.escape(item.path)}" class="text-primary hover:underline">移动</button><button type="button" data-file-action="delete" data-path="${this.escape(item.path)}" class="text-red-500 hover:underline">删除</button></div></td></tr>`;
        }).join('');
        const localFilterMarkup = this.embedded ? '' : `<div class="mt-4 flex flex-wrap gap-3"><input data-file-search type="search" aria-label="搜索当前文件夹" placeholder="搜索当前文件夹" class="min-w-48 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm dark:border-border-dark dark:bg-surface-dark"></div>`;
        this.panel.innerHTML = `${workspace}<div class="mt-5 flex flex-wrap items-center justify-between gap-3"><nav aria-label="文件夹路径" class="flex min-w-0 flex-wrap items-center text-sm">${this.breadcrumbs()}</nav><div class="flex gap-2"><button type="button" data-file-action="new-folder" class="rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-border-dark">新建文件夹</button><button type="button" data-file-action="upload" class="rounded-lg bg-primary px-3 py-2 text-sm font-medium text-white">上传文件</button><input data-file-picker type="file" multiple class="hidden"></div></div><p data-file-error role="alert" class="hidden mt-3 text-sm text-red-500"></p>${localFilterMarkup}<div class="mt-4 overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-border-dark dark:bg-surface-dark"><table class="workspace-file-table w-full text-left"><thead class="bg-slate-50 text-xs text-slate-500 dark:bg-white/5"><tr><th class="px-4 py-3 font-medium">名称</th><th class="px-4 py-3 font-medium">大小</th><th class="px-4 py-3 font-medium">修改时间</th><th class="px-4 py-3 font-medium">操作</th></tr></thead><tbody>${rows || '<tr><td colspan="4" class="px-4 py-10 text-center text-sm text-slate-500">这里还没有文件。可上传文件或新建文件夹。</td></tr>'}</tbody></table></div><p data-file-filter-empty class="hidden mt-4 text-sm text-slate-500">没有符合条件的文件。</p>`;
        if (this.embedded) this.applyFilters();
    },
    applyFilters() {
        const scope = this.embedded ? document.getElementById('business-root') : this.panel;
        const query = scope?.querySelector(this.embedded ? '[data-resource-search]' : '[data-file-search]')?.value.trim().toLowerCase() || '';
        const days = this.embedded ? Number(scope?.querySelector('[data-resource-time]')?.value || 0) : 0;
        const cutoff = days ? Date.now() / 1000 - days * 86400 : 0;
        let visible = 0;
        this.panel.querySelectorAll('[data-file-row]').forEach(row => {
            const show = (!query || row.dataset.name.includes(query)) && (!cutoff || Number(row.dataset.modified) >= cutoff);
            row.style.display = show ? '' : 'none';
            if (show) visible++;
        });
        this.panel.querySelector('[data-file-filter-empty]')?.classList.toggle('hidden', visible > 0 || !this.items.length);
    },
    async dialog(title, fields) {
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = WorkspaceForm.dialog('file-dialog-title', this.escape(title), fields,
            '<button type="button" data-close>取消</button><button type="submit">确定</button>');
        WorkspaceForm.enhance(overlay);
        document.body.appendChild(overlay);
        overlay.querySelector('.workspace-form-fields :is(input:not(.workspace-form-source), .workspace-form-trigger)')?.focus();
        return new Promise(resolve => {
            const close = value => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
            const onKey = event => { if (event.key === 'Escape') close(null); };
            document.addEventListener('keydown', onKey);
            overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-close]')) close(null); });
            overlay.querySelector('form').addEventListener('submit', event => { event.preventDefault(); close(Object.fromEntries(new FormData(event.currentTarget))); });
        });
    },
    async folderOptions(exclude = '') {
        const output = [{ path: '', name: '全部文件' }];
        const visit = async (parent, depth) => {
            const data = await this.api(`/items?path=${encodeURIComponent(parent)}`);
            for (const item of data.items || []) {
                if (!item.folder || item.path === exclude || item.path.startsWith(exclude + '/') && exclude) continue;
                output.push({ path: item.path, name: `${'　'.repeat(depth)}${item.name}` });
                await visit(item.path, depth + 1);
            }
        };
        await visit('', 1);
        return output;
    },
    async handleClick(event) {
        const button = event.target.closest('[data-file-action]');
        if (!button) return;
        const action = button.dataset.fileAction;
        const path = button.dataset.path || '';
        try {
            if (action === 'retry') return this.bind();
            if (action === 'workspace') {
                const result = await this.api('/choose-directory', { method: 'POST' });
                if (result.cancelled) return;
                this.root = result.root;
                this.current = '';
                return this.refresh();
            }
            if (action === 'open') { this.current = path; return this.refresh(); }
            if (action === 'upload') return this.panel.querySelector('[data-file-picker]').click();
            if (action === 'new-folder') {
                const result = await this.dialog('新建文件夹', '<label class="block text-sm">名称<input name="name" required class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-border-dark dark:bg-[#1a222d]"></label>');
                if (!result) return;
                await this.api('/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ parent: this.current, name: result.name.trim() }) });
                return this.refresh();
            }
            const item = this.items.find(value => value.path === path);
            if (!item) return;
            if (action === 'delete') {
                const consequence = item.folder ? '文件夹内的所有文件也会删除，且无法恢复。' : '删除后无法恢复。';
                if (!await modalDialog.confirm(`删除“${this.escape(item.name)}”？${consequence}`)) return;
                await this.api(`/items?path=${encodeURIComponent(path)}`, { method: 'DELETE' });
                return this.refresh();
            }
            if (action === 'rename') {
                const result = await this.dialog('重命名', `<label class="block text-sm">名称<input name="name" required value="${this.escape(item.name)}" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-border-dark dark:bg-[#1a222d]"></label>`);
                if (!result) return;
                await this.api('/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, destination: this.current, name: result.name.trim() }) });
                return this.refresh();
            }
            if (action === 'move') {
                const folders = await this.folderOptions(item.folder ? item.path : '');
                const options = folders.map(folder => `<option value="${this.escape(folder.path)}">${this.escape(folder.name)}</option>`).join('');
                const result = await this.dialog('移动到', `<label class="block text-sm">目标文件夹<select name="destination" class="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-border-dark dark:bg-[#1a222d]">${options}</select></label>`);
                if (!result) return;
                await this.api('/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, destination: result.destination }) });
                return this.refresh();
            }
        } catch (error) { this.showError(error.message); }
    },
    async handleChange(event) {
        if (event.target.matches('[data-file-picker]')) {
            const files = event.target.files;
            await this.upload(files);
        }
    },
    async upload(files) {
        let failed = 0;
        for (const file of files) {
            const body = new FormData();
            body.append('parent', this.current);
            body.append('file', file);
            try { await this.api('/upload', { method: 'POST', body }); }
            catch (error) { failed++; this.showError(`“${file.name}”未上传：${error.message}`); }
        }
        await this.refresh();
        if (failed) this.showError(`${failed} 个文件未上传。检查同名文件或目录权限。`);
    }
};
