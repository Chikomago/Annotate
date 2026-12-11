/* The host keeps each plugin mounted for the lifetime of the workbench. */
const PluginHub = (() => {
    const plugins = new Map();
    const aliases = new Map();
    const instances = new Map();

    function register(plugin) {
        plugins.set(plugin.id, plugin);
        for (const alias of plugin.aliases || []) aliases.set(alias, plugin.id);
    }

    function activePlugin(page, params) {
        return plugins.get(page === 'plugins' ? (aliases.get(params.plugin) || params.plugin) : aliases.get(page));
    }

    function catalog(selectedId) {
        const root = document.createElement('section');
        root.className = 'plugin-catalog';
        const title = document.createElement('h1');
        title.textContent = '插件';
        root.append(title);
        if (selectedId) {
            const hint = document.createElement('p');
            hint.textContent = '未找到此插件，请从列表打开。';
            root.append(hint);
        }
        const list = document.createElement('div');
        list.className = 'plugin-catalog-grid';
        for (const plugin of plugins.values()) {
            const link = document.createElement('a');
            link.href = `#plugins?plugin=${encodeURIComponent(plugin.id)}`;
            link.className = 'plugin-card';
            const icon = document.createElement('span');
            icon.className = 'material-symbols-outlined';
            icon.setAttribute('aria-hidden', 'true');
            icon.textContent = plugin.icon;
            const name = document.createElement('strong');
            name.textContent = plugin.title;
            const description = document.createElement('span');
            description.textContent = plugin.description;
            const text = document.createElement('div');
            text.append(name, description);
            link.append(icon, text);
            list.append(link);
        }
        root.append(list);
        return root;
    }

    function mountPlugin(plugin, host) {
        if (instances.has(plugin.id)) return;
        const panel = document.createElement('section');
        panel.className = 'plugin-panel';
        panel.hidden = true;
        const instance = plugin.mount();
        instance.element.classList.add('plugin-content');
        panel.append(instance.element);
        host.append(panel);
        instances.set(plugin.id, {panel, instance});
    }

    function install(router, pageContainer) {
        const host = document.createElement('div');
        host.className = 'plugin-host';
        host.hidden = true;
        const back = document.getElementById('window-plugin-back');
        pageContainer.after(host);
        router.registerRoutes({
            plugins: params => activePlugin('plugins', params) ? '' : catalog(params.plugin),
            ...Object.fromEntries([...aliases.keys()].map(alias => [alias, () => '']))
        });
        let current;
        router.onNavigate((page, _previous, params) => {
            const plugin = activePlugin(page, params);
            if (plugin) mountPlugin(plugin, host);
            current = plugin && instances.get(plugin.id);
            for (const entry of instances.values()) entry.panel.hidden = entry !== current;
            host.hidden = !current;
            back.hidden = !current;
            pageContainer.hidden = !!current;
        });
        window.addEventListener('anno-native-file-drop', event => current?.instance.onNativeDrop?.(event.detail));
    }

    return {register, install, handles: page => page === 'plugins' || aliases.has(page)};
})();
