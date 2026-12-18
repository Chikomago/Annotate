/** Appearance selection. Annotation swatch colors remain project data. */
const ThemeManager = {
    key: 'annotateAppearance',
    legacyKey: 'annotateTheme',
    choices: new Set(['light', 'dark', 'system']),
    media: null,

    saved() {
        try {
            const mode = localStorage.getItem(this.key);
            if (this.choices.has(mode)) return mode;
            const legacy = localStorage.getItem(this.legacyKey);
            if (legacy === 'paper') return 'light';
            if (['tide', 'dusk', 'amber'].includes(legacy)) return 'dark';
        } catch (_) { /* Storage can be unavailable. */ }
        return 'system';
    },

    current() {
        const mode = document.documentElement.dataset.appearance;
        return this.choices.has(mode) ? mode : this.saved();
    },

    apply(mode, persist = false) {
        if (!this.choices.has(mode)) return;
        const resolved = mode === 'system' ? (this.media?.matches ? 'dark' : 'light') : mode;
        const root = document.documentElement;
        root.dataset.appearance = mode;
        root.dataset.theme = resolved;
        root.classList.toggle('dark', resolved === 'dark');
        const shortcut = document.getElementById('window-theme-toggle');
        if (shortcut) {
            const next = resolved === 'dark' ? '切换到浅色模式' : '切换到深色模式';
            shortcut.title = next;
            shortcut.setAttribute('aria-label', next);
            shortcut.firstElementChild.textContent = resolved === 'dark' ? 'light_mode' : 'dark_mode';
        }
        document.querySelectorAll('[data-theme-choice]').forEach(button => {
            button.setAttribute('aria-pressed', String(button.dataset.themeChoice === mode));
        });
        if (persist) {
            try { localStorage.setItem(this.key, mode); } catch (_) { /* Storage can be unavailable. */ }
            this.saveStartupAppearance(mode);
        }
    },

    saveStartupAppearance(mode) {
        if (!window.__TAURI_INTERNALS__) return;
        void fetch('/api/runtime/appearance', {
            method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({mode})
        }).catch(() => {});
    },

    bootstrap() {
        this.media = window.matchMedia?.('(prefers-color-scheme: dark)') || null;
        const mode = this.saved();
        this.apply(mode);
        this.saveStartupAppearance(mode);
        if (this.media) {
            const update = () => { if (this.current() === 'system') this.apply('system'); };
            if (this.media.addEventListener) this.media.addEventListener('change', update);
            else this.media.addListener?.(update);
        }
    },

    initSettings() {
        this.apply(this.current());
        document.querySelectorAll('[data-theme-choice]').forEach(button => {
            button.addEventListener('click', () => this.apply(button.dataset.themeChoice, true));
        });
    }
};

ThemeManager.bootstrap();

document.addEventListener('DOMContentLoaded', () => {
    const shortcut = document.getElementById('window-theme-toggle');
    if (!shortcut) return;
    ThemeManager.apply(ThemeManager.current());
    shortcut.addEventListener('click', () => {
        ThemeManager.apply(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
    });
});
