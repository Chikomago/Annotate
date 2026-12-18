/* Existing workbench records stay available synchronously while writes reach disk. */
(() => {
    const matchingKey = /^(projects|businessProjectsV1|businessProjectLabelsV1|businessContentV1|deliveryScreenshotsV1|businessTodosV1|scriptWorkbenchV1|scriptWorkbenchJsV1|scriptWorkbenchPythonV1|sidebarNavigationOrderV1|quickTexts|hotkeys|settings|autoSave|imageQuality|project_history_[A-Za-z0-9_-]+|sticky_note_[a-f0-9-]{36})$/;
    const pendingKey = 'annoWorkspacePendingV1';
    const migratedKey = 'annoWorkspaceMigratedV1';
    const writes = new Map();
    const dirty = new Set();
    try {
        for (const key of JSON.parse(localStorage.getItem(pendingKey) || '[]')) {
            if (matchingKey.test(key)) dirty.add(key);
        }
    } catch (_) { /* A stale queue does not prevent opening the workspace. */ }
    let enabled = false;
    const request = (path, options = {}) => fetch('/api/workspace' + path, {
        ...options,
        headers: {'X-Anno-Workspace': '1', ...options.headers},
        signal: options.signal || AbortSignal.timeout(15000),
        cache: 'no-store',
    });

    function queue(key) {
        if (!matchingKey.test(key)) return;
        dirty.add(key);
        localStorage.setItem(pendingKey, JSON.stringify([...dirty]));
        if (enabled && !writes.has(key)) {
            const task = (async () => {
                let latest;
                do {
                    latest = localStorage.getItem(key);
                    const response = await request('/records/' + encodeURIComponent(key), latest === null
                        ? {method: 'DELETE'} : {method: 'PUT', body: latest, keepalive: latest.length < 8192});
                    if (!response.ok) throw new Error('无法写入 Anno 数据目录');
                } while (latest !== localStorage.getItem(key));
                dirty.delete(key);
                localStorage.setItem(pendingKey, JSON.stringify([...dirty]));
            })().catch(error => console.error(error)).finally(() => writes.delete(key));
            writes.set(key, task);
        }
    }

    globalThis.AnnoRecords = {
        async init({hydrate = true} = {}) {
            try {
                const response = await request('/records', {signal: AbortSignal.timeout(3000)});
                if (!response.ok) return;
                if (!hydrate) {
                    enabled = true;
                    for (const key of dirty) queue(key);
                    return;
                }
                const saved = await response.json();
                const first = !localStorage.getItem(migratedKey);
                for (const [key, value] of Object.entries(saved)) {
                    if (matchingKey.test(key) && !dirty.has(key)) localStorage.setItem(key, value);
                }
                for (const key of Object.keys(localStorage)) {
                    if (!matchingKey.test(key) || Object.hasOwn(saved, key) || dirty.has(key)) continue;
                    if (first) queue(key);
                    else localStorage.removeItem(key);
                }
                localStorage.setItem(migratedKey, '1');
                enabled = true;
                for (const key of dirty) queue(key);
            } catch (error) {
                console.error('读取 Anno 数据目录失败', error);
            }
        },
        getItem(key) { return localStorage.getItem(key); },
        setItem(key, value) { localStorage.setItem(key, value); queue(key); },
        removeItem(key) { localStorage.removeItem(key); queue(key); },
        async flush(key) {
            if (dirty.has(key)) queue(key);
            await writes.get(key);
            if (!enabled || !dirty.has(key)) return;

            // A WebView can lose the response after the backend has committed the write.
            const expected = localStorage.getItem(key);
            const response = await request('/records');
            if (response.ok) {
                const saved = (await response.json())[key] ?? null;
                if (saved === expected && localStorage.getItem(key) === expected) {
                    dirty.delete(key);
                    localStorage.setItem(pendingKey, JSON.stringify([...dirty]));
                    return;
                }
            }
            throw new Error('无法确认记录已写入 Anno 数据目录');
        },
        get active() { return enabled; },
        async asset(kind, id, method = 'GET', body, importOnly = false) {
            if (!enabled) return null;
            return request(`/assets/${kind}/${encodeURIComponent(id)}`, {method, body, headers: importOnly ? {'If-None-Match': '*'} : {}});
        },
    };
    const retry = () => {
        for (const key of dirty) queue(key);
    };
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
})();
