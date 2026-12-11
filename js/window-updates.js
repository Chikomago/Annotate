(() => {
    const button = document.getElementById('window-update');
    if (!button) return;

    const checkedKey = 'annoUpdateCheckedDay';
    const versionKey = 'annoAvailableVersion';
    const reminderKey = 'annoUpdateReminderVersion';
    const storage = {
        get(key) {
            try { return localStorage.getItem(key); } catch (_) { return null; }
        },
        set(key, value) {
            try { localStorage.setItem(key, value); } catch (_) { /* Storage is optional. */ }
        },
    };
    const today = () => {
        const now = new Date();
        return [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-');
    };
    const about = document.getElementById('window-about');
    const checkButton = document.getElementById('window-about-check');
    const installButton = document.getElementById('window-about-install');
    const status = document.getElementById('window-about-status');
    const progress = document.getElementById('window-about-progress');
    const dot = button.querySelector('[data-update-dot]');
    let checkedDay = storage.get(checkedKey);
    let rememberedVersion = storage.get(versionKey);
    let lastAttempt = 0;
    let busy = false;

    const report = message => {
        status.textContent = message;
        status.hidden = !message;
    };
    const showVersion = version => {
        rememberedVersion = version;
        dot.hidden = !version;
        const label = version ? `关于 Anno，有新版本 ${version}` : '关于 Anno';
        button.title = label;
        button.setAttribute('aria-label', label);
        storage.set(versionKey, version || '');
    };
    showVersion(rememberedVersion);

    const request = async path => {
        const method = path === 'status' || path === 'progress' ? 'GET' : 'POST';
        const response = await fetch(`/api/runtime/update/${path}`, {method});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
    };
    const setBusy = active => {
        busy = active;
        checkButton.disabled = active;
        installButton.disabled = active;
    };

    const check = async (manual = false) => {
        const day = today();
        if (busy || (!manual && (document.hidden || checkedDay === day || Date.now() - lastAttempt < 15 * 60 * 1000))) return;
        setBusy(true);
        lastAttempt = Date.now();
        installButton.hidden = true;
        progress.hidden = true;
        if (manual || about.open) report('正在检查更新…');
        try {
            const {available, installAvailable} = await request('status');
            if (!available) {
                showVersion('');
                checkedDay = day;
                report('当前版本未连接更新服务。');
                return;
            }
            const {version} = await request('check');
            checkedDay = day;
            storage.set(checkedKey, day);
            showVersion(version);
            if (!version) {
                report('已是最新版本。');
                return;
            }
            installButton.hidden = installAvailable === false;
            report(installButton.hidden
                ? `发现新版本 ${version}。请在发布版中安装。`
                : `发现新版本 ${version}。安装前请先保存正在编辑的内容。`);
            if (!manual && storage.get(reminderKey) !== version) {
                if (!about.open) about.showModal();
                storage.set(reminderKey, version);
            }
        } catch (error) {
            report(`检查更新失败：${error.message}`);
        } finally {
            setBusy(false);
        }
    };

    const install = async () => {
        if (busy || installButton.hidden) return;
        setBusy(true);
        report('正在下载更新…');
        progress.removeAttribute('value');
        progress.hidden = false;
        let polling = true;
        let timer;
        const refresh = async () => {
            try {
                const result = await request('progress');
                if (!polling) return;
                if (result.installing) {
                    progress.value = 1;
                    report('正在安装更新…');
                } else if (result.total > 0) {
                    const fraction = Math.min(1, result.downloaded / result.total);
                    progress.value = fraction;
                    report(`正在下载更新… ${Math.floor(fraction * 100)}%`);
                }
            } catch (_) { /* The install request reports any failure itself. */ }
            if (polling) timer = setTimeout(refresh, 500);
        };
        progress.max = 1;
        void refresh();
        try {
            await request('install');
            progress.value = 1;
            showVersion('');
            installButton.hidden = true;
            report('更新已安装，请重启应用。');
        } catch (error) {
            installButton.hidden = true;
            progress.hidden = true;
            report(`更新失败：${error.message}。请重新检查更新。`);
        } finally {
            polling = false;
            clearTimeout(timer);
            setBusy(false);
        }
    };

    button.addEventListener('click', () => {
        if (about.open) return;
        if (rememberedVersion && !status.textContent) report(`发现新版本 ${rememberedVersion}，可检查更新。`);
        about.showModal();
    });
    checkButton.addEventListener('click', () => void check(true));
    installButton.addEventListener('click', () => void install());
    window.addEventListener('focus', () => void check());
    document.addEventListener('visibilitychange', () => void check());
    setInterval(() => void check(), 60 * 1000);
    void check();
})();
