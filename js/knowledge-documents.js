const KnowledgeDocuments = {
    async request(path, method, data) {
        const headers = {'X-Anno-Workspace': '1'};
        let body = data;
        if (data && !(data instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
            body = JSON.stringify(data);
        }
        const response = await fetch('/api/workspace/knowledge/' + path, {method, headers, body});
        if (response.status === 204) return;
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.message || '无法访问文档，请检查本地服务');
        return result;
    },
    async materialize(entry) {
        return this.request(encodeURIComponent(entry.id), 'POST', {body: entry.body ?? ''});
    },
    async open(app, entry) {
        const list = document.getElementById('resource-list');
        try {
            const documentData = await this.materialize(entry);
            if (list?.isConnected) this.show(app, entry, documentData);
        } catch (error) {
            if (list?.isConnected) app.showSaveNotification('error', error.message);
        }
    },
    show(app, existing = null, documentData = {}) {
        const parent = document.getElementById('page-container');
        if (!parent || parent.hidden || parent.querySelector('.knowledge-document-page')) return;
        const coveredPage = parent.querySelector('#business-root');
        const originalFocus = document.activeElement;
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const page = document.createElement('section');
        page.className = 'knowledge-document-page';
        page.setAttribute('aria-labelledby', 'knowledge-document-title');
        page.innerHTML = `<form>
            <header class="knowledge-document-toolbar">
                <button type="button" data-back aria-label="返回知识库" title="返回知识库"><span class="material-symbols-outlined" aria-hidden="true">arrow_back</span></button>
                <h1 id="knowledge-document-title"></h1>
                <div class="knowledge-actions">
                    <button type="button" data-external>外部打开</button>
                    <button type="button" data-delete>删除</button>
                    <button type="button" data-preview></button>
                    <button type="submit">保存</button>
                </div>
            </header>
            <p data-document-status role="status" hidden></p>
            <div class="knowledge-document-body">
                <article class="knowledge-markdown knowledge-document-paper" aria-label="Markdown 文档" tabindex="0"></article>
                <textarea class="knowledge-document-paper" name="body" aria-label="Markdown 正文" placeholder="输入 Markdown…"></textarea>
            </div>
        </form>`;
        const textarea = page.querySelector('textarea');
        const preview = page.querySelector('article');
        const title = page.querySelector('h1');
        const status = page.querySelector('[data-document-status]');
        const toggle = page.querySelector('[data-preview]');
        const external = page.querySelector('[data-external]');
        const remove = page.querySelector('[data-delete]');
        const save = page.querySelector('[type=submit]');
        let entry = existing;
        let version = documentData.version;
        let savedBody = documentData.body ?? existing?.body ?? '';
        let editing = !existing;
        let busy = false;
        let changed = false;
        textarea.value = savedBody;
        const report = (message = '', error = false) => {
            status.textContent = message;
            status.hidden = !message;
            status.classList.toggle('workspace-form-error', error);
        };
        const render = () => {
            title.textContent = entry?.title || documentData.title || '新建知识库';
            textarea.hidden = !editing;
            preview.hidden = editing;
            toggle.textContent = editing ? '查看' : '编辑';
            save.hidden = !editing && !!entry && textarea.value === savedBody;
            external.hidden = remove.hidden = !entry;
        };
        const showPreview = html => {
            preview.innerHTML = html + BusinessContent.knowledgeGallery(entry?.images);
            BusinessContent.loadKnowledgeImages(preview, app);
            editing = false;
            render();
            preview.focus({preventScroll: true});
        };
        if (coveredPage) coveredPage.inert = true;
        parent.append(page);
        if (existing) showPreview(documentData.html);
        else { render(); textarea.focus(); }

        const back = async () => {
            if (busy) return;
            if (textarea.value !== savedBody && !await modalDialog.confirm('返回后，未保存的修改会丢失。', '返回知识库')) return;
            page.remove();
            if (coveredPage) coveredPage.inert = false;
            if (changed) app.router.reload();
            else if (originalFocus?.isConnected) originalFocus.focus();
        };
        const perform = async operation => {
            if (busy) return;
            busy = true;
            textarea.readOnly = true;
            for (const button of [toggle, external, remove, save]) button.disabled = true;
            report();
            try { await operation(); }
            catch (error) { report(error.message, true); }
            finally {
                busy = false;
                textarea.readOnly = false;
                for (const button of [toggle, external, remove, save]) button.disabled = false;
            }
        };
        page.querySelector('[data-back]').addEventListener('click', back);
        page.addEventListener('keydown', event => {
            if (event.key === 'Escape') void back();
        });
        toggle.addEventListener('click', () => perform(async () => {
            if (!editing) {
                editing = true;
                render();
                textarea.focus();
                return;
            }
            const {html} = await this.request('preview', 'POST', {body: textarea.value});
            showPreview(html);
        }));
        external.addEventListener('click', () => perform(async () => {
            await this.request(encodeURIComponent(entry.id), 'POST', {external: true});
        }));
        remove.addEventListener('click', () => perform(async () => {
            if (!await modalDialog.confirm(`删除“${escape(entry.title)}”？删除后无法恢复。`)) return;
            await this.request(encodeURIComponent(entry.id), 'DELETE');
            if (!BusinessContent.save(BusinessContent.entries().filter(item => item.id !== entry.id))) {
                throw new Error('无法更新文档列表，请检查数据目录');
            }
            page.remove();
            app.router.reload();
        }));
        page.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            void perform(async () => {
                const body = textarea.value;
                const heading = body.match(/^ {0,3}#{1,6} +(.+?) *#* *$/m)?.[1];
                const firstLine = body.trim().split('\n')[0]?.trim();
                const nextTitle = (heading || firstLine || documentData.title || entry?.title || '').slice(0, 80);
                if (!nextTitle || (!body.trim() && !entry?.images?.length)) throw new Error('请输入正文');
                const now = new Date().toISOString();
                const next = {
                    ...entry, id: entry?.id || `content_${crypto.randomUUID()}`,
                    title: nextTitle, body, type: 'knowledge', projectId: null,
                    createdAt: entry?.createdAt || now, updatedAt: now,
                };
                await this.request(encodeURIComponent(next.id), 'PUT', {body, version});
                const entries = BusinessContent.entries();
                const index = entries.findIndex(item => item.id === next.id);
                if (index >= 0) entries[index] = next; else entries.push(next);
                if (!BusinessContent.save(entries)) throw new Error('正文已保存，无法更新文档列表');
                entry = next;
                savedBody = body;
                changed = true;
                const result = await this.materialize(entry);
                version = result.version;
                savedBody = result.body;
                textarea.value = result.body;
                showPreview(result.html);
                report('已保存');
            });
        });
    },
    async import(app, file) {
        const data = new FormData();
        data.append('file', file);
        try {
            const draft = await this.request('import', 'POST', data);
            this.show(app, null, draft);
        } catch (error) {
            app.showSaveNotification('error', error.message);
        }
    }
};
