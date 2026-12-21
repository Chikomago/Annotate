(() => {
    const button = document.getElementById('window-update');
    if (!button) return;

    const versionKey = 'annoAvailableVersion';
    const mirrorKey = 'annoUpdateMirror';
    const retryInterval = 15 * 60 * 1000;
    const startupRetryDelay = 15000;
    const storage = {
        get(key) {
            try { return localStorage.getItem(key); } catch (_) { return null; }
        },
        set(key, value) {
            try { localStorage.setItem(key, value); } catch (_) { /* Storage is optional. */ }
        },
    };
    const about = document.getElementById('window-about');
    const reminder = document.getElementById('window-update-reminder');
    const reminderVersion = document.getElementById('window-update-reminder-version');
    const reminderNotes = document.getElementById('window-update-notes');
    const reminderInstall = document.getElementById('window-update-reminder-install');
    const checkButton = document.getElementById('window-about-check');
    const installButton = document.getElementById('window-about-install');
    const restartButton = document.getElementById('window-about-restart');
    const cancelButton = document.getElementById('window-about-cancel');
    const status = document.getElementById('window-about-status');
    const progress = document.getElementById('window-about-progress');
    const mirror = document.getElementById('window-update-mirror');
    mirror.value = storage.get(mirrorKey) || '';
    const dot = button.querySelector('[data-update-dot]');
    let remindedVersion = '';
    let rememberedVersion = storage.get(versionKey);
    let lastAttempt = 0;
    let busy = false;
    let startupRetryScheduled = false;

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

    const showReminder = (version, notes, canInstall) => {
        reminderVersion.textContent = `版本 ${version}`;
        reminderNotes.textContent = notes?.trim() || '此版本未附更新日志。';
        reminderInstall.hidden = !canInstall;
        if (!reminder.open) reminder.showModal();
    };

    const request = async path => {
        const method = ['status', 'progress', 'history'].includes(path) ? 'GET' : 'POST';
        const options = {method};
        if (path === 'check') {
            options.headers = {'Content-Type': 'application/json'};
            options.body = JSON.stringify({mirror: mirror.value.trim()});
        }
        const response = await fetch(`/api/runtime/update/${path}`, options);
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
        return result;
    };
    const setBusy = active => {
        busy = active;
        checkButton.disabled = active;
        installButton.disabled = active;
        reminderInstall.disabled = active;
        mirror.disabled = active || !restartButton.hidden;
    };

    const showInstalled = () => {
        progress.hidden = false;
        progress.value = 1;
        cancelButton.hidden = true;
        showVersion('');
        installButton.hidden = true;
        checkButton.hidden = true;
        restartButton.hidden = false;
        mirror.disabled = true;
        report('更新已安装，请重启应用。');
    };

    const check = async (manual = false) => {
        if (busy || !restartButton.hidden || (!manual && (Date.now() - lastAttempt < retryInterval))) return;
        setBusy(true);
        lastAttempt = Date.now();
        installButton.hidden = true;
        progress.hidden = true;
        if (manual || about.open) report('正在检查更新…');
        try {
            const {available, installAvailable} = await request('status');
            if (!available) {
                showVersion('');
                report('当前版本未连接更新服务。');
                if (!manual && !startupRetryScheduled) {
                    startupRetryScheduled = true;
                    setTimeout(() => { lastAttempt = 0; void check(); }, startupRetryDelay);
                }
                return;
            }
            const {version, notes} = await request('check');
            showVersion(version);
            if (!version) {
                report('已是最新版本。');
                return;
            }
            installButton.hidden = installAvailable === false;
            report(installButton.hidden
                ? `发现新版本 ${version}。请在发布版中安装。`
                : `发现新版本 ${version}。安装前请先保存正在编辑的内容。`);
            if (manual || remindedVersion !== version) {
                showReminder(version, notes, installAvailable !== false);
                remindedVersion = version;
            }
        } catch (error) {
            report(`检查更新失败：${error.message}`);
            if (!manual && !startupRetryScheduled) {
                startupRetryScheduled = true;
                setTimeout(() => { lastAttempt = 0; void check(); }, startupRetryDelay);
            }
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
        cancelButton.hidden = false;
        cancelButton.disabled = false;
        let polling = true;
        let timer;
        const refresh = async () => {
            try {
                const result = await request('progress');
                if (!polling) return;
                if (result.installed) {
                    showInstalled();
                } else if (result.installing) {
                    cancelButton.hidden = true;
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
            const result = await request('install');
            polling = false;
            if (result.cancelled) {
                progress.hidden = true;
                report('');
                return;
            }
            showInstalled();
        } catch (error) {
            installButton.hidden = true;
            progress.hidden = true;
            report(`更新失败：${error.message}。请重新检查更新。`);
        } finally {
            polling = false;
            clearTimeout(timer);
            cancelButton.hidden = true;
            setBusy(false);
        }
    };

    button.addEventListener('click', () => {
        if (about.open) return;
        if (rememberedVersion && !status.textContent) report(`发现新版本 ${rememberedVersion}，可检查更新。`);
        about.showModal();
        void request('progress').then(result => {
            if (result.installed) showInstalled();
        }).catch(() => {});
    });
    checkButton.addEventListener('click', () => void check(true));
    document.getElementById('window-update-history').addEventListener('click', async () => {
        const history = document.getElementById('window-update-history-dialog');
        const notes = document.getElementById('window-update-history-notes');
        notes.textContent = '正在读取更新记录…';
        history.showModal();
        try {
            const result = await request('history');
            notes.textContent = result.notes;
        } catch (error) {
            notes.textContent = error.message;
        }
    });
    mirror.addEventListener('change', () => {
        mirror.value = mirror.value.trim();
        storage.set(mirrorKey, mirror.value);
        lastAttempt = 0;
        remindedVersion = '';
        showVersion('');
        report('');
        installButton.hidden = true;
        progress.hidden = true;
    });
    installButton.addEventListener('click', () => void install());
    cancelButton.addEventListener('click', async () => {
        cancelButton.disabled = true;
        try {
            const result = await request('cancel');
            if (result.cancelled || !busy) return;
        } catch (error) {
            if (busy) report(`取消下载失败：${error.message}`);
        }
        cancelButton.disabled = false;
    });
    restartButton.addEventListener('click', async () => {
        restartButton.disabled = true;
        report('正在重启 Anno…');
        try {
            await request('restart');
        } catch (error) {
            restartButton.disabled = false;
            report(`无法重启：${error.message}`);
        }
    });
    reminderInstall.addEventListener('click', () => {
        if (busy || installButton.hidden) return;
        reminder.close();
        if (!about.open) about.showModal();
        void install();
    });
    window.addEventListener('focus', () => void check());
    document.addEventListener('visibilitychange', () => void check());
    setInterval(() => void check(), retryInterval);
    void check();
})();
