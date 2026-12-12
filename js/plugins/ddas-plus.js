PluginHub.register({
    id: 'ddas-plus',
    aliases: ['ddas-plus'],
    title: 'DDAS PLUS',
    icon: 'extension',
    description: '从图片生成配置，批量处理 DDAS 任务。',
    mount() {
        const frame = document.createElement('iframe');
        frame.className = 'ddas-plugin-frame';
        frame.title = 'DDAS PLUS';
        const hostRoot = document.documentElement;
        const syncTheme = () => {
            const embedded = frame.contentDocument;
            if (!embedded || embedded.URL === 'about:blank') return;
            embedded.documentElement.dataset.annoTheme = hostRoot.dataset.theme || 'light';
            const theme = getComputedStyle(hostRoot);
            for (const token of ['canvas-950', 'canvas-900', 'canvas-800', 'canvas-700', 'ink-100', 'ink-300', 'accent-500', 'accent-900', 'accent-wash']) {
                embedded.documentElement.style.setProperty(`--anno-${token}`, theme.getPropertyValue(`--${token}`));
            }
            if (!embedded.getElementById('anno-ddas-theme')) {
                const stylesheet = embedded.createElement('link');
                stylesheet.id = 'anno-ddas-theme';
                stylesheet.rel = 'stylesheet';
                stylesheet.href = '/css/ddas-embedded.css?v=2';
                embedded.head.append(stylesheet);
            }
        };
        frame.addEventListener('load', syncTheme);
        const themeObserver = new MutationObserver(syncTheme);
        themeObserver.observe(hostRoot, {attributes: true, attributeFilter: ['data-theme']});
        frame.src = '/assets/ddas-plus/index.html';
        return {
            element: frame,
            onNativeDrop(detail) {
                if (!frame.contentWindow || !detail) return;
                const rect = frame.getBoundingClientRect();
                if (detail.x < rect.left || detail.x >= rect.right || detail.y < rect.top || detail.y >= rect.bottom) return;
                frame.contentWindow.postMessage({
                    type: 'anno-ddas-file-drop',
                    x: detail.x - rect.left,
                    y: detail.y - rect.top,
                    paths: detail.paths,
                }, window.location.origin);
            }
        };
    }
});
