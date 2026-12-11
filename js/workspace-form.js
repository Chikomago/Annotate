const WorkspaceForm = {
    dialog(id, title, fields, actions, formId = '') {
        return `<section role="dialog" aria-modal="true" aria-labelledby="${id}" class="workspace-form-dialog">
            <header><h2 id="${id}">${title}</h2><button type="button" data-close aria-label="关闭"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></header>
            <form ${formId ? `id="${formId}"` : ''}>
                <div class="workspace-form-fields">${fields}</div>
                <footer>${actions}</footer>
            </form>
        </section>`;
    },

    enhance(overlay, selector = 'select, input[type="date"], input[list]') {
        const dialog = overlay.querySelector('[role=dialog]');
        const panelPrefix = overlay.querySelector('h2[id]')?.id || overlay.id || 'workspace';
        let active;
        const dismiss = (restoreFocus = false) => {
            if (!active) return;
            const { trigger, panel, cleanup } = active;
            active = null;
            cleanup?.();
            panel.remove();
            trigger.setAttribute('aria-expanded', 'false');
            if (restoreFocus && trigger.isConnected) trigger.focus({preventScroll: true});
        };
        const place = () => {
            if (!active) return;
            const {trigger, panel} = active;
            const rect = trigger.getBoundingClientRect();
            if (!dialog && !panel.classList.contains('workspace-form-calendar')) {
                panel.style.minWidth = `${Math.min(rect.width, innerWidth - 16)}px`;
            }
            const width = panel.offsetWidth;
            const height = panel.offsetHeight;
            const roomBelow = innerHeight - rect.bottom - 14;
            const roomAbove = rect.top - 14;
            panel.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - width - 8))}px`;
            const top = roomBelow >= height || roomBelow >= roomAbove ? rect.bottom + 6 : rect.top - height - 6;
            panel.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
        };
        const onOutside = event => {
            if (active && !active.panel.contains(event.target) && !active.trigger.contains(event.target)) dismiss();
        };
        const onKey = event => {
            if (!active) return;
            if (event.key === 'Tab') dismiss(true);
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                dismiss(true);
            }
        };
        if (dialog) {
            overlay.addEventListener('pointerdown', onOutside);
            overlay.addEventListener('keydown', onKey);
            overlay.addEventListener('scroll', place, true);
        }
        overlay.querySelectorAll(selector).forEach((source, index) => {
            const date = source.type === 'date';
            const listId = source.getAttribute('list');
            const list = listId && [...overlay.querySelectorAll('datalist')].find(item => item.id === listId);
            const optionSource = source.options || list?.options;
            if (list) source.removeAttribute('list');
            const trigger = document.createElement('button');
            trigger.type = 'button';
            trigger.className = 'workspace-form-trigger';
            const field = source.closest('label');
            const label = source.getAttribute('aria-label') || field?.querySelector('span')?.textContent || field?.firstChild?.textContent.trim() || '';
            const panelId = `${panelPrefix}-options-${source.id || source.name || index}`;
            trigger.setAttribute('aria-controls', panelId);
            trigger.setAttribute('aria-expanded', 'false');
            trigger.setAttribute('aria-haspopup', date ? 'dialog' : 'listbox');
            if (list) {
                const row = document.createElement('div');
                row.className = 'workspace-form-combo';
                source.before(row);
                row.append(source, trigger);
            } else {
                source.classList.add('workspace-form-source');
                source.hidden = true;
                field?.addEventListener('click', event => {
                    if (trigger.contains(event.target)) return;
                    event.preventDefault();
                    trigger.click();
                });
                source.setAttribute('aria-hidden', 'true');
                source.tabIndex = -1;
                source.after(trigger);
            }
            const update = () => {
                const value = date ? source.value : source.selectedOptions?.[0]?.textContent || '';
                trigger.innerHTML = '';
                if (!list) {
                    const title = document.createElement('span');
                    title.textContent = value || (date ? '选择日期' : '请选择');
                    title.className = value ? '' : 'workspace-form-placeholder';
                    trigger.append(title);
                }
                const icon = document.createElement('span');
                icon.className = 'material-symbols-outlined';
                icon.setAttribute('aria-hidden', 'true');
                icon.textContent = date ? 'calendar_today' : 'expand_more';
                trigger.append(icon);
                trigger.setAttribute('aria-label', list ? `选择${label}` : `${label}，${trigger.firstChild.textContent}`);
            };
            const choose = value => {
                source.value = value;
                source.dispatchEvent(new Event('input', {bubbles: true}));
                source.dispatchEvent(new Event('change', {bubbles: true}));
                update();
                dismiss(true);
            };
            source.addEventListener('change', update);
            if (date) source.addEventListener('invalid', event => {
                event.preventDefault();
                trigger.focus();
                if (active?.trigger !== trigger) trigger.click();
            });
            update();
            trigger.addEventListener('click', () => {
                if (active?.trigger === trigger) return dismiss(true);
                dismiss();
                const panel = document.createElement('div');
                panel.id = panelId;
                panel.className = 'workspace-form-popover';
                panel.setAttribute('aria-label', label);
                active = {trigger, panel};
                if (dialog) {
                    dialog.append(panel);
                } else {
                    panel.classList.add('workspace-page-popover');
                    document.body.append(panel);
                    const listeners = new AbortController();
                    const {signal} = listeners;
                    document.addEventListener('pointerdown', onOutside, {capture: true, signal});
                    panel.addEventListener('keydown', onKey, {signal});
                    trigger.addEventListener('keydown', onKey, {signal});
                    window.addEventListener('scroll', place, {capture: true, signal});
                    window.addEventListener('resize', place, {signal});
                    document.addEventListener('animationend', place, {capture: true, signal});
                    const removal = new MutationObserver(() => { if (!overlay.isConnected) dismiss(); });
                    removal.observe(overlay.parentNode, {childList: true});
                    active.cleanup = () => { listeners.abort(); removal.disconnect(); };
                }
                trigger.setAttribute('aria-expanded', 'true');
                if (date) this.calendar(panel, source.value, choose, place);
                else this.options(panel, optionSource, source.value, choose);
                place();
                (panel.querySelector('[aria-selected="true"], [aria-pressed="true"], [aria-current="date"]') || panel.querySelector('button'))?.focus({preventScroll: true});
            });
            trigger.addEventListener('keydown', event => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                if (active?.trigger !== trigger) trigger.click();
            });
        });
    },

    options(panel, options, value, choose) {
        panel.setAttribute('role', 'listbox');
        for (const option of Array.from(options).filter(item => !item.disabled)) {
            const button = document.createElement('button');
            button.type = 'button';
            button.setAttribute('role', 'option');
            button.setAttribute('aria-selected', String(option.value === value));
            button.textContent = option.label || option.textContent || option.value;
            button.onclick = () => choose(option.value);
            panel.append(button);
        }
        if (!panel.children.length) panel.textContent = '还没有可选项';
        panel.addEventListener('keydown', event => {
            const buttons = [...panel.querySelectorAll('button')];
            const index = buttons.indexOf(event.target);
            const next = {ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1}[event.key];
            if (next === undefined || !buttons.length) return;
            event.preventDefault();
            buttons[(next + buttons.length) % buttons.length].focus();
        });
    },

    calendar(panel, value, choose, place) {
        panel.setAttribute('role', 'dialog');
        panel.classList.add('workspace-form-calendar');
        const today = new Date();
        const key = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const start = value ? new Date(`${value}T12:00:00`) : today;
        const month = new Date(start.getFullYear(), start.getMonth(), 1, 12);
        const render = () => {
            const year = month.getFullYear(), index = month.getMonth();
            const offset = (month.getDay() + 6) % 7;
            const days = Array.from({length: 42}, (_, position) => {
                const date = new Date(year, index, position - offset + 1, 12);
                const iso = key(date);
                return `<button type="button" data-day="${iso}" aria-label="${iso}" aria-pressed="${iso === value}" ${iso === key(today) ? 'aria-current="date"' : ''} class="${date.getMonth() === index ? '' : 'outside-month'}">${date.getDate()}</button>`;
            }).join('');
            panel.innerHTML = `<header><strong aria-live="polite">${year}年${index + 1}月</strong><button type="button" data-month="-1" aria-label="上个月">‹</button><button type="button" data-month="1" aria-label="下个月">›</button></header>
                <div class="workspace-calendar-grid">${['一','二','三','四','五','六','日'].map(day => `<span aria-hidden="true">${day}</span>`).join('')}${days}</div>
                <footer><button type="button" data-day="">清除日期</button><button type="button" data-day="${key(today)}">今天</button></footer>`;
            place();
        };
        panel.addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            if ('day' in button.dataset) return choose(button.dataset.day);
            const step = button.dataset.month;
            month.setMonth(month.getMonth() + Number(step));
            render();
            panel.querySelector(`[data-month="${step}"]`).focus();
        });
        panel.addEventListener('keydown', event => {
            const step = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7}[event.key];
            const buttons = [...panel.querySelectorAll('.workspace-calendar-grid button')];
            const index = buttons.indexOf(event.target);
            if (step === undefined || index < 0) return;
            event.preventDefault();
            const date = new Date(`${event.target.dataset.day}T12:00:00`);
            date.setDate(date.getDate() + step);
            if (!buttons[index + step]) {
                month.setFullYear(date.getFullYear(), date.getMonth(), 1);
                render();
            }
            panel.querySelector(`[data-day="${key(date)}"]`)?.focus();
        });
        render();
    }
};
