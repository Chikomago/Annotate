/* Self-built select following the Anno design language (no native <select>). */
(() => {
    let active = null;
    let panel;
    let listIdCounter = 0;

    const ensurePanel = () => {
        if (panel) return panel;
        panel = document.createElement('div');
        panel.className = 'anno-select-panel';
        panel.setAttribute('role', 'listbox');
        panel.hidden = true;
        document.body.append(panel);
        return panel;
    };

    const place = () => {
        if (!active) return;
        const { trigger } = active;
        const rect = trigger.getBoundingClientRect();
        const width = Math.max(panel.offsetWidth, rect.width);
        const height = panel.offsetHeight;
        panel.style.width = `${width}px`;
        const roomBelow = innerHeight - rect.bottom - 12;
        const roomAbove = rect.top - 12;
        const top = roomBelow >= height || roomBelow >= roomAbove ? rect.bottom + 6 : rect.top - height - 6;
        panel.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - width - 8))}px`;
        panel.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
    };

    const close = (restoreFocus = false) => {
        if (!active) return;
        const { trigger } = active;
        active = null;
        panel.hidden = true;
        panel.replaceChildren();
        trigger.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', onOutside, true);
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        if (restoreFocus && trigger.isConnected) trigger.focus();
    };

    const onOutside = event => {
        if (active && !panel.contains(event.target) && !active.trigger.contains(event.target)) close();
    };

    const onPanelKeydown = event => {
        if (!active) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close(true);
            return;
        }
        if (event.key === 'Tab') {
            close();
            return;
        }
        const options = [...panel.querySelectorAll('[role="option"]:not([aria-disabled="true"])')];
        const index = options.indexOf(document.activeElement);
        const next = {ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: options.length - 1}[event.key];
        if (next !== undefined && options.length) {
            event.preventDefault();
            options[(next + options.length) % options.length].focus();
        }
    };

    ensurePanel().addEventListener('keydown', onPanelKeydown);

    const normalize = option => typeof option === 'string' ? {value: option, label: option} : option;

    function create(config = {}) {
        let options = (config.options || []).map(normalize);
        let current = config.value ?? '';
        let disabled = !!config.disabled;
        const placeholder = config.placeholder || '请选择';
        const ariaLabel = config.ariaLabel || placeholder;
        const onChange = typeof config.onChange === 'function' ? config.onChange : () => {};
        const listId = `anno-select-list-${++listIdCounter}`;

        const root = document.createElement('div');
        root.className = 'anno-select';

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'anno-select-trigger';
        trigger.setAttribute('role', 'combobox');
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-controls', listId);
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', ariaLabel);

        const caption = document.createElement('span');
        caption.className = 'anno-select-value';
        const icon = document.createElement('span');
        icon.className = 'material-symbols-outlined anno-select-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = 'expand_more';
        trigger.append(caption, icon);
        root.append(trigger);

        const render = () => {
            const selected = options.find(option => option.value === current);
            caption.textContent = selected ? (selected.label ?? selected.value) : placeholder;
            caption.classList.toggle('is-placeholder', !selected);
            trigger.setAttribute('aria-label', `${ariaLabel}，${caption.textContent}`);
        };

        const setValue = value => {
            current = value;
            render();
        };

        const setOptions = next => {
            options = (next || []).map(normalize);
            if (!options.some(option => option.value === current)) current = options[0]?.value ?? '';
            render();
        };

        const setDisabled = next => {
            disabled = !!next;
            trigger.disabled = disabled;
            if (disabled && active?.trigger === trigger) close();
        };

        const openPanel = () => {
            if (disabled) return;
            if (active?.trigger === trigger) return close(true);
            close();
            panel.id = listId;
            panel.setAttribute('aria-label', ariaLabel);
            const buttons = options.map(option => {
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'anno-select-option';
                button.setAttribute('role', 'option');
                button.setAttribute('aria-selected', String(option.value === current));
                if (option.disabled) button.setAttribute('aria-disabled', 'true');
                const text = document.createElement('span');
                text.textContent = option.label ?? option.value;
                button.append(text);
                if (option.value === current) {
                    const check = document.createElement('span');
                    check.className = 'material-symbols-outlined';
                    check.setAttribute('aria-hidden', 'true');
                    check.textContent = 'check';
                    button.append(check);
                }
                button.addEventListener('click', () => {
                    if (option.disabled) return;
                    const changed = option.value !== current;
                    setValue(option.value);
                    close(true);
                    if (changed) onChange(option.value);
                });
                return button;
            });
            if (buttons.length) panel.append(...buttons);
            else {
                const empty = document.createElement('span');
                empty.className = 'anno-select-empty';
                empty.textContent = '暂无选项';
                panel.append(empty);
            }
            document.body.append(panel);
            active = {trigger};
            panel.hidden = false;
            trigger.setAttribute('aria-expanded', 'true');
            place();
            document.addEventListener('pointerdown', onOutside, true);
            window.addEventListener('resize', place);
            window.addEventListener('scroll', place, true);
            (panel.querySelector('[aria-selected="true"]') || panel.querySelector('[role="option"]'))?.focus({preventScroll: true});
        };

        trigger.addEventListener('click', openPanel);
        trigger.addEventListener('keydown', event => {
            if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(event.key)) {
                event.preventDefault();
                openPanel();
            }
        });

        render();
        trigger.disabled = disabled;
        return {element: root, setValue, setOptions, setDisabled, get value() { return current; }};
    }

    globalThis.AnnoSelect = {create, close};
})();
