/* JS and Python workbenches share a factory but keep separate scripts and storage. */
const ScriptWorkbench = (() => {
    const LEGACY_KEY = 'scriptWorkbenchV1';

    // Match only untouched copies of the examples shipped by older versions.
    const retiredExamples = new Map([
        ['example-js', {name: '文本行去重', dependency: '', length: 283, hash: 3047992754}],
        ['example-python', {name: 'CSV 转 Markdown', dependency: 'tabulate', length: 261, hash: 332187571}],
    ]);

    function isRetiredExample(script) {
        const example = retiredExamples.get(script.id);
        if (!example || script.name !== example.name || (script.dependency || '') !== example.dependency
            || script.code?.length !== example.length) return false;
        let hash = 2166136261;
        for (let index = 0; index < script.code.length; index++) {
            hash = Math.imul(hash ^ script.code.charCodeAt(index), 16777619);
        }
        return (hash >>> 0) === example.hash;
    }

    const contracts = {
        js: 'input 是输入文件的原始字节（Uint8Array），output 接受字符串 / ArrayBuffer / Uint8Array。格式由代码决定，console.log() 显示日志。',
        python: 'input 是输入文件的原始字节（bytes），output 接受字符串 / bytes。格式由代码决定，print() 显示日志。Python 脚本以当前用户权限运行。',
    };

    const dependencyOptions = [
        {value: '', label: '仅标准库'},
        {value: 'tabulate', label: 'tabulate'},
    ];

    function load(language, storageKey) {
        const store = globalThis.AnnoRecords || localStorage;
        let state;
        try {
            const saved = JSON.parse(store.getItem(storageKey) || 'null');
            if (saved && Array.isArray(saved.scripts)) state = saved;
        } catch (_) { /* An unreadable workbench can still open. */ }
        if (!state) {
            try {
                const legacy = JSON.parse(store.getItem(LEGACY_KEY) || 'null');
                const scripts = Array.isArray(legacy?.scripts)
                    ? legacy.scripts.filter(item => (item.language || 'js') === language) : [];
                state = {selected: legacy?.selected, scripts};
            } catch (_) { state = {scripts: []}; }
        }
        const scripts = state.scripts.filter(item => !isRetiredExample(item));
        const selected = scripts.some(item => item.id === state.selected) ? state.selected : scripts[0]?.id || '';
        const result = {...state, scripts, selected};
        if (scripts.length !== state.scripts.length) {
            try { store.setItem(storageKey, JSON.stringify(result)); }
            catch (_) { /* Keep the filtered editor usable if storage is unavailable. */ }
        }
        return result;
    }

    async function request(action, params, tool) {
        const response = await fetch('/api/script-plugins/' + action, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', 'X-Anno-Script': '1'},
            body: JSON.stringify({tool, ...params}),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.message || '脚本服务不可用，请重新打开 Anno');
        return data;
    }

    function runJavaScript(code, data) {
        return new Promise((resolve, reject) => {
            const worker = new Worker('/api/script-plugins/worker?v=2');
            const timeout = setTimeout(() => finish(null, new Error('JS 脚本运行超过 10 秒，已停止')), 10_000);
            const finish = (result, error) => {
                clearTimeout(timeout);
                worker.terminate();
                if (error) reject(error);
                else resolve(result);
            };
            worker.onmessage = ({data: result}) => finish(result);
            worker.onerror = event => finish(null, new Error(event.message || '无法运行 JS 脚本'));
            worker.postMessage({code, input: data});
        });
    }

    function mount(config) {
        const {language, tool, storageKey, title} = config;
        const isPython = language === 'python';
        const form = document.createElement('form');
        form.className = `script-tool code-workbench code-workbench-${language}`;
        form.innerHTML = `
            <header class="workbench-head">
                <div class="workbench-script-control">
                    <span class="workbench-script-picker"><span data-script-select></span></span>
                    <input class="workbench-script-name" name="name" aria-label="脚本名称" maxlength="80" hidden>
                    <button type="button" class="workbench-btn workbench-icon" data-rename-script aria-label="重命名脚本" title="重命名脚本"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
                    <button type="button" class="workbench-btn workbench-icon" data-new-script aria-label="新建脚本" title="新建脚本"><span class="material-symbols-outlined" aria-hidden="true">add</span></button>
                </div>
                <button type="submit" class="workbench-btn workbench-btn-primary" data-run><span class="material-symbols-outlined" aria-hidden="true">play_arrow</span>运行脚本</button>
            </header>
            <div class="workbench-fields">
                <div class="workbench-field">
                    <label class="workbench-label" for="${tool}-input">输入</label>
                    <div class="workbench-input-row"><input id="${tool}-input" data-input readonly placeholder="选择输入文件或目录"><div class="workbench-btn-group"><button type="button" class="workbench-btn" data-pick="input">文件</button><button type="button" class="workbench-btn" data-pick="input-directory">目录</button></div></div>
                </div>
                <div class="workbench-field">
                    <label class="workbench-label" for="${tool}-output">输出</label>
                    <div class="workbench-input-row"><input id="${tool}-output" data-output readonly placeholder="选择目标文件或目录"><div class="workbench-btn-group"><button type="button" class="workbench-btn" data-pick="output">另存为…</button><button type="button" class="workbench-btn" data-pick="directory">选目录</button></div></div>
                </div>
            </div>
            <p class="workbench-empty" data-workbench-empty hidden>点击上方的加号新建脚本。</p>
            <section class="workbench-editor" data-script-editor aria-label="脚本编辑器">
                <div class="workbench-editor-tools">
                    ${isPython ? '<div class="workbench-dependency"><span class="workbench-label">Python 依赖</span><span data-dependency-select></span></div>' : ''}
                    <button type="button" class="workbench-btn workbench-btn-danger workbench-icon" data-delete-script aria-label="删除脚本" title="删除脚本"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
                </div>
                <textarea name="code" aria-label="脚本内容" maxlength="100000" spellcheck="false"></textarea>
                <p class="workbench-contract">${contracts[language]} 目录输入是 UTF-8 JSON 数组，每项包含相对路径 path 和 Base64 内容 data。</p>
            </section>
            <p class="workbench-status" role="status" aria-live="polite"></p>
            <pre class="workbench-log" data-run-log hidden></pre>`;

        const state = load(language, storageKey);
        const input = form.querySelector('[data-input]');
        const output = form.querySelector('[data-output]');
        const editor = form.querySelector('[data-script-editor]');
        const status = form.querySelector('[role="status"]');
        const log = form.querySelector('[data-run-log]');
        const run = form.querySelector('[data-run]');
        const picker = form.querySelector('.workbench-script-picker');
        const nameField = form.querySelector('[name="name"]');
        const codeField = editor.querySelector('[name="code"]');
        const rename = form.querySelector('[data-rename-script]');
        let inputToken, inputKind, outputToken, busy = false;

        const script = () => state.scripts.find(item => item.id === state.selected);
        const save = () => {
            try { (globalThis.AnnoRecords || localStorage).setItem(storageKey, JSON.stringify(state)); }
            catch (_) { status.textContent = '脚本未保存，请检查数据目录'; }
        };

        const scriptSelect = AnnoSelect.create({
            ariaLabel: '选择脚本',
            placeholder: '选择脚本',
            options: state.scripts.map(item => ({value: item.id, label: item.name.trim() || '未命名脚本'})),
            value: state.selected,
            onChange: value => {
                state.selected = value;
                loadEditor();
                save();
            },
        });
        form.querySelector('[data-script-select]').replaceWith(scriptSelect.element);

        const dependencySelect = isPython ? AnnoSelect.create({
            ariaLabel: 'Python 依赖',
            placeholder: '选择依赖',
            options: dependencyOptions,
            value: '',
            onChange: value => {
                const active = script();
                if (!active) return;
                active.dependency = value;
                save();
            },
        }) : null;
        if (dependencySelect) form.querySelector('[data-dependency-select]').replaceWith(dependencySelect.element);

        const refreshOptions = () => {
            scriptSelect.setOptions(state.scripts.map(item => ({value: item.id, label: item.name.trim() || '未命名脚本'})));
            scriptSelect.setValue(state.selected || '');
        };

        const update = () => {
            const active = script();
            run.disabled = busy || !inputToken || !outputToken || !active?.code.trim();
            scriptSelect.setDisabled(busy || !active);
            form.querySelector('[data-new-script]').disabled = busy;
            editor.hidden = !active;
            form.querySelector('[data-workbench-empty]').hidden = !!active;
            codeField.disabled = busy;
            rename.disabled = busy || !active;
            form.querySelector('[data-delete-script]').disabled = busy;
            for (const button of form.querySelectorAll('[data-pick]')) {
                button.disabled = busy || !active || (!button.dataset.pick.startsWith('input') && !inputToken);
            }
            if (dependencySelect) dependencySelect.setDisabled(busy || !active);
        };

        const loadEditor = () => {
            const active = script();
            codeField.value = active?.code || '';
            if (dependencySelect) dependencySelect.setValue(active?.dependency || '');
            refreshOptions();
            update();
        };

        const startRename = () => {
            nameField.value = script().name;
            picker.hidden = true;
            nameField.hidden = false;
            nameField.focus();
            nameField.select();
        };
        const endRename = (apply, focus = false) => {
            if (nameField.hidden) return;
            nameField.hidden = true;
            picker.hidden = false;
            const active = script();
            if (apply && active) {
                active.name = nameField.value.trim() || '未命名脚本';
                refreshOptions();
                save();
            }
            if (focus) picker.querySelector('button')?.focus();
        };
        rename.addEventListener('click', startRename);
        nameField.addEventListener('blur', () => endRename(true));
        nameField.addEventListener('keydown', event => {
            if (event.isComposing || !['Escape', 'Enter'].includes(event.key)) return;
            event.preventDefault();
            endRename(event.key === 'Enter', true);
        });
        codeField.addEventListener('input', () => {
            const active = script();
            if (!active) return;
            active.code = codeField.value;
            update();
            save();
        });

        const perform = async callback => {
            if (busy) return;
            busy = true;
            update();
            try { await callback(); }
            catch (error) { status.textContent = error.message || '脚本运行失败'; }
            finally { busy = false; update(); }
        };

        const pickPath = async kind => {
            if (typeof globalThis.__annoNativePickPath === 'function') {
                const modes = {input: 'script-input', 'input-directory': 'directory', output: 'script-output', directory: 'directory'};
                const basename = input.value.split(/[\\/]/).pop();
                const stem = inputKind === 'input-directory' ? basename : basename.replace(/\.[^.]+$/, '');
                const path = await globalThis.__annoNativePickPath(modes[kind], kind === 'output' && stem ? `${stem}-输出` : undefined);
                if (!path) return {cancelled: true};
                return request('register-path', {kind, path}, tool);
            }
            return request('pick', {kind, input: inputToken}, tool);
        };

        form.addEventListener('click', event => {
            if (event.target.closest('[data-new-script]')) {
                const id = crypto.randomUUID();
                state.scripts.push({id, name: '新脚本', language, dependency: '', code: ''});
                state.selected = id;
                loadEditor();
                startRename();
                save();
                return;
            }
            if (event.target.closest('[data-delete-script]')) {
                const active = script();
                if (active) perform(async () => {
                    if (!await modalDialog.confirm('删除这份脚本？脚本内容无法恢复。')) return;
                    state.scripts = state.scripts.filter(item => item.id !== active.id);
                    state.selected = state.scripts[0]?.id || '';
                    loadEditor();
                    save();
                });
                return;
            }
            const button = event.target.closest('[data-pick]');
            if (!button) return;
            perform(async () => {
                const kind = button.dataset.pick;
                const result = await pickPath(kind);
                if (result.cancelled) return;
                status.textContent = '';
                if (kind.startsWith('input')) {
                    input.value = result.path;
                    inputToken = result.token;
                    inputKind = kind;
                } else {
                    output.value = result.path;
                    outputToken = result.token;
                }
                update();
            });
        });

        form.addEventListener('submit', event => {
            event.preventDefault();
            const active = script();
            if (!active || !inputToken || !outputToken || !active.code.trim()) return;
            perform(async () => {
                log.hidden = true;
                log.textContent = '';
                status.textContent = '运行中…';
                const params = {input: inputToken, output: outputToken, language};
                if (!isPython) {
                    const {data} = await request('read', params, tool);
                    const result = await runJavaScript(active.code, data);
                    log.textContent = result.log || '';
                    log.hidden = !log.textContent;
                    if (result.error) throw new Error(result.error);
                    params.data = result.data;
                } else {
                    params.code = active.code;
                    params.dependency = active.dependency || '';
                }
                const result = await request('run', params, tool);
                if (result.log) { log.textContent = result.log; log.hidden = false; }
                status.textContent = `${result.dependencyInstalled ? '依赖已安装。' : ''}已输出至 ${result.path}`;
            });
        });

        loadEditor();
        return {element: form, title};
    }

    return {mount};
})();

PluginHub.register({
    id: 'js-workbench',
    aliases: ['text-dedupe'],
    title: 'JS 工作台',
    icon: 'code',
    description: '编写并运行 JavaScript 脚本，处理文本文件。',
    mount: () => ScriptWorkbench.mount({language: 'js', tool: 'js-workbench', storageKey: 'scriptWorkbenchJsV1', title: 'JS 工作台'}),
});

PluginHub.register({
    id: 'python-workbench',
    aliases: ['csv-markdown'],
    title: 'Python 工作台',
    icon: 'terminal',
    description: '编写并运行 Python 脚本，处理文本文件。',
    mount: () => ScriptWorkbench.mount({language: 'python', tool: 'python-workbench', storageKey: 'scriptWorkbenchPythonV1', title: 'Python 工作台'}),
});
