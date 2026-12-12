(() => {
    const list = document.getElementById('todo-list');
    const panel = list.closest('main');
    const summary = document.getElementById('summary');
    const error = document.getElementById('save-error');
    const key = TodoManager.storageKey;
    const recordsReady = AnnoRecords.init({hydrate: false});
    let refreshId = 0;
    let fallback = null;

    function report(message) {
        error.textContent = message;
        error.hidden = !message;
    }

    async function refresh() {
        const id = ++refreshId;
        ThemeManager.apply(ThemeManager.saved());
        try {
            let saved = localStorage.getItem(key);
            if (saved === null) {
                const response = await fetch('/api/workspace/records', {
                    cache: 'no-store',
                    headers: {'X-Anno-Workspace': '1'},
                    signal: AbortSignal.timeout(3000),
                });
                if (!response.ok) throw new Error('Unable to read todos');
                saved = (await response.json())[key] ?? '[]';
            }
            const items = JSON.parse(saved);
            const pending = TodoManager.pendingToday(Array.isArray(items) ? items : []);
            if (id !== refreshId) return;
            fallback = saved;
            panel.toggleAttribute('data-has-items', pending.length > 0);
            list.replaceChildren(...pending.map(item => {
                const row = document.createElement('li');
                row.className = 'today-todo-row';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.dataset.todoId = item.id;
                checkbox.setAttribute('aria-label', `完成${item.title}`);
                const title = document.createElement('span');
                title.textContent = item.title;
                row.append(checkbox, title);
                if (item.dueTime) {
                    const time = document.createElement('time');
                    time.textContent = item.dueTime;
                    row.append(time);
                }
                return row;
            }));
            summary.textContent = pending.length ? `${pending.length} 项未完成` : '今天没有未完成的待办';
        } catch {
            if (id !== refreshId) return;
            panel.removeAttribute('data-has-items');
            list.replaceChildren();
            summary.textContent = '无法读取待办，请打开 Anno 后再试';
        }
    }

    list.addEventListener('change', async ({target: checkbox}) => {
        const id = checkbox.dataset.todoId;
        if (!id || !checkbox.checked) return;
        checkbox.disabled = true;
        report('');
        await recordsReady;
        if (!AnnoRecords.active) await AnnoRecords.init({hydrate: false});
        if (!AnnoRecords.active) {
            checkbox.checked = false;
            checkbox.disabled = false;
            report('无法连接本地服务，请重新勾选');
            return;
        }
        try {
            if (localStorage.getItem(key) === null && fallback !== null) localStorage.setItem(key, fallback);
            if (!TodoManager.update(id, {done: true}, report)) {
                throw new Error('Unable to complete todo');
            }
            await AnnoRecords.flush(key);
        } catch (saveError) {
            console.error(saveError);
            report('暂时无法确认待办已保存，重新打开面板后会重试');
        }
        await refresh();
    });

    window.addEventListener('focus', refresh);
    window.addEventListener('storage', event => {
        if (event.key === key || event.key === ThemeManager.key || event.key === null) refresh();
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') document.getElementById('close-panel').click();
    });
    setInterval(() => {
        if (document.hasFocus()) refresh();
    }, 30_000);
    refresh();
})();
