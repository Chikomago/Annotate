/* Todo workbench and the overview summary. */
const TodoManager = {
    storageKey: 'businessTodosV1',
    shortcut: 'today',
    systemJobs: new Map(),
    read() {
        const items = BusinessProjects.read(this.storageKey, []);
        return Array.isArray(items) ? items : [];
    },
    save(items) {
        try { (globalThis.AnnoRecords || localStorage).setItem(this.storageKey, JSON.stringify(items)); return true; }
        catch (_) { return false; }
    },
    today() {
        return this.dateKey(new Date());
    },
    pending() {
        return this.read().filter(item => !item.done).sort((a, b) =>
            (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31') ||
            (b.createdAt || '').localeCompare(a.createdAt || ''));
    },
    summaryPanel() {
        return BusinessProjects.panel(`<section id="today-todos">${this.summaryContents()}</section>`);
    },
    pendingToday(items = this.read()) {
        const today = this.today();
        return items.filter(item => item && !item.done && item.dueDate === today)
            .sort((a, b) => (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59') ||
                (b.createdAt || '').localeCompare(a.createdAt || ''));
    },
    summaryContents() {
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const pending = this.pendingToday();
        const rows = pending.map(item => `<div class="today-todo-row">
            <input type="checkbox" data-today-todo="${escape(item.id)}" aria-label="完成${escape(item.title)}">
            <span class="truncate">${escape(item.title)}</span>
            ${item.dueTime ? `<time>${escape(item.dueTime)}</time>` : ''}
        </div>`).join('');
        return `<div class="flex items-center justify-between p-5"><div><h2 class="font-semibold">今日待办</h2><p class="mt-1 text-sm text-slate-500">${pending.length} 项未完成</p></div><a href="#todos" class="text-sm text-primary hover:underline">查看全部</a></div>${rows || '<p class="px-5 pb-5 text-sm text-slate-500">今天没有未完成的待办。</p>'}`;
    },
    bindOverview(root) {
        const panel = root.querySelector('#today-todos');
        if (!panel) return;
        const render = () => { panel.innerHTML = this.summaryContents(); };
        const report = message => {
            if (!message || !panel.isConnected) return;
            const error = document.createElement('p');
            error.setAttribute('role', 'alert');
            error.className = 'px-5 pb-3 text-sm text-red-500';
            error.textContent = message;
            panel.append(error);
        };
        panel.addEventListener('change', event => {
            const id = event.target.dataset.todayTodo;
            if (!id) return;
            if (!this.update(id, {done: true}, report)) {
                event.target.checked = false;
                return report('保存失败，请检查存储空间');
            }
            render();
        });
        const onRecordsChanged = event => {
            if (event.key === this.storageKey) render();
        };
        window.addEventListener('storage', onRecordsChanged);
        this.watchClock(({dayChanged}) => { if (dayChanged) render(); }, () => {
            window.removeEventListener('storage', onRecordsChanged);
        });
    },
    dateKey(date) {
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    },
    shortcuts: [
        ['today', '今天'],
        ['tomorrow', '明天'],
        ['afterTomorrow', '后天'],
        ['weekend', '本周末'],
        ['nextMonday', '下周一'],
        ['nextWeek', '下周'],
        ['thisWeek', '本周'],
    ],
    relativeDate(shortcut, now = new Date()) {
        const offsets = {today: 0, tomorrow: 1, afterTomorrow: 2, weekend: (6 - now.getDay() + 7) % 7, nextMonday: 7 - (now.getDay() + 6) % 7, nextWeek: 7 - (now.getDay() + 6) % 7};
        const days = shortcut === 'weekend' && now.getDay() === 0 ? 0 : offsets[shortcut];
        return this.dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
    },
    shortcutDates(shortcut, now = new Date()) {
        const weekday = (now.getDay() + 6) % 7;
        const spans = {weekend: [5 - weekday, 2], thisWeek: [-weekday, 7], nextWeek: [7 - weekday, 7]};
        if (!spans[shortcut]) return [this.relativeDate(shortcut, now)];
        const [start, count] = spans[shortcut];
        return Array.from({length: count}, (_, index) => this.dateKey(
            new Date(now.getFullYear(), now.getMonth(), now.getDate() + start + index)
        ));
    },
    clockTime(date = new Date()) {
        return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    },
    statusOf(item, today = this.today(), time = this.clockTime()) {
        if (item.done) return 'done';
        return item.dueDate && (item.dueDate < today ||
            (item.dueDate === today && item.dueTime && item.dueTime < time)) ? 'overdue' : 'pending';
    },
    scheduleTimestamp(item) {
        if (!item.dueDate) return null;
        const [year, month, day] = item.dueDate.split('-').map(Number);
        const [hour, minute] = (item.dueTime || '00:00').split(':').map(Number);
        return new Date(year, month - 1, day, hour, minute).getTime();
    },
    syncSystem(item, previous = null, report = () => {}) {
        if (!item.notify && !item.calendar && !previous?.notify && !previous?.calendarEventId &&
            !item.calendarEventId && !this.systemJobs.has(item.id)) return;
        const prior = this.systemJobs.get(item.id) || Promise.resolve(item.calendarEventId || previous?.calendarEventId || '');
        const job = prior.then(async eventId => {
            let result;
            try {
                if (typeof window.__annoSyncTodo !== 'function') throw new Error('请在 macOS 版 Anno 中使用系统提醒和日历。');
                result = await window.__annoSyncTodo({
                    id: item.id, title: item.title, completed: !!item.done, timestamp: this.scheduleTimestamp(item),
                    allDay: !item.dueTime, notify: !!item.notify, calendar: !!item.calendar,
                    hadNotification: !!previous?.notify, calendarEventId: eventId,
                });
            } catch (error) {
                report(error?.message || String(error));
                return eventId;
            }
            const nextId = result.calendarEventId ?? eventId;
            const errors = [result.notificationError, result.calendarError].filter(Boolean).join(' ');
            const items = this.read();
            const stored = items.find(record => record.id === item.id);
            if (stored && this.systemJobs.get(item.id) === job) {
                stored.calendarEventId = nextId;
                stored.systemError = errors;
                this.save(items);
            }
            report(errors);
            return nextId;
        });
        this.systemJobs.set(item.id, job);
        const clear = () => { if (this.systemJobs.get(item.id) === job) this.systemJobs.delete(item.id); };
        job.then(clear, clear);
    },
    stopClock() {
        this.clockCleanup?.();
        this.clockCleanup = null;
    },
    watchClock(onChange, cleanup = () => {}) {
        this.stopClock();
        let day = this.today();
        let minute = this.clockTime();
        let timer;
        const sync = () => {
            clearTimeout(timer);
            const now = new Date();
            const current = this.dateKey(now);
            const clock = this.clockTime(now);
            if (day !== current || minute !== clock) onChange({now, dayChanged: day !== current});
            day = current;
            minute = clock;
            timer = setTimeout(sync, 60_050 - (now.getSeconds() * 1000 + now.getMilliseconds()));
        };
        window.addEventListener('focus', sync);
        document.addEventListener('visibilitychange', sync);
        this.clockCleanup = () => {
            clearTimeout(timer);
            window.removeEventListener('focus', sync);
            document.removeEventListener('visibilitychange', sync);
            cleanup();
        };
        sync();
    },
    displayDate(key) {
        const [year, month, day] = key.split('-').map(Number);
        return new Intl.DateTimeFormat('zh-CN', {month: 'long', day: 'numeric', weekday: 'long'})
            .format(new Date(year, month - 1, day));
    },
    calendar(items, month = this.month || new Date(), selectedDate = this.selected || this.today(), namespace = 'todo') {
        const first = new Date(month.getFullYear(), month.getMonth(), 1);
        const offset = (first.getDay() + 6) % 7;
        const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
        const today = this.today();
        const counts = new Map();
        for (const item of items) {
            if (!item.dueDate) continue;
            const count = counts.get(item.dueDate) || {open: 0, done: 0};
            count[item.done ? 'done' : 'open']++;
            counts.set(item.dueDate, count);
        }
        const days = Array.from({length: Math.ceil((offset + length) / 7) * 7}, (_, index) => {
            const date = new Date(first.getFullYear(), first.getMonth(), index - offset + 1);
            const key = this.dateKey(date);
            const count = counts.get(key);
            const selected = Array.isArray(selectedDate) ? selectedDate.includes(key) : key === selectedDate;
            const status = count ? `，${count.open} 项未完成，${count.done} 项已完成` : '';
            const marker = count ? (count.open
                ? `<span class="todo-day-count" aria-hidden="true">${count.open}</span>`
                : '<span class="todo-day-done" aria-hidden="true">✓</span>') : '';
            return `<button type="button" class="todo-day${date.getMonth() !== first.getMonth() ? ' other-month' : ''}" data-${namespace}-day="${key}" aria-label="${key}${status}" aria-pressed="${selected}" ${key === today ? 'aria-current="date"' : ''}><span>${date.getDate()}</span>${marker}</button>`;
        }).join('');
        const weekdays = ['一', '二', '三', '四', '五', '六', '日'].map(day => `<span>周${day}</span>`).join('');
        return `<header class="todo-calendar-header"><h2>${first.getFullYear()}年${first.getMonth() + 1}月</h2><div class="todo-calendar-nav"><button type="button" data-${namespace}-month="-1" aria-label="上个月" title="上个月"><span class="material-symbols-outlined" aria-hidden="true">chevron_left</span></button><button type="button" data-${namespace}-month="1" aria-label="下个月" title="下个月"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button></div></header><div class="todo-weekdays" aria-hidden="true">${weekdays}</div><div class="todo-days">${days}</div>`;
    },
    schedulePicker(item = {}, mode = 'edit') {
        return `<details class="todo-schedule-picker" ${mode !== 'edit' ? 'data-schedule-auto' : ''}>
            <summary aria-label="选择日期和时间" title="选择日期和时间">
                <span class="material-symbols-outlined" aria-hidden="true">calendar_month</span>
                <span data-schedule-label></span>
                <span class="material-symbols-outlined" aria-hidden="true">expand_more</span>
            </summary>
            <div class="todo-schedule-panel">
                <div data-schedule-calendar class="todo-picker-calendar"></div>
                <div class="todo-picker-time">
                    <label for="todo-scheduled-time-${item.id ? 'edit' : 'quick'}">时间</label>
                    <div class="todo-time-field">
                        <input id="todo-scheduled-time-${item.id ? 'edit' : 'quick'}" data-schedule-time type="text" inputmode="numeric" maxlength="5" placeholder="HH:MM" autocomplete="off" aria-label="待办时间">
                        <details class="todo-time-menu">
                            <summary aria-label="快捷时间" title="快捷时间"><span class="material-symbols-outlined" aria-hidden="true">expand_more</span></summary>
                            <div class="todo-time-shortcuts">
                                ${['09:00', '12:00', '15:00', '18:00'].map(time => `<button type="button" data-picker-time="${time}">${time}</button>`).join('')}
                                <button type="button" data-picker-time="soon">一小时后</button>
                            </div>
                        </details>
                    </div>
                </div>
                ${mode !== 'edit' ? '' : `<div class="todo-picker-system">
                    <label><input name="notify" type="checkbox" ${item.notify ? 'checked' : ''}> 系统提醒</label>
                    <label><input name="calendar" type="checkbox" ${item.calendar ? 'checked' : ''}> 同步到日历</label>
                </div>`}
                <p data-schedule-error role="alert" hidden></p>
                <div class="todo-picker-actions">
                    <button type="button" data-picker-clear>清除日期和时间</button>
                    ${mode === 'edit' ? '<button type="button" data-picker-done>完成</button>' : ''}
                </div>
            </div>
        </details>`;
    },
    mountSchedulePicker(form, item = {}, onDate = () => {}, onDone = () => {}, trigger = null) {
        const picker = form.querySelector('.todo-schedule-picker');
        const automatic = picker.hasAttribute('data-schedule-auto');
        const time = picker.querySelector('[data-schedule-time]');
        const timeMenu = picker.querySelector('.todo-time-menu');
        const label = picker.querySelector('[data-schedule-label]');
        const calendar = picker.querySelector('[data-schedule-calendar]');
        const error = picker.querySelector('[data-schedule-error]');
        const summary = picker.querySelector('summary');
        let date = item.dueDate || '';
        let month;
        time.value = item.dueTime || '';
        const monthFor = key => {
            const [year, number] = (key || this.today()).split('-').map(Number);
            return new Date(year, number - 1, 1);
        };
        const formatTime = raw => {
            if (!raw.trim()) return '';
            const match = raw.trim().match(/^(\d{1,2}):?(\d{2})$/);
            if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null;
            return `${match[1].padStart(2, '0')}:${match[2]}`;
        };
        const refreshLabel = () => {
            label.textContent = date ? [date, formatTime(time.value)].filter(Boolean).join(' ') : '日期和时间';
        };
        const draw = () => {
            calendar.innerHTML = this.calendar([], month || monthFor(date), date, 'picker');
        };
        const select = key => {
            date = key;
            month = monthFor(key);
            refreshLabel();
            draw();
            onDate(key);
        };
        const value = () => {
            const dueTime = formatTime(time.value);
            if (dueTime === null) {
                error.textContent = '请输入 24 小时制时间，例如 09:30';
                error.hidden = false;
                picker.open = true;
                time.focus();
                return null;
            }
            error.hidden = true;
            time.value = dueTime;
            refreshLabel();
            return {dueDate: date, dueTime};
        };
        const commit = () => {
            const result = value();
            return !!result && onDone(result) !== false;
        };
        const finish = () => {
            if (!commit() || automatic) return;
            timeMenu.open = false;
            picker.open = false;
            (trigger || summary).focus({preventScroll: true});
        };
        picker.addEventListener('toggle', () => {
            if (picker.open) {
                month = monthFor(date);
                draw();
            }
        });
        time.addEventListener('input', () => {
            error.hidden = true;
            refreshLabel();
        });
        if (automatic) time.addEventListener('change', () => commit());
        time.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                finish();
            }
        });
        picker.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || !picker.open) return;
            event.stopPropagation();
            if (timeMenu.open) {
                timeMenu.open = false;
                timeMenu.querySelector('summary').focus({preventScroll: true});
                return;
            }
            picker.open = false;
            (trigger || summary).focus({preventScroll: true});
        });
        picker.addEventListener('click', event => {
            const day = event.target.closest('[data-picker-day]')?.dataset.pickerDay;
            const offset = event.target.closest('[data-picker-month]')?.dataset.pickerMonth;
            const shortcut = event.target.closest('[data-picker-time]')?.dataset.pickerTime;
            if (day) {
                select(day);
                if (automatic) commit();
                calendar.querySelector(`[data-picker-day="${day}"]`)?.focus({preventScroll: true});
            } else if (offset) {
                const current = month || monthFor(date);
                month = new Date(current.getFullYear(), current.getMonth() + Number(offset), 1);
                draw();
                calendar.querySelector(`[data-picker-month="${offset}"]`)?.focus({preventScroll: true});
            } else if (shortcut) {
                if (shortcut === 'soon') {
                    const future = new Date(Date.now() + 3600000);
                    time.value = this.clockTime(future);
                    select(this.dateKey(future));
                } else {
                    time.value = shortcut;
                    if (!date) select(this.today());
                }
                timeMenu.open = false;
                error.hidden = true;
                refreshLabel();
                if (automatic) commit();
            } else if (event.target.closest('[data-picker-clear]')) {
                time.value = '';
                error.hidden = true;
                select('');
                if (automatic) commit();
            } else if (event.target.closest('[data-picker-done]')) {
                finish();
            }
        });
        const outside = event => {
            if (timeMenu.open && !timeMenu.contains(event.target)) timeMenu.open = false;
            if (picker.open && !picker.contains(event.target) && !trigger?.contains(event.target)) picker.open = false;
        };
        document.addEventListener('pointerdown', outside, true);
        refreshLabel();
        return {
            value,
            read: () => ({dueDate: date, dueTime: formatTime(time.value) || ''}),
            open() {
                picker.open = true;
                month = monthFor(date);
                draw();
                (trigger ? time : summary).focus({preventScroll: true});
            },
            dispose() { document.removeEventListener('pointerdown', outside, true); },
            setDate(key) {
                if (key === date) return;
                date = key;
                month = monthFor(key);
                refreshLabel();
                if (picker.open) draw();
            },
            resetTime() {
                time.value = '';
                error.hidden = true;
                picker.open = false;
                refreshLabel();
            },
        };
    },
    list(items, status = 'all', query = '', selection = this.selected || this.today()) {
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const today = this.today();
        const projects = new Map(BusinessProjects.projects().map(project => [project.id, BusinessProjects.projectName(project)]));
        const groups = [
            {key: 'pending', label: '未完成'},
            {key: 'overdue', label: '已过期'},
            {key: 'done', label: '已完成'},
        ];
        const visible = items.filter(item =>
            (selection === 'all' || (Array.isArray(selection) ? selection.includes(item.dueDate) : (item.dueDate || 'undated') === selection)) &&
            `${item.title} ${item.note || ''}`.toLowerCase().includes(query)
        ).sort((a, b) => (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31') ||
            (a.dueTime || '23:59').localeCompare(b.dueTime || '23:59') ||
            (b.createdAt || '').localeCompare(a.createdAt || ''));

        const sections = groups.filter(group => status === 'all' || status === group.key).map(({key, label}) => {
            const rows = visible.filter(item => this.statusOf(item, today) === key);
            if (!rows.length) return '';
            const cards = rows.map(item => {
                const date = [item.dueDate, item.dueTime].filter(Boolean).join(' ');
                return `<article data-todo-id="${escape(item.id)}" class="todo-row${item.done ? ' is-done' : ''}">
                    <input type="checkbox" data-todo-toggle aria-label="完成${escape(item.title)}" ${item.done ? 'checked' : ''}>
                    <div class="todo-row-content">
                        <div class="todo-row-body" tabindex="0" role="button" aria-label="编辑${escape(item.title)}" title="双击编辑">
                            <h4>${escape(item.title)}</h4>${item.note ? `<p>${escape(item.note)}</p>` : ''}
                        </div>
                        <div class="todo-row-details">
                            <button type="button" data-todo-schedule aria-expanded="false" class="todo-row-date${key === 'overdue' ? ' todo-overdue' : ''}" aria-label="修改${escape(item.title)}的日期和时间">${escape(date || '设置时间')}</button>
                            <button type="button" class="todo-row-icon" data-todo-sync="notify" aria-label="系统提醒" title="系统提醒" aria-pressed="${!!item.notify}"><span class="material-symbols-outlined" aria-hidden="true">notifications</span></button>
                            <button type="button" class="todo-row-icon" data-todo-sync="calendar" aria-label="同步日历" title="同步日历" aria-pressed="${!!item.calendar}"><span class="material-symbols-outlined" aria-hidden="true">event</span></button>
                            ${projects.has(item.projectId) ? `<span>${escape(projects.get(item.projectId))}</span>` : ''}
                            ${item.priority === 'high' ? '<span class="todo-overdue">高优先级</span>' : ''}
                            ${item.tags?.length ? `<span>${escape(item.tags.join(' · '))}</span>` : ''}
                        </div>
                        ${item.systemError ? `<p class="todo-overdue">${escape(item.systemError)}</p>` : ''}
                    </div>
                    <button type="button" class="todo-delete-button" data-todo-delete aria-label="删除${escape(item.title)}" title="删除"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>
                </article>`;
            }).join('');
            return `<section class="todo-status-group" data-todo-status-group="${key}" aria-labelledby="todo-group-${key}"><h3 id="todo-group-${key}">${label}<span>${rows.length}</span></h3>${cards}</section>`;
        }).join('');
        return sections || '<p class="todo-empty">没有符合条件的待办。</p>';
    },
    view() {
        const items = this.read();
        return `<div id="business-root" class="todo-page">
            <header class="todo-page-header"><h1>待办</h1></header>
            <div class="todo-workbench">
                <div class="todo-calendar-column">
                    <section id="todo-calendar" class="todo-surface" aria-label="待办日历">${this.calendar(items)}</section>
                    <div class="todo-date-shortcuts" role="group" aria-label="快捷日期">${this.shortcuts.map(([key, label]) =>
                        `<button type="button" data-todo-shortcut="${key}">${label}</button>`).join('')}
                        <button type="button" data-todo-scope="undated">无日期</button>
                    </div>
                </div>
                <section class="todo-surface todo-agenda">
                    <div class="todo-toolbar"><details class="todo-date-filter">
                        <summary><h2 id="todo-agenda-title"></h2><span class="material-symbols-outlined" aria-hidden="true">expand_more</span></summary>
                        <div class="todo-date-filter-menu">
                            <button type="button" data-todo-shortcut="today">今日</button>
                            <button type="button" data-todo-scope="all">全部</button>
                        </div>
                    </details><div class="todo-filters">
                        <input id="todo-search" type="search" aria-label="搜索待办" placeholder="搜索">
                        <select id="todo-status" aria-label="筛选待办状态"><option value="all">全部状态</option><option value="pending">未完成</option><option value="overdue">已过期</option><option value="done">已完成</option></select>
                    </div></div>
                    <div id="todo-list">${this.list(items)}</div>
                </section>
            </div>
            <footer class="todo-entry">
                <form id="todo-quick-form" class="todo-quick-form">
                    <textarea id="todo-quick-title" name="title" rows="1" maxlength="4000" required aria-label="待办事项" placeholder="首行写事项，回车换行写备注"></textarea>
                    <div class="todo-quick-controls">
                        ${this.schedulePicker({}, 'quick')}
                        <button type="button" class="todo-row-icon" data-todo-quick-sync="notify" aria-label="系统提醒" aria-pressed="false" title="系统提醒"><span class="material-symbols-outlined" aria-hidden="true">notifications</span></button>
                        <button type="button" class="todo-row-icon" data-todo-quick-sync="calendar" aria-label="同步日历" aria-pressed="false" title="同步日历"><span class="material-symbols-outlined" aria-hidden="true">event</span></button>
                    </div>
                    <button type="submit" title="⌘ / Ctrl + 回车">添加</button>
                </form>
            </footer>
        </div>`;
    },
    addQuick({ title, note = '', dueDate = '', dueTime = '', notify = false, calendar = false, projectId = '' }, report) {
        const value = String(title || '').trim();
        if (!value) return false;
        const now = new Date().toISOString();
        const items = this.read();
        const item = {id: `todo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, title: value, note,
            dueDate, dueTime, notify, calendar, projectId, done: false, createdAt: now, updatedAt: now};
        items.push(item);
        if (!this.save(items)) return false;
        this.syncSystem(item, null, report);
        return true;
    },
    update(id, changes, report) {
        const items = this.read();
        const item = items.find(value => value.id === id);
        if (!item) return false;
        const previous = {...item};
        Object.assign(item, changes, { updatedAt: new Date().toISOString() });
        if (changes.done === true) item.completedAt = item.updatedAt;
        if (changes.done === false) item.completedAt = null;
        if (!this.save(items)) return false;
        this.syncSystem(item, previous, report);
        return true;
    },
    bind(app) {
        this.stopClock();
        const root = document.getElementById('business-root');
        if (!root) return;
        const calendar = root.querySelector('#todo-calendar');
        const list = root.querySelector('#todo-list');
        const input = root.querySelector('#todo-quick-title');
        const quickForm = root.querySelector('#todo-quick-form');
        const search = root.querySelector('#todo-search');
        const status = root.querySelector('#todo-status');
        WorkspaceForm.enhance(root, '#todo-status');
        const monthFor = date => {
            const [year, month] = date.split('-').map(Number);
            this.month = new Date(year, month - 1, 1);
        };
        const selected = () => this.selected || this.today();
        const dates = () => Array.isArray(selected()) ? selected() :
            (selected() === 'all' || selected() === 'undated') ? [] : [selected()];
        const setDates = (keys, anchor = keys[0]) => {
            this.selected = keys.length > 1 ? keys : keys[0] || 'all';
            this.captureDate = anchor;
            if (anchor) monthFor(anchor);
        };
        const entryDate = () => selected() === 'all' ? this.today() :
            selected() === 'undated' ? '' : this.captureDate || dates()[0];
        const quickIcon = flag => quickForm.querySelector(`[data-todo-quick-sync="${flag}"]`);
        const quickFlagOn = flag => quickIcon(flag).getAttribute('aria-pressed') === 'true';
        const setQuickFlag = (flag, enabled) => quickIcon(flag).setAttribute('aria-pressed', enabled);
        const picker = this.mountSchedulePicker(quickForm, {dueDate: entryDate()}, date => {
            this.shortcut = '';
            if (date) setDates([date]);
            else this.selected = 'undated';
            render();
        }, ({dueDate, dueTime}) => {
            if (!dueTime) setQuickFlag('notify', false);
            if (!dueDate) setQuickFlag('calendar', false);
        });
        let activeInline = null;
        const closeInline = () => {
            activeInline?.dispose();
            activeInline?.container.remove();
            activeInline = null;
        };
        const renderList = () => {
            if (activeInline) return;
            list.innerHTML = this.list(this.read(), status.value, search.value.trim().toLowerCase());
        };
        const render = () => {
            calendar.innerHTML = this.calendar(this.read());
            const date = selected();
            root.querySelector('#todo-agenda-title').textContent =
                date === 'all' ? '全部待办' : date === 'undated' ? '无日期的待办' :
                    date === this.today() ? '今日待办' :
                    Array.isArray(date) ? `已选 ${date.length} 天` : this.displayDate(date);
            picker.setDate(entryDate());
            root.querySelectorAll('[data-todo-shortcut]').forEach(button => {
                const targets = this.shortcutDates(button.dataset.todoShortcut);
                button.setAttribute('aria-pressed', button.dataset.todoShortcut === this.shortcut);
                button.title = targets.length === 1 ? this.displayDate(targets[0]) :
                    `${this.displayDate(targets[0])}至${this.displayDate(targets.at(-1))}`;
            });
            root.querySelectorAll('[data-todo-scope]').forEach(button =>
                button.setAttribute('aria-pressed', button.dataset.todoScope === date));
            renderList();
        };
        if (this.shortcut) setDates(this.shortcutDates(this.shortcut));
        const onRecordsChanged = event => {
            if (event.key !== this.storageKey) return;
            calendar.innerHTML = this.calendar(this.read());
            renderList();
        };
        window.addEventListener('storage', onRecordsChanged);
        this.watchClock(({now, dayChanged}) => {
            if (!dayChanged) return renderList();
            if (this.shortcut) setDates(this.shortcutDates(this.shortcut, now));
            render();
        }, () => {
            window.removeEventListener('storage', onRecordsChanged);
            picker.dispose();
            closeInline();
        });
        const resizeInput = () => {
            input.style.height = 'auto';
            input.style.height = `${Math.min(112, input.scrollHeight)}px`;
        };
        input.addEventListener('input', resizeInput);
        input.addEventListener('keydown', event => {
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) ||
                event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            quickForm.requestSubmit();
        });
        const report = error => {
            if (!root.isConnected) return;
            if (error) this.showError(root, error);
            renderList();
        };
        quickForm.addEventListener('submit', event => {
            event.preventDefault();
            const [first, ...lines] = input.value.split(/\r?\n/);
            const title = first.trim();
            if (!title) {
                if (input.value.trim()) this.showError(root, '请在首行填写待办事项');
                return;
            }
            if (title.length > 200) return this.showError(root, '待办事项最多 200 字');
            const note = lines.join('\n').trim();
            const schedule = picker.value();
            if (!schedule) return;
            const {dueDate, dueTime} = schedule;
            const notify = quickFlagOn('notify');
            const calendar = quickFlagOn('calendar');
            if ((dueTime || calendar || notify) && !dueDate) return this.showError(root, '请选择待办日期');
            if (notify && !dueTime) return this.showError(root, '请选择提醒时间');
            if (!this.addQuick({title, note, dueDate, dueTime, notify, calendar}, report)) {
                return this.showError(root, '保存失败，请检查存储空间');
            }
            if (status.value !== 'all' && status.value !== this.statusOf({dueDate, dueTime})) status.value = 'all';
            search.value = '';
            input.value = '';
            resizeInput();
            picker.resetTime();
            setQuickFlag('notify', false);
            setQuickFlag('calendar', false);
            root.querySelector('#todo-error')?.remove();
            render();
            input.focus({preventScroll: true});
        });
        search.addEventListener('input', renderList);
        status.addEventListener('change', renderList);
        const changeInline = (card, item) => {
            const trigger = card.querySelector('[data-todo-schedule]');
            if (activeInline?.card === card) {
                closeInline();
                renderList();
                const row = [...list.querySelectorAll('[data-todo-id]')].find(node => node.dataset.todoId === item.id);
                (row?.querySelector('[data-todo-schedule]') || dateFilter.querySelector('summary'))
                    .focus({preventScroll: true});
                return;
            }
            closeInline();
            const container = document.createElement('div');
            container.className = 'todo-inline-schedule';
            container.innerHTML = this.schedulePicker(item, 'inline');
            document.body.append(container);
            trigger.setAttribute('aria-expanded', 'true');
            let saved = item;
            let dirty = false;
            const saveSchedule = schedule => {
                const data = {...schedule};
                if (!data.dueDate) Object.assign(data, {dueTime: '', notify: false, calendar: false});
                if (!data.dueTime) data.notify = false;
                if (Object.entries(data).every(([key, value]) => (saved[key] ?? (typeof value === 'boolean' ? false : '')) === value)) return true;
                if (!this.update(item.id, data, report)) {
                    this.showError(root, '保存失败，请检查存储空间');
                    return false;
                }
                saved = {...saved, ...data};
                dirty = true;
                trigger.textContent = [saved.dueDate, saved.dueTime].filter(Boolean).join(' ') || '设置时间';
                for (const flag of ['notify', 'calendar']) {
                    card.querySelector(`[data-todo-sync="${flag}"]`).setAttribute('aria-pressed', !!saved[flag]);
                }
                root.querySelector('#todo-error')?.remove();
                return true;
            };
            const controller = this.mountSchedulePicker(container, item, undefined, saveSchedule, trigger);
            const position = () => {
                if (activeInline?.container !== container) return;
                const anchor = trigger.getBoundingClientRect();
                const bounds = list.getBoundingClientRect();
                if (anchor.bottom <= Math.max(0, bounds.top) ||
                    anchor.top >= Math.min(window.innerHeight, bounds.bottom)) {
                    closeInline();
                    return;
                }
                const margin = 10;
                const width = container.offsetWidth;
                const below = window.innerHeight - anchor.bottom - 2 * margin;
                const above = anchor.top - 2 * margin;
                const preferredHeight = container.scrollHeight;
                const onTop = below < preferredHeight && above > below;
                const height = Math.min(preferredHeight, Math.max(0, onTop ? above : below));
                const left = Math.max(margin, Math.min(anchor.left, window.innerWidth - width - margin));
                const top = onTop ? anchor.top - margin - height : anchor.bottom + margin;
                Object.assign(container.style, {left: `${left}px`, top: `${top}px`, maxHeight: `${height}px`});
            };
            const observePanel = new ResizeObserver(position);
            activeInline = {container, card, dispose() {
                controller.dispose();
                observePanel.disconnect();
                window.removeEventListener('resize', position);
                window.removeEventListener('scroll', position, true);
                trigger.setAttribute('aria-expanded', 'false');
            }};
            container.querySelector('details').addEventListener('toggle', event => {
                if (event.target.open || activeInline?.container !== container) return;
                closeInline();
                if (dirty) requestAnimationFrame(() => { if (root.isConnected) render(); });
            });
            controller.open();
            position();
            if (activeInline?.container !== container) return;
            observePanel.observe(container.querySelector('.todo-schedule-panel'));
            window.addEventListener('resize', position);
            window.addEventListener('scroll', position, true);
        };
        const dateFilter = root.querySelector('.todo-date-filter');
        root.addEventListener('click', event => {
            const quickFlag = event.target.closest('[data-todo-quick-sync]')?.dataset.todoQuickSync;
            if (quickFlag) {
                const enabled = !quickFlagOn(quickFlag);
                const schedule = picker.read();
                if (enabled && quickFlag === 'notify' && (!schedule.dueDate || !schedule.dueTime)) {
                    return this.showReminderHint();
                }
                if (enabled && quickFlag === 'calendar' && !schedule.dueDate) {
                    return this.showError(root, '请先设置待办日期');
                }
                setQuickFlag(quickFlag, enabled);
                root.querySelector('#todo-error')?.remove();
                return;
            }
            if (dateFilter.open && !dateFilter.contains(event.target)) dateFilter.open = false;
            const date = event.target.closest('[data-todo-day]')?.dataset.todoDay;
            const move = event.target.closest('[data-todo-month]')?.dataset.todoMonth;
            const scope = event.target.closest('[data-todo-scope]')?.dataset.todoScope;
            const shortcut = event.target.closest('[data-todo-shortcut]')?.dataset.todoShortcut;
            if (date || shortcut) {
                this.shortcut = shortcut || '';
                if (shortcut) {
                    setDates(this.shortcutDates(shortcut));
                } else {
                    const previous = dates();
                    if (event.shiftKey) {
                        const removing = previous.includes(date);
                        const next = removing ? previous.filter(key => key !== date) : [...previous, date].sort();
                        setDates(next, removing ? next.at(-1) : date);
                    } else {
                        setDates([date]);
                    }
                }
                render();
                if (date) calendar.querySelector(`[data-todo-day="${date}"]`)?.focus({preventScroll: true});
                const filter = event.target.closest('.todo-date-filter');
                if (filter) filter.open = false;
                return;
            }
            if (move) {
                const month = this.month || new Date();
                this.month = new Date(month.getFullYear(), month.getMonth() + Number(move), 1);
                render();
                calendar.querySelector(`[data-todo-month="${move}"]`)?.focus({preventScroll: true});
                return;
            }
            if (scope) {
                this.shortcut = '';
                this.selected = scope;
                const filter = event.target.closest('.todo-date-filter');
                if (filter) filter.open = false;
                render();
                return;
            }
            const card = event.target.closest('[data-todo-id]');
            if (!card) return;
            const item = this.read().find(value => value.id === card.dataset.todoId);
            if (!item) return;
            if (event.target.closest('[data-todo-schedule]')) return changeInline(card, item);
            const sync = event.target.closest('[data-todo-sync]')?.dataset.todoSync;
            if (sync) {
                const enabled = !item[sync];
                if (enabled && sync === 'notify' && (!item.dueDate || !item.dueTime)) {
                    return this.showReminderHint();
                }
                if (enabled && sync === 'calendar' && !item.dueDate) {
                    return this.showError(root, '请先设置待办日期');
                }
                closeInline();
                if (!this.update(item.id, {[sync]: enabled}, report)) {
                    return this.showError(root, '保存失败，请检查存储空间');
                }
                return render();
            }
            if (event.target.closest('[data-todo-delete]')) {
                closeInline();
                if (!this.save(this.read().filter(value => value.id !== item.id))) return this.showError(root, '删除失败，请检查浏览器存储空间');
                this.syncSystem({...item, notify: false, calendar: false, done: true}, item, report);
                render();
            }
        });
        const editRow = event => {
            const card = event.target.closest('[data-todo-id]');
            if (!card || event.target.closest('button, input, summary, .todo-inline-schedule')) return;
            const item = this.read().find(value => value.id === card.dataset.todoId);
            if (item) {
                closeInline();
                this.showForm(app, item);
            }
        };
        list.addEventListener('dblclick', editRow);
        list.addEventListener('keydown', event => {
            if (!event.target.matches('.todo-row-body') || !['Enter', ' '].includes(event.key)) return;
            event.preventDefault();
            editRow(event);
        });
        root.addEventListener('change', event => {
            if (!event.target.matches('[data-todo-toggle]')) return;
            const card = event.target.closest('[data-todo-id]');
            const done = event.target.checked;
            if (!this.update(card.dataset.todoId, {done}, report)) {
                event.target.checked = !done;
                return this.showError(root, '保存失败，请检查浏览器存储空间');
            }
            render();
        });
        render();
    },
    showReminderHint() {
        document.querySelector('.todo-reminder-hint')?.remove();
        const hint = document.createElement('div');
        hint.className = 'todo-reminder-hint';
        hint.setAttribute('role', 'status');
        hint.textContent = '请先设置日期和具体时间，再开启提醒';
        document.body.append(hint);
        setTimeout(() => hint.remove(), 2400);
    },
    showError(root, message) {
        let error = root.querySelector('#todo-error');
        if (!error) {
            error = document.createElement('p');
            error.id = 'todo-error';
            error.setAttribute('role', 'alert');
            error.className = 'text-sm text-red-500';
            root.querySelector('#todo-quick-form')?.after(error);
        }
        error.textContent = message;
    },
    showForm(app, existing = null) {
        const escape = BusinessProjects.escape.bind(BusinessProjects);
        const projects = BusinessProjects.projects();
        const overlay = document.createElement('div');
        overlay.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
        overlay.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="todo-form-title" class="todo-edit-dialog">
            <header class="todo-edit-header">
                <h2 id="todo-form-title">${existing ? '编辑待办' : '新建待办'}</h2>
                <button type="button" data-close aria-label="关闭" title="关闭"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
            </header>
            <form>
                <div class="todo-edit-fields">
                    <label class="todo-edit-field">事项<input name="title" required maxlength="200" value="${escape(existing?.title)}"></label>
                    <label class="todo-edit-field">备注<textarea name="note" rows="4" maxlength="4000" placeholder="补充细节">${escape(existing?.note)}</textarea></label>
                    <div class="todo-edit-grid">
                        <div class="todo-edit-field"><span>日期和时间</span>${this.schedulePicker(existing || {})}</div>
                        <label class="todo-edit-field">状态<select name="status"><option value="pending">未完成</option><option value="done" ${existing?.done ? 'selected' : ''}>已完成</option></select></label>
                        <label class="todo-edit-field">优先级<select name="priority">
                            ${[['normal', '普通'], ['high', '高'], ['low', '低']].map(([key, text]) => `<option value="${key}" ${existing?.priority === key ? 'selected' : ''}>${text}</option>`).join('')}
                        </select></label>
                        <label class="todo-edit-field">关联项目<select name="projectId">
                            <option value="">不关联项目</option>
                            ${projects.map(project => `<option value="${escape(project.id)}" ${existing?.projectId === project.id ? 'selected' : ''}>${escape(BusinessProjects.projectName(project))}</option>`).join('')}
                        </select></label>
                    </div>
                    <label class="todo-edit-field">标签<input name="tags" maxlength="200" placeholder="多个标签用逗号分隔" value="${escape((existing?.tags || []).join('，'))}"></label>
                    <p id="todo-form-error" role="alert" class="hidden todo-overdue"></p>
                </div>
                <footer class="todo-edit-footer">
                    <button type="button" data-close>取消</button>
                    <button type="submit">保存</button>
                </footer>
            </form>
        </div>`;
        const close = () => { picker.dispose(); overlay.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = event => { if (event.key === 'Escape') close(); };
        overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-close]')) close(); });
        const form = overlay.querySelector('form');
        const picker = this.mountSchedulePicker(form, existing || {});
        form.addEventListener('submit', event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const title = String(data.get('title') || '').trim();
            if (!title) return;
            const schedule = picker.value();
            if (!schedule) return;
            const {dueDate, dueTime} = schedule;
            const notify = data.has('notify');
            const calendar = data.has('calendar');
            const error = overlay.querySelector('#todo-form-error');
            if (((dueTime || calendar || notify) && !dueDate) || (notify && !dueTime)) {
                error.textContent = !dueDate ? '请选择待办日期' : '请选择提醒时间';
                error.classList.remove('hidden');
                return;
            }
            const now = new Date().toISOString();
            const item = {
                ...existing,
                id: existing?.id || `todo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                title, note: String(data.get('note') || '').trim(),
                dueDate, dueTime, notify, calendar, projectId: String(data.get('projectId') || ''),
                done: data.get('status') === 'done',
                completedAt: data.get('status') === 'done' ? existing?.completedAt || now : null,
                priority: String(data.get('priority') || 'normal'),
                tags: [...new Set(String(data.get('tags') || '').split(/[,，]/).map(tag => tag.trim()).filter(Boolean))],
                createdAt: existing?.createdAt || now, updatedAt: now
            };
            const items = this.read();
            const index = items.findIndex(value => value.id === item.id);
            if (index >= 0) items[index] = item; else items.push(item);
            if (!this.save(items)) {
                const error = overlay.querySelector('#todo-form-error');
                error.textContent = '保存失败，请检查浏览器存储空间';
                error.classList.remove('hidden');
                return;
            }
            close();
            app.router.reload();
            this.syncSystem(item, existing, message => {
                if (app.router.getCurrentPage() !== 'todos') return;
                app.router.reload();
                const root = document.getElementById('business-root');
                if (message && root) this.showError(root, message);
            });
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        overlay.querySelector('[name="title"]')?.focus();
    }
};
