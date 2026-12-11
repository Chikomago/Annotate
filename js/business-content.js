/* Independent scripts and knowledge entries. */
const BusinessContent = {
    storageKey: 'businessContentV1',
    types: {
        scripts: { label: '话术', empty: '还没有话术。', placeholder: '记录可复用的话术' },
        knowledge: { label: '知识库', empty: '还没有知识条目。', placeholder: '记录知识内容' }
    },
    entries() {
        const entries = BusinessProjects.read(this.storageKey, []);
        return Array.isArray(entries) ? entries : [];
    },
    save(entries) {
        try { (globalThis.AnnoRecords || localStorage).setItem(this.storageKey, JSON.stringify(entries)); return true; }
        catch (_) { return false; }
    },
    migrateProjectNotes() {
        const entries = this.entries();
        let changed = false;
        for (const project of BusinessProjects.projects()) {
            for (const type of ['requirements', ...Object.keys(this.types)]) {
                const body = project.content?.[type];
                const id = `migrated_${type}_${project.id}`;
                if (typeof body !== 'string' || !body.trim() || entries.some(entry => entry.id === id)) continue;
                entries.push({
                    id, type, title: BusinessProjects.projectName(project),
                    body, projectId: type === 'requirements' ? project.id : null,
                    createdAt: project.createdAt || new Date().toISOString(),
                    updatedAt: project.updatedAt || new Date().toISOString()
                });
                changed = true;
            }
        }
        return !changed || this.save(entries);
    },
    entryCard(entry) {
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const id = escape(entry.id);
        const heading = `<strong class="workspace-resource-title">${escape(entry.title)}</strong>`;
        const body = entry.body?.trim() ? `<span class="workspace-resource-excerpt">${escape(entry.body)}</span>` : '';
        const gallery = entry.type === 'knowledge' ? this.knowledgeGallery(entry.images) : '';
        return `<button type="button" aria-label="${escape(entry.title)}" data-content-card="${id}" data-content-id="${id}" class="workspace-resource-card">
            <span class="material-symbols-outlined workspace-resource-icon" aria-hidden="true">${entry.type === 'knowledge' ? 'description' : 'format_quote'}</span>
            <span class="workspace-resource-copy">${heading}${body}</span>
            ${gallery}
        </button>`;
    },
    knowledgeGallery(images = []) {
        if (!Array.isArray(images) || !images.length) return '';
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        return `<span class="knowledge-gallery">${images.map(image => `<span>
            <img data-knowledge-image="${escape(image.id)}" alt="${escape(image.name || '知识图片')}">
        </span>`).join('')}</span>`;
    },
    loadKnowledgeImages(root, app) {
        for (const image of root.querySelectorAll('[data-knowledge-image]')) {
            const id = image.dataset.knowledgeImage;
            if (!/^rich_[a-z0-9_]+$/i.test(id)) continue;
            app.projectManager?.loadRichImage(id).then(blob => {
                if (!blob || !image.isConnected) return;
                const url = URL.createObjectURL(blob);
                const release = () => URL.revokeObjectURL(url);
                image.addEventListener('load', release, {once: true});
                image.addEventListener('error', release, {once: true});
                image.src = url;
            }).catch(() => { image.alt = '无法读取图片'; });
        }
    },
    showForm(type, app, existing = null) {
        if (type === 'knowledge') return KnowledgeDocuments.show(app);
        const meta = this.types[type];
        if (!meta) return;
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        const error = '<p id="content-form-error" role="alert" class="hidden workspace-form-error"></p>';
        const actions = `${existing ? '<button type="button" data-delete>删除</button>' : ''}<button type="button" data-close>取消</button><button type="submit">保存</button>`;
        const fields = `<label><span>标题</span><input name="title" required value="${escape(existing?.title)}"></label>
            <label><span>内容</span><textarea name="body" required placeholder="${meta.placeholder}">${escape(existing?.body)}</textarea></label>${error}`;
        overlay.innerHTML = WorkspaceForm.dialog('content-form-title', `${existing ? '编辑' : '新建'}${meta.label}`, fields, actions);
        WorkspaceForm.enhance(overlay);
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = event => { if (event.key === 'Escape') close(); };
        const showError = message => {
            const error = overlay.querySelector('#content-form-error');
            error.textContent = message;
            error.classList.remove('hidden');
        };
        overlay.addEventListener('click', async event => {
            if (event.target === overlay || event.target.closest('[data-close]')) return close();
            if (!event.target.closest('[data-delete]') || !existing) return;
            if (!await modalDialog.confirm(`删除“${escape(existing.title)}”？删除后无法恢复。`)) return;
            if (!this.save(this.entries().filter(entry => entry.id !== existing.id))) return showError('删除失败，请检查浏览器存储空间');
            close();
            app.router.reload();
        });
        overlay.querySelector('form').addEventListener('submit', event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title')).trim();
            const body = String(data.get('body'));
            if (!title || !body.trim()) return showError('请填写标题和内容');
            const now = new Date().toISOString();
            const entry = {
                ...existing, id: existing?.id || `content_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                type, title, body, projectId: null,
                createdAt: existing?.createdAt || now, updatedAt: now
            };
            const entries = this.entries();
            const index = entries.findIndex(item => item.id === entry.id);
            if (index >= 0) entries[index] = entry; else entries.push(entry);
            if (!this.save(entries)) return showError('保存失败，请检查浏览器存储空间');
            close();
            app.router.reload();
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        overlay.querySelector('[name=title]')?.focus();
    }
};
