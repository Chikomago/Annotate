/* Business projects contain one or more existing PIM/deep drawing tasks. */
const BusinessProjects = {
    storageKey: 'businessProjectsV1',
    labelKey: 'businessProjectLabelsV1',
    defaultProgress: ['待启动', '蓝图', '上线', '已结项'],
    taskOnlyProgress: new Set(['制版中', '待验收']),
    escape(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    },
    read(key, fallback) {
        try {
            const value = JSON.parse((globalThis.AnnoRecords || localStorage).getItem(key));
            return value && typeof value === 'object' ? value : fallback;
        } catch (_) { return fallback; }
    },
    projects() {
        const records = this.read(this.storageKey, []);
        return Array.isArray(records) ? records.map(project =>
            project?.progress && !this.defaultProgress.includes(project.progress)
                ? {...project, progress: this.taskOnlyProgress.has(project.progress) ? '蓝图' : this.defaultProgress[0]}
                : project
        ) : [];
    },
    labels() {
        const stored = this.read(this.labelKey, { nature: [], progress: [] });
        return {
            nature: Array.isArray(stored.nature) ? stored.nature : [],
            progress: [...this.defaultProgress]
        };
    },
    save(projects) {
        try { (globalThis.AnnoRecords || localStorage).setItem(this.storageKey, JSON.stringify(projects)); return true; }
        catch (_) { return false; }
    },
    saveLabels(labels) {
        try { (globalThis.AnnoRecords || localStorage).setItem(this.labelKey, JSON.stringify(labels)); return true; }
        catch (_) { return false; }
    },
    find(id) { return this.projects().find(project => project.id === id); },
    brands(project) { return Array.isArray(project.brands) ? project.brands.filter(Boolean) : project.brand ? [project.brand] : []; },
    accounts(project) { return Array.isArray(project.accounts) ? project.accounts.filter(Boolean) : project.account ? [project.account] : []; },
    brandCount(project) {
        return project.brandCountOverride ?? (Array.isArray(project.brands) ? this.brands(project).length : (project.brandCount ?? this.brands(project).length));
    },
    projectName(project) { return `${project.company || ''} · ${this.brands(project).join('、') || '未填写品牌'}`; },
    setCollections(project, brands, accounts) {
        project.brands = [...new Set(brands.map(value => String(value).trim()).filter(Boolean))];
        project.accounts = [...new Set(accounts.map(value => String(value).trim()).filter(Boolean))];
        project.brand = project.brands[0] || '';
        project.account = project.accounts[0] || '';
        project.brandCount = project.brandCountOverride ?? project.brands.length;
    },
    tasks(app, id) { return id ? (app?.projectManager?.listProjects().filter(task => task.businessProjectId === id) || []) : []; },
    date(value) { return value ? this.escape(value.slice(0, 10)) : '未设置'; },
    panel(content, extra = '') {
        return `<div class="workspace-surface ${extra}">${content}</div>`;
    },
    button(label, action, extra = '') {
        return `<button type="button" data-business-action="${action}" class="workspace-primary-button rounded-lg bg-primary px-4 py-2 text-sm font-semibold hover:opacity-90 ${extra}">${label}</button>`;
    },
    shell(title, action, content) {
        return `<div id="business-root" class="workspace-page h-full overflow-y-auto bg-slate-50 dark:bg-background-dark text-slate-900 dark:text-white p-6 md:p-8"><div class="workspace-page-inner mx-auto max-w-7xl space-y-6 pb-10"><header class="workspace-page-header"><h1>${title}</h1>${action || ''}</header>${content}</div></div>`;
    },
    view(page, app, params = {}) {
        if (page === 'home') return this.homeView(app);
        if (page === 'list') return this.listView(app);
        if (page === 'board') return this.boardView(app, params.project, params.tab);
        return this.detailView(app, params.id);
    },
    periodBounds(kind, value) {
        const now = new Date();
        const year = Number(sessionStorage.getItem('businessPeriodYear')) || now.getFullYear();
        if (kind === 'month') {
            const month = Number(value || now.getMonth() + 1);
            return [`${year}-${String(month).padStart(2, '0')}-01`, `${year}-${String(month).padStart(2, '0')}-31`];
        }
        if (kind === 'quarter') {
            const quarter = Number(value || Math.floor(now.getMonth() / 3) + 1);
            return [`${year}-${String((quarter - 1) * 3 + 1).padStart(2, '0')}-01`, `${year}-${String(quarter * 3).padStart(2, '0')}-31`];
        }
        return [`${year}-01-01`, `${year}-12-31`];
    },
    trendMonths(year, projects, tasks, showTasks) {
        const months = Array.from({length: 12}, (_, index) => ({month: index + 1, starts: 0, ends: 0}));
        const add = (date, metric) => {
            const match = /^(\d{4})-(0[1-9]|1[0-2])/.exec(date || '');
            if (match && Number(match[1]) === year) months[Number(match[2]) - 1][metric]++;
        };
        for (const item of showTasks ? tasks : projects) {
            add((showTasks ? item.createdAt : item.startDate || item.createdAt), 'starts');
            const complete = showTasks ? this.taskStage(item) === 'completed' : item.progress === '已结项';
            if (complete) add(item.completedAt, 'ends');
        }
        return months;
    },
    homeView(app) {
        const kind = sessionStorage.getItem('businessPeriodKind') || 'year';
        const value = sessionStorage.getItem('businessPeriodValue') || '';
        const selectedYear = Number(sessionStorage.getItem('businessPeriodYear')) || new Date().getFullYear();
        const [from, to] = this.periodBounds(kind, value);
        const all = this.projects();
        const tasks = app?.projectManager?.listProjects() || [];
        const showTasks = sessionStorage.getItem('businessTrendSource') === 'tasks';
        const visible = all.filter(p => (p.startDate || p.createdAt?.slice(0, 10) || from) <= to && (!p.endDate || p.endDate >= from));
        const started = all.filter(p => (p.startDate || p.createdAt?.slice(0, 10) || '') >= from && (p.startDate || p.createdAt?.slice(0, 10) || '') <= to);
        const completed = all.filter(p => p.progress === '已结项' && p.completedAt?.slice(0, 10) >= from && p.completedAt?.slice(0, 10) <= to);
        const kindOptions = [['year', '全年'], ['quarter', '季度'], ['month', '月份']].map(([id, label]) => `<option value="${id}" ${kind === id ? 'selected' : ''}>${label}</option>`).join('');
        const years = new Set([new Date().getFullYear(), selectedYear, ...all.map(p => Number((p.startDate || p.createdAt || '').slice(0, 4))), ...all.map(p => Number((p.completedAt || '').slice(0, 4)))]);
        for (const task of tasks) {
            years.add(Number(task.createdAt?.slice(0, 4)));
            years.add(Number(task.completedAt?.slice(0, 4)));
        }
        const yearOptions = [...years].filter(year => year > 1900).sort((a, b) => b - a).map(year => `<option value="${year}" ${year === selectedYear ? 'selected' : ''}>${year}年</option>`).join('');
        const choiceOptions = kind === 'year' ? '' : Array.from({ length: kind === 'quarter' ? 4 : 12 }, (_, i) => `<option value="${i + 1}" ${Number(value) === i + 1 ? 'selected' : ''}>${kind === 'quarter' ? `第${i + 1}季度` : `${i + 1}月`}</option>`).join('');
        const cards = [
            ['项目总数', visible.length, 'all', 'folder_open'],
            ['本期启动', started.length, 'started', 'event'],
            ['本期结项', completed.length, 'completed', 'task_alt'],
            ['制版任务', tasks.length, '', 'description'],
        ].map(([label, count, filter, icon]) => {
            const content = `<div class="workspace-stat-label"><span class="material-symbols-outlined" aria-hidden="true">${icon}</span>${label}</div><div class="mt-2 text-3xl font-bold">${count}</div>`;
            return this.panel(filter
                ? `<button type="button" data-business-action="filter" data-filter="${filter}" class="block w-full p-5 text-left">${content}</button>`
                : `<a href="#business-board?tab=tasks" class="block p-5">${content}</a>`);
        }).join('');
        const months = this.trendMonths(selectedYear, all, tasks, showTasks);
        const startLabel = showTasks ? '创建' : '启动';
        const endLabel = showTasks ? '完成' : '结项';
        const trendSwitch = `<div class="workspace-tabs" role="group" aria-label="趋势统计对象">
            <button type="button" data-trend-source="projects" aria-pressed="${!showTasks}">项目</button>
            <button type="button" data-trend-source="tasks" aria-pressed="${showTasks}">制版任务</button>
        </div>`;
        const max = Math.max(1, ...months.map(m => Math.max(m.starts, m.ends)));
        const bar = (label, count, color) => {
            const height = Math.max(count ? 4 : 0, count / max * 100);
            return `<div class="workspace-trend-bar ${color}" aria-label="${label} ${count}" title="${label} ${count}" style="height:${height}%"><span>${count}</span></div>`;
        };
        const chart = months.map(m => `<div class="workspace-trend-month">
            <div class="workspace-trend-bars">${bar(startLabel, m.starts, 'bg-primary')}${bar(endLabel, m.ends, 'bg-emerald-500')}</div>
            <span class="text-xs text-slate-500">${m.month}月</span>
        </div>`).join('');
        const currentProjects = [...visible].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        const currentProjectsHtml = currentProjects.length ? currentProjects.map(p => `<div class="workspace-home-project"><a href="#business-detail?id=${encodeURIComponent(p.id)}">${this.escape(this.projectName(p))}</a><span>${this.escape(p.progress)}</span><button type="button" class="workspace-text-link" data-business-action="edit" data-business-id="${this.escape(p.id)}">编辑</button></div>`).join('') : '<p class="p-5 text-sm text-slate-500">本期没有项目，点击“新建”开始。</p>';
        return this.shell('总览', `<div class="workspace-period"><select id="business-period-year" aria-label="选择统计年份" class="rounded-lg border border-slate-200 dark:border-border-dark bg-white dark:bg-surface-dark px-3 py-2 text-sm">${yearOptions}</select><select id="business-period-kind" aria-label="选择统计周期" class="rounded-lg border border-slate-200 dark:border-border-dark bg-white dark:bg-surface-dark px-3 py-2 text-sm">${kindOptions}</select>${choiceOptions ? `<select id="business-period-value" aria-label="选择月份或季度" class="rounded-lg border border-slate-200 dark:border-border-dark bg-white dark:bg-surface-dark px-3 py-2 text-sm">${choiceOptions}</select>` : ''}</div>`, `<div class="grid grid-cols-2 gap-4 lg:grid-cols-4">${cards}</div><div class="grid gap-4 lg:grid-cols-3">${this.panel(`<div class="p-5"><div class="workspace-trend-header"><h2 class="font-semibold">${showTasks ? '制版任务创建与完成趋势' : '启动与结项趋势'}</h2>${trendSwitch}</div><p class="mt-1 text-xs text-slate-500">${selectedYear}年 · <span class="text-primary">■</span> ${startLabel} <span class="text-emerald-500">■</span> ${endLabel}</p><div class="workspace-trend-chart">${chart}</div></div>`, 'lg:col-span-2')}${this.panel(`<h2 class="p-5 font-semibold">项目管理</h2><div class="workspace-home-project-list">${currentProjectsHtml}</div>`)}</div>${TodoManager.summaryPanel()}`);
    },
    inlineField(project, key, label, type = 'text') {
        const value = this.inlineValue(project, key);
        const attrs = `data-project-field="${key}" aria-label="${label}"`;
        if (key === 'brands' || key === 'accounts') return key === 'accounts' ? `<div class="workspace-task-vault-input"><textarea ${attrs} rows="${Math.min(2, value.split('\n').length)}">${this.escape(value)}</textarea><button type="button" data-project-vault-account aria-label="从密码本选择账号" title="从密码本选择账号"><span class="material-symbols-outlined">menu_book</span></button></div>` : `<textarea ${attrs} rows="${Math.min(2, value.split('\n').length)}">${this.escape(value)}</textarea>`;
        if (key === 'progress') {
            const options = this.defaultProgress.map(choice => `<option value="${choice}" ${choice === value ? 'selected' : ''}>${choice}</option>`).join('');
            return `<select ${attrs}>${options}</select>`;
        }
        return `<input ${attrs} type="${type}" value="${this.escape(value)}" ${type === 'number' ? 'min="0" step="1"' : ''}>`;
    },
    inlineValue(project, key) {
        if (key === 'brands') return this.brands(project).join('\n');
        if (key === 'accounts') return this.accounts(project).join('\n');
        if (key === 'brandCount') return this.brandCount(project);
        return project[key] ?? (key === 'progress' ? this.defaultProgress[0] : '');
    },
    columnWidths() {
        const defaults = [174, 140, 72, 168, 104, 104, 164, 104];
        try {
            const saved = JSON.parse(localStorage.getItem('annoProjectColumnWidths'));
            if (Array.isArray(saved) && saved.every(value => Number.isFinite(value) && value >= 64)) {
                if (saved.length === defaults.length) return saved;
                if (saved.length === defaults.length - 1) return [saved[0], defaults[1], ...saved.slice(1)];
            }
        } catch (_) {}
        return defaults;
    },
    listView(app) {
        const projects = this.projects().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
        const field = this.inlineField.bind(this);
        const widths = this.columnWidths();
        const totalWidth = widths.reduce((sum, width) => sum + width, 0);
        const headers = ['项目', '品牌', '品牌数', '账号与系统', '性质', '进度', '起止日期', '关联'];
        const rows = projects.map(project => {
            const url = `#business-detail?id=${encodeURIComponent(project.id)}`;
            const tasks = this.tasks(app, project.id);
            return `<tr data-project-id="${this.escape(project.id)}">
                <td class="workspace-project-cell">
                    <a data-project-name class="workspace-text-link" href="${url}">${this.escape(project.company)}</a>
                </td>
                <td>${field(project, 'brands', '品牌，每行一个')}</td>
                <td>${field(project, 'brandCount', '品牌数', 'number')}</td>
                <td>${field(project, 'accounts', '账号，每行一个')}${field(project, 'system', '系统名')}</td>
                <td>${field(project, 'nature', '项目性质')}</td>
                <td>${field(project, 'progress', '项目进度')}</td>
                <td class="workspace-dates">${field(project, 'startDate', '项目启动时间', 'date')}${field(project, 'endDate', '计划结项时间', 'date')}</td>
                <td><div class="workspace-relations"><button type="button" data-business-action="link-task" data-business-id="${this.escape(project.id)}">${tasks.length} 项制版</button></div></td>
            </tr>`;
        }).join('');
        const labels = this.labels();
        const options = (values, escape = this.escape) => values.map(label => `<option value="${escape(label)}">${escape(label)}</option>`).join('');
        const toolbar = `<div class="workspace-toolbar"><label class="workspace-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input id="business-search" type="search" placeholder="搜索公司、品牌或账号" aria-label="搜索项目"></label><select id="business-progress-filter" aria-label="筛选项目进度"><option value="">全部进度</option>${options(labels.progress)}</select><span id="business-visible-count" class="workspace-count">${projects.length} 个项目</span></div>`;
        return this.shell('项目管理', this.button('新建项目', 'new'), `<section class="workspace-surface workspace-project-list">${toolbar}<table class="workspace-project-table"><colgroup>${widths.map(width => `<col style="width:${100 * width / totalWidth}%">`).join('')}</colgroup><thead><tr>${headers.map((title, index) => `<th scope="col">${title}${index < headers.length - 1 ? `<button type="button" data-column-resize="${index}" aria-label="调整${title}列宽"></button>` : ''}</th>`).join('')}</tr></thead><tbody id="business-project-rows">${rows}</tbody></table><p id="business-project-empty" class="workspace-empty" ${rows ? 'hidden' : ''}>${rows ? '没有符合条件的项目。' : '还没有项目，可先新建一个。'}</p></section>`);
    },
    boardView(app, selectedId = '', selectedTab = '') {
        const taskTab = selectedTab === 'tasks' || (selectedTab !== 'projects' && !selectedId);
        const tabs = `<nav class="workspace-tabs workspace-segment-tabs" aria-label="看板类型"><a role="tab" aria-selected="${taskTab}" href="#business-board?tab=tasks">制版任务</a><a role="tab" aria-selected="${!taskTab}" href="#business-board?tab=projects">项目</a></nav>`;
        return this.shell('看板', this.button(taskTab ? '新建' : '新建项目', 'new'),
            tabs + (taskTab ? this.taskBoard(app) : this.projectBoard(app, selectedId)));
    },
    projectBoard(app, selectedId = '') {
        const projects = this.projects();
        const progress = this.defaultProgress;
        const columns = progress.map(label => {
            const items = projects.filter(project => (project.progress || this.defaultProgress[0]) === label);
            const cards = items.map(project => {
                const name = project.company || this.projectName(project);
                const brands = this.brands(project).join('、');
                const account = this.accounts(project).join('、') || project.system;
                const meta = [
                    brands && `<span>${this.escape(brands)}</span>`,
                    account && `<span>${this.escape(account)}</span>`,
                    project.endDate && `<time datetime="${this.date(project.endDate)}" title="计划结项">${this.date(project.endDate)}</time>`,
                ].filter(Boolean).join('');
                return `<article class="workspace-board-card" data-drag-project="${this.escape(project.id)}" ${selectedId === project.id ? 'data-board-current' : ''}>
                    <div>
                        <a draggable="false" class="workspace-board-title" href="#business-detail?id=${encodeURIComponent(project.id)}">${this.escape(name)}</a>
                        ${meta ? `<div class="workspace-board-meta">${meta}</div>` : ''}
                    </div>
                    <button type="button" class="workspace-board-edit" aria-label="编辑项目" title="编辑项目" data-business-action="edit" data-business-id="${this.escape(project.id)}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
                </article>`;
            }).join('');
            return `<section data-drop-progress="${this.escape(label)}" class="workspace-board-column"><header><h2>${this.escape(label)}</h2><span>${items.length}</span></header><div class="workspace-board-stack">${cards || '<p class="workspace-board-empty">拖入项目</p>'}</div></section>`;
        }).join('');
        return `<div class="workspace-board workspace-project-board">${columns}</div>`;
    },
    taskStages: {review: '对版中', active: '制版中', acceptance: '待验收', completed: '已完成'},
    taskStage(task) {
        return Object.hasOwn(this.taskStages, task.taskStatus) ? task.taskStatus : 'active';
    },
    taskBoard(app) {
        const tasks = app.projectManager?.listProjects() || [];
        const projects = new Map(this.projects().map(project => [project.id, this.projectName(project)]));
        const columns = Object.entries(this.taskStages).map(([stage, label]) => {
            const items = tasks.filter(task => this.taskStage(task) === stage);
            return `<section class="workspace-board-column" data-task-lane="${stage}"><header><h2>${label}</h2><span>${items.length}</span></header>
                <div class="workspace-board-stack">${items.map(task => {
                    const id = this.escape(task.id);
                    const project = projects.get(task.businessProjectId);
                    return `<article class="workspace-board-card" data-task-card="${id}">
                        <div>
                            ${task.annotationRemoved ? `<span class="workspace-board-title">${this.escape(task.name)}</span>` : `<a draggable="false" class="workspace-board-title" href="#annotation?id=${encodeURIComponent(task.id)}">${this.escape(task.name)}</a>`}
                            <div class="workspace-board-meta"><span>${task.mode === 'deep' ? '深绘' : 'PIM'}</span>${project ? `<span>${this.escape(project)}</span>` : ''}</div>
                        </div>
                        <button type="button" class="workspace-board-edit" aria-label="编辑任务" title="编辑任务" data-business-action="edit-task" data-task-id="${id}"><span class="material-symbols-outlined" aria-hidden="true">edit</span></button>
                    </article>`;
                }).join('') || '<p class="workspace-board-empty">拖入任务</p>'}</div></section>`;
        }).join('');
        return `<div class="workspace-board workspace-production-board">${columns}</div>`;
    },
    updateTask(app, id, changes) {
        const manager = app.projectManager;
        const task = manager?.loadProject(id);
        if (!task) return false;
        Object.assign(task, changes);
        task.completedAt = this.taskStage(task) === 'completed' ? task.completedAt || new Date().toISOString() : null;
        if (!manager.saveProject(task)) return false;
        if (app.deepCanvasManager?.project?.id === id) {
            Object.assign(app.deepCanvasManager.project, changes, {completedAt: task.completedAt});
        }
        app.loadProjectList?.();
        return true;
    },
    bindTaskBoard(root, app) {
        const board = root.querySelector('.workspace-production-board');
        if (!board) return;
        this.bindBoardDrag(board, 'taskCard', 'taskLane', (id, taskStatus) => {
            if (!Object.hasOwn(this.taskStages, taskStatus)) return;
            if (!this.updateTask(app, id, {taskStatus})) app.showSaveNotification('error', '任务保存失败，请检查数据目录');
            app.router.reload();
        });
    },
    bindBoardDrag(board, itemKey, laneKey, move) {
        const selector = key => `[data-${key.replace(/[A-Z]/g, char => '-' + char.toLowerCase())}]`;
        const cards = selector(itemKey);
        const lanes = selector(laneKey);
        let drag;
        let suppressClick = false;
        const targetAt = event => {
            const lane = document.elementFromPoint(event.clientX, event.clientY)?.closest(lanes);
            return lane && board.contains(lane) ? lane : null;
        };
        const clearTarget = () => board.querySelector('.workspace-drop-target')?.classList.remove('workspace-drop-target');
        board.addEventListener('pointerdown', event => {
            const card = event.target.closest(cards);
            if (!card || event.target.closest('button') || event.button !== 0 || !event.isPrimary) return;
            drag = {card, id: event.pointerId, x: event.clientX, y: event.clientY, active: false};
        });
        board.addEventListener('pointermove', event => {
            if (drag?.id !== event.pointerId) return;
            if (!drag.active && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
            if (!drag.active) {
                drag.active = true;
                drag.card.classList.add('workspace-board-dragging');
                document.documentElement.classList.add('workspace-grabbing');
                board.setPointerCapture(event.pointerId);
            }
            clearTarget();
            targetAt(event)?.classList.add('workspace-drop-target');
        });
        const finish = event => {
            if (drag?.id !== event.pointerId) return;
            const {card, active} = drag;
            drag = null;
            card.classList.remove('workspace-board-dragging');
            document.documentElement.classList.remove('workspace-grabbing');
            clearTarget();
            if (!active || event.type !== 'pointerup') return;
            suppressClick = true;
            setTimeout(() => { suppressClick = false; }, 0);
            const target = targetAt(event);
            if (target && target !== card.closest(lanes)) move(card.dataset[itemKey], target.dataset[laneKey]);
        };
        board.addEventListener('pointerup', finish);
        board.addEventListener('pointercancel', finish);
        board.addEventListener('lostpointercapture', finish);
        board.addEventListener('pointerleave', () => { if (drag && !drag.active) drag = null; });
        board.addEventListener('click', event => {
            if (suppressClick) { event.preventDefault(); event.stopImmediatePropagation(); }
        }, true);
    },
    taskPlatforms: [
        '天猫', '淘宝', '京东', '京东自营', '唯品会', '拼多多', '抖音', '快手',
        '小红书', '得物', '有赞', '微盟', '驿氪', '苏宁', '1688', '爱库存',
        '蘑菇街', '好衣库', '当当', '晓柚', '微信小店', '京东到家', '美团闪购',
        '考拉', '速卖通', '抖音小时达', 'Lazada', '拼多多跨境（temu）',
        '顾家商城', '赫基微商城', 'TikTok', '饿了么零售'
    ],
    deliveryField() {
        return `
            <section aria-label="交付截图">
                <div class="task-delivery-header">
                    <span>交付截图</span>
                    <button type="button" data-delivery-upload title="新图片会替换当前截图">上传图片</button>
                    <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-delivery-files hidden>
                </div>
                <div class="task-delivery-frame" tabindex="0" role="group" aria-label="交付截图">
                    <div class="task-delivery-previews"></div>
                    <p>点击这里，再粘贴图片</p>
                </div>
            </section>`;
    },
    bindDeliveryField(overlay, manager, record, error, isSaving) {
        const previews = overlay.querySelector('.task-delivery-previews');
        const savedScreenshot = record?.deliveryScreenshots?.at(-1);
        let screenshot = savedScreenshot ? {id: savedScreenshot} : null;
        const previewDialog = document.createElement('dialog');
        previewDialog.className = 'task-delivery-preview';
        previewDialog.setAttribute('aria-label', '交付截图预览');
        const previewImage = document.createElement('img');
        previewImage.alt = '交付截图';
        previewDialog.append(previewImage);
        previewDialog.addEventListener('click', event => {
            if (event.target === previewDialog) previewDialog.close();
        });
        overlay.append(previewDialog);
        let closed = false;
        const close = () => {
            closed = true;
            if (screenshot?.url) URL.revokeObjectURL(screenshot.url);
            previewDialog.remove();
        };
        const renderScreenshot = async item => {
            const blob = item.file || await manager.loadRichImage(item.id);
            if (closed || screenshot !== item) return;
            const row = document.createElement('div');
            if (blob) {
                item.url = URL.createObjectURL(blob);
                const preview = document.createElement('button');
                preview.type = 'button';
                preview.setAttribute('aria-label', '预览交付截图');
                const image = document.createElement('img');
                image.src = item.url;
                image.alt = '交付截图';
                preview.append(image);
                preview.onclick = () => {
                    previewImage.src = item.url;
                    previewDialog.showModal();
                };
                row.append(preview);
            } else {
                row.append('截图无法读取');
            }
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = '移除截图';
            remove.onclick = () => {
                if (isSaving()) return;
                screenshot = null;
                frame.focus();
                if (item.url) URL.revokeObjectURL(item.url);
                row.remove();
            };
            row.append(remove);
            previews.replaceChildren(row);
        };
        if (screenshot) void renderScreenshot(screenshot);
        const addFiles = files => {
            if (isSaving()) return;
            const file = Array.from(files).find(item => /^image\/(png|jpeg|webp|gif)$/.test(item.type));
            if (!file) {
                error.textContent = '请选择 PNG、JPEG、WebP 或 GIF 图片';
                return;
            }
            if (screenshot?.url) URL.revokeObjectURL(screenshot.url);
            screenshot = {file};
            error.textContent = '';
            void renderScreenshot(screenshot);
        };
        const fileInput = overlay.querySelector('[data-delivery-files]');
        overlay.querySelector('[data-delivery-upload]').onclick = () => fileInput.click();
        const frame = overlay.querySelector('.task-delivery-frame');
        frame.addEventListener('click', event => {
            if (!event.target.closest('button')) frame.focus();
        });
        fileInput.addEventListener('change', event => {
            addFiles(event.target.files);
            event.target.value = '';
        });
        frame.addEventListener('paste', event => {
            if (!event.clipboardData?.files.length) return;
            event.preventDefault();
            addFiles(event.clipboardData.files);
        });
        return {
            close,
            isPreviewOpen: () => previewDialog.open,
            async save() {
                if (!screenshot) return {deliveryScreenshots: [], deliveryScreenshotMonth: null};
                if (!screenshot.id) {
                    screenshot.id = await manager.saveRichImage(screenshot.file);
                    if (!screenshot.id) throw new Error('截图保存失败，请检查数据目录');
                }
                const now = new Date();
                const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
                return {
                    deliveryScreenshots: [screenshot.id],
                    deliveryScreenshotMonth: screenshot.file ? month : record?.deliveryScreenshotMonth || record?.updatedAt?.slice(0, 7) || month
                };
            }
        };
    },
    async removeReplacedDeliveryImages(app, previous, current, storageKey) {
        const retained = new Set(current?.deliveryScreenshots || []);
        const replaced = [...new Set(previous?.deliveryScreenshots || [])].filter(id => !retained.has(id));
        if (!replaced.length) return;
        try {
            await globalThis.AnnoRecords?.flush(storageKey);
            const manager = app.projectManager;
            const records = [...this.projects(), ...manager.listProjects(), ...this.read('deliveryScreenshotsV1', [])];
            const referenced = new Set(records.flatMap(record => record.deliveryScreenshots || []));
            const removed = await Promise.all(replaced.filter(id => !referenced.has(id)).map(id => manager.deleteRichImage(id)));
            if (!removed.every(Boolean)) throw new Error('Screenshot cleanup failed');
        } catch (error) {
            console.error(error);
            app.showSaveNotification('error', '截图记录已更新，图片文件清理失败，请检查数据目录');
        }
    },
    showTaskForm(app, id, onSave = () => app.router.reload()) {
        const task = app.projectManager?.loadProject(id);
        if (!task) return;
        const deep = app.deepCanvasManager;
        const sourceImage = deep?.project?.id === id ? deep.objects.find(item => item.type === 'image') : null;
        const width = task.templateWidth ?? (sourceImage?.sourceWidth || sourceImage?.w || task.sourceImageWidth || task.imageWidth || '');
        const platforms = new Set(task.platforms || []);
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = WorkspaceForm.dialog('production-task-title', '编辑制版资料', `
            <div class="workspace-form-grid">
                <label><span>公司名</span><input name="company" value="${this.escape(task.company || '')}"></label>
                <label><span>模板名称</span><input name="name" required value="${this.escape(task.name)}"></label>
                <label><span>工作量</span><input name="workload" value="${this.escape(task.workload ?? '')}"></label>
                <div class="workspace-task-vault-field">
                    <label for="production-account"><span>账号</span></label>
                    <div class="workspace-task-vault-input">
                        <input id="production-account" name="account" value="${this.escape(task.account || '')}">
                        <button type="button" data-vault-account aria-expanded="false" aria-label="从密码本选择账号" title="从密码本选择账号">
                            <span class="material-symbols-outlined" aria-hidden="true">menu_book</span>
                        </button>
                    </div>
                </div>
                <label><span>行业</span><input name="industry" value="${this.escape(task.industry || '')}"></label>
                <label><span>宽度（px）</span><input name="templateWidth" type="number" min="1" step="1" value="${this.escape(width)}"></label>
            </div>
            <div class="task-platform-picker">
                <button type="button" data-platform-trigger aria-expanded="false" aria-controls="task-platform-popover"><span>平台</span><span data-platform-summary></span><span class="material-symbols-outlined" aria-hidden="true">expand_more</span></button>
                <div class="task-platform-popover" id="task-platform-popover" hidden>
                <input type="search" data-platform-search placeholder="搜索平台" aria-label="搜索平台">
                <div class="task-platform-options" aria-label="平台列表">
                    ${this.taskPlatforms.map(platform => `<label><input type="checkbox" name="platform" value="${this.escape(platform)}" ${platforms.has(platform) ? 'checked' : ''}><span>${this.escape(platform)}</span></label>`).join('')}
                </div>
                <p data-platform-empty hidden>没有匹配的平台</p>
                </div>
            </div>
            ${this.deliveryField()}
            <div class="workspace-form-grid">
                <label><span>状态</span><select name="taskStatus">${Object.entries(this.taskStages).map(([key, title]) => `<option value="${key}" ${key === this.taskStage(task) ? 'selected' : ''}>${title}</option>`).join('')}</select></label>
                <label><span>所属项目</span><select name="businessProjectId"><option value="">未关联项目</option>${this.projects().map(project => `<option value="${this.escape(project.id)}" ${task.businessProjectId === project.id ? 'selected' : ''}>${this.escape(this.projectName(project))}</option>`).join('')}</select></label>
            </div><p role="alert" class="workspace-form-error"></p>`,
            '<button type="button" data-close>取消</button><button type="submit">保存</button>');
        WorkspaceForm.enhance(overlay);
        const vaultTrigger = overlay.querySelector('[data-vault-account]');
        vaultTrigger.onclick = () => ResourceHub.pickVaultAccount(overlay.querySelector('[name=account]'), vaultTrigger, task.mode === 'deep' ? 'deep' : 'pim');
        const platformPicker = overlay.querySelector('.task-platform-picker');
        const platformTrigger = platformPicker.querySelector('[data-platform-trigger]');
        const platformPanel = platformPicker.querySelector('.task-platform-popover');
        const platformSearch = platformPicker.querySelector('[data-platform-search]');
        const placePlatformPanel = () => {
            const rect = platformTrigger.getBoundingClientRect();
            const below = innerHeight - rect.bottom;
            const above = rect.top;
            const openAbove = below < 240 && above > below;
            platformPanel.style.left = `${rect.left}px`;
            platformPanel.style.width = `${rect.width}px`;
            platformPanel.style.maxHeight = `${Math.max(0, (openAbove ? above : below) - 12)}px`;
            platformPanel.style.top = openAbove ? 'auto' : `${rect.bottom + 6}px`;
            platformPanel.style.bottom = openAbove ? `${innerHeight - rect.top + 6}px` : 'auto';
        };
        const closePlatformPanel = () => {
            platformPanel.hidden = true;
            platformTrigger.setAttribute('aria-expanded', 'false');
        };
        platformTrigger.onclick = () => {
            if (!platformPanel.hidden) return closePlatformPanel();
            placePlatformPanel();
            platformPanel.hidden = false;
            platformTrigger.setAttribute('aria-expanded', 'true');
            platformSearch.focus({preventScroll: true});
        };
        overlay.addEventListener('pointerdown', event => {
            if (!platformPicker.contains(event.target)) closePlatformPanel();
        });
        overlay.addEventListener('scroll', event => {
            if (!platformPanel.hidden && !platformPanel.contains(event.target)) placePlatformPanel();
        }, true);
        platformPicker.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !platformPanel.hidden) {
                event.stopPropagation();
                closePlatformPanel();
                platformTrigger.focus();
            }
        });
        const platformOptions = [...platformPicker.querySelectorAll('[name=platform]')];
        const updatePlatformSummary = () => {
            const selected = platformOptions.filter(option => option.checked).map(option => option.value);
            platformPicker.querySelector('[data-platform-summary]').textContent = selected.join('、') || '选择平台';
        };
        updatePlatformSummary();
        platformPicker.addEventListener('change', updatePlatformSummary);
        platformPicker.querySelector('[data-platform-search]').addEventListener('input', event => {
            const query = event.target.value.trim().toLowerCase();
            let found = false;
            for (const option of platformOptions) {
                const matches = option.value.toLowerCase().includes(query);
                option.closest('label').hidden = !matches;
                found ||= matches;
            }
            platformPicker.querySelector('[data-platform-empty]').hidden = found;
        });
        const manager = app.projectManager;
        const error = overlay.querySelector('[role=alert]');
        let saving = false;
        const delivery = this.bindDeliveryField(overlay, manager, task, error, () => saving);
        const close = () => {
            if (saving) return;
            vaultTrigger.closeVaultPicker?.();
            delivery.close();
            overlay.remove();
        };
        overlay.addEventListener('keydown', event => {
            if (event.key === 'Escape' && !delivery.isPreviewOpen()) close();
        });
        overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-close]')) close(); });
        overlay.querySelector('form').addEventListener('submit', async event => {
            event.preventDefault();
            if (saving) return;
            const data = new FormData(event.currentTarget);
            const {name, company, workload, account, industry, templateWidth, taskStatus, businessProjectId} = Object.fromEntries(data);
            if (!name.trim()) { error.textContent = '请输入模板名称'; return; }
            const submit = event.currentTarget.querySelector('[type=submit]');
            saving = submit.disabled = true;
            try {
                const deliveryData = await delivery.save();
                if (!this.updateTask(app, id, {
                    name: name.trim(), company: company.trim(), workload: workload.trim(),
                    account: account.trim(), industry: industry.trim(),
                    templateWidth: templateWidth === String(width) && task.templateWidth == null ? null : templateWidth,
                    platforms: data.getAll('platform'),
                    taskStatus, businessProjectId: businessProjectId || null,
                    ...deliveryData
                })) throw new Error('任务保存失败，请检查数据目录');
                await this.removeReplacedDeliveryImages(app, task, deliveryData, manager.storageKey);
            } catch (failure) {
                error.textContent = failure.message;
                return;
            } finally {
                saving = submit.disabled = false;
            }
            close();
            onSave(manager.loadProject(id));
        });
        document.body.append(overlay);
        overlay.querySelector('[name=name]').focus();
    },
    detailView(app, id) {
        const project = this.find(id);
        if (!project) return this.shell('项目不存在', '<a href="#business-projects" class="text-primary">返回项目管理</a>', '');

        const tasks = this.tasks(app, id);
        const fields = [
            ['公司', 'company'], ['品牌', 'brands'], ['品牌数量', 'brandCount'],
            ['账号', 'accounts'], ['系统', 'system'], ['项目性质', 'nature'],
            ['启动时间', 'startDate', 'date'], ['计划结项时间', 'endDate', 'date'],
            ['项目进度', 'progress'],
        ].map(([label, key, type]) => {
            const field = key === 'brandCount'
                ? `<span class="workspace-fact-count" data-brand-count>${this.brandCount(project)}</span>`
                : this.inlineField(project, key, label, type);
            return `<div><dt>${label}</dt><dd>${field}</dd></div>`;
        }).join('');
        const timeline = [
            ['启动', 'startDate', this.date(project.startDate)],
            ['计划结项', 'endDate', this.date(project.endDate)],
            ['实际结项', 'completedAt', project.completedAt ? this.date(project.completedAt) : '未结项'],
        ].map(([label, key, value]) => `<div><dt>${label}</dt><dd data-project-timeline="${key}">${value}</dd></div>`).join('');
        const taskRows = tasks.map(task => {
            const content = `<span>${this.escape(task.name)}</span><small>${this.taskStages[this.taskStage(task)]}</small>`;
            return task.annotationRemoved ? `<div class="workspace-task-row">${content}</div>`
                : `<a class="workspace-task-row" href="#annotation?id=${encodeURIComponent(task.id)}">${content}</a>`;
        }).join('');
        const content = `
            <div class="workspace-project-detail" data-project-id="${this.escape(id)}">
                <section class="workspace-surface workspace-detail-panel">
                    <h2>项目信息</h2><dl class="workspace-project-facts">${fields}</dl>
                </section>
                <section class="workspace-surface workspace-detail-panel">
                    <h2>时间线</h2><dl class="workspace-detail-timeline">${timeline}</dl>
                </section>
            </div>
            <section class="workspace-surface workspace-detail-tasks">
                <header><h2>制版任务 <span>${tasks.length}</span></h2>
                    <div><button type="button" class="workspace-secondary" data-business-action="link-task">管理关联任务</button>${this.button('新建 PIM', 'new-pim')}${this.button('新建深绘', 'new-deep')}</div>
                </header>
                <div>${taskRows || '<p class="workspace-empty">还没有制版任务。</p>'}</div>
            </section>`;
        return this.shell(
            `${this.escape(this.projectName(project))}`,
            `<div class="flex gap-2"><a href="#business-projects" class="workspace-secondary">项目列表</a><a href="#business-board?tab=projects&project=${encodeURIComponent(id)}" class="workspace-secondary">查看看板</a></div>`,
            `<div class="space-y-4">${content}</div>`
        );
    },
    bind(page, app, params = {}) {
        const root = document.getElementById('business-root');
        if (!root) return;
        root.addEventListener('click', event => {
            const vaultButton = event.target.closest('[data-project-vault-account]');
            if (vaultButton) {
                ResourceHub.pickVaultAccount(vaultButton.parentElement.querySelector('textarea'), vaultButton, null, true);
                return;
            }
            const button = event.target.closest('[data-business-action]');
            if (!button) return;
            const action = button.dataset.businessAction;
            if (action === 'new') this.showCreateDialog(app);
            if (action === 'edit') this.showForm(app, this.find(button.dataset.businessId || params.id), page === 'home' || page === 'board' || page === 'list');
            if (action === 'edit-task') this.showTaskForm(app, button.dataset.taskId);
            if (action === 'link-task') this.showLinkTaskDialog(app, button.dataset.businessId || params.id);
            if (action === 'new-pim' || action === 'new-deep') app.createNewProject(action === 'new-deep' ? 'deep' : 'pim', params.id);
            if (action === 'filter') {
                sessionStorage.setItem('businessListFilter', button.dataset.filter);
                sessionStorage.setItem('businessListPeriod', JSON.stringify(this.periodBounds(sessionStorage.getItem('businessPeriodKind') || 'year', sessionStorage.getItem('businessPeriodValue') || '')));
                app.router.navigate('business-projects');
            }
        });
        if (page === 'home') {
            TodoManager.bindOverview(root);
            WorkspaceForm.enhance(root, '.workspace-period select');
            root.querySelectorAll('[data-trend-source]').forEach(button => button.addEventListener('click', () => {
                if (button.getAttribute('aria-pressed') === 'true') return;
                const source = button.dataset.trendSource;
                sessionStorage.setItem('businessTrendSource', source);
                const scroll = root.scrollTop;
                app.router.reload();
                const next = document.getElementById('business-root');
                if (next) next.scrollTop = scroll;
                next?.querySelector(`[data-trend-source="${source}"]`)?.focus({preventScroll: true});
            }));
            root.querySelector('#business-period-year')?.addEventListener('change', event => {
                sessionStorage.setItem('businessPeriodYear', event.target.value);
                app.router.reload();
            });
            root.querySelector('#business-period-kind')?.addEventListener('change', event => {
                sessionStorage.setItem('businessPeriodKind', event.target.value);
                sessionStorage.removeItem('businessPeriodValue');
                app.router.reload();
            });
            root.querySelector('#business-period-value')?.addEventListener('change', event => {
                sessionStorage.setItem('businessPeriodValue', event.target.value);
                app.router.reload();
            });
        }
        if (page === 'list') this.bindList(root, app);
        if (page === 'detail') {
            WorkspaceForm.enhance(root, '.workspace-project-facts :is(select, input[type="date"])');
            this.bindInlineFields(root, app);
        }
        if (page === 'board') this.bindBoard(root, app);
        if (page === 'board') this.bindTaskBoard(root, app);
    },
    bindList(root, app) {
        const search = root.querySelector('#business-search');
        const progress = root.querySelector('#business-progress-filter');
        const filter = sessionStorage.getItem('businessListFilter');
        const [from, to] = this.readSessionPeriod();
        if (filter === 'completed') progress.value = '已结项';
        WorkspaceForm.enhance(root, '#business-progress-filter, .workspace-project-table :is(select, input[type="date"])');
        sessionStorage.removeItem('businessListFilter');
        const apply = () => {
            const query = search.value.trim().toLowerCase();
            const byId = new Map(this.projects().map(project => [project.id, project]));
            let shown = 0;
            root.querySelectorAll('#business-project-rows tr').forEach(row => {
                const p = byId.get(row.dataset.projectId);
                if (!p) return;
                const startedOn = p.startDate || p.createdAt?.slice(0, 10) || '';
                const inPeriod = startedOn <= to && (!p.endDate || p.endDate >= from);
                const special = filter === 'started' ? startedOn >= from && startedOn <= to
                    : filter === 'completed' ? p.progress === '已结项' && p.completedAt?.slice(0, 10) >= from && p.completedAt?.slice(0, 10) <= to
                    : filter === 'all' ? inPeriod : true;
                row.hidden = !!(query && ![p.company, ...this.brands(p), ...this.accounts(p), p.system].some(value => String(value || '').toLowerCase().includes(query))) || !!(progress.value && p.progress !== progress.value) || !special;
                if (!row.hidden) shown++;
            });
            root.querySelector('#business-visible-count').textContent = `${shown} 个项目`;
            root.querySelector('#business-project-empty').hidden = shown !== 0;
        };
        this.bindInlineFields(root, app, apply);
        this.bindColumnWidths(root);
        search?.addEventListener('input', apply);
        progress?.addEventListener('change', apply);
        apply();
    },
    bindInlineFields(root, app, onSave) {
        root.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing && event.target.matches('input[data-project-field]:is([type="text"], [type="number"])')) {
                event.preventDefault();
                event.target.blur();
            }
        });
        root.addEventListener('change', event => {
            const field = event.target.closest('[data-project-field]');
            const row = field?.closest('[data-project-id]');
            if (!row) return;
            const projects = this.projects();
            const project = projects.find(item => item.id === row.dataset.projectId);
            if (!project) return;
            const name = field.dataset.projectField;
            const original = this.inlineValue(project, name);
            const value = field.value.trim();
            let error = '';
            if (['company', 'brands', 'startDate', 'progress'].includes(name) && !value) error = '此项不能为空';
            if (name === 'progress' && !this.defaultProgress.includes(value)) error = '请选择项目进度';
            if (name === 'brandCount' && (field.validity.badInput || (value && (!Number.isSafeInteger(Number(value)) || Number(value) < 0)))) {
                error = '品牌数请输入非负整数';
            }

            const start = name === 'startDate' ? value : project.startDate;
            const end = name === 'endDate' ? value : project.endDate;
            if (start && end && end < start) error = '结项时间不能早于启动时间';
            if (error) { field.value = original; app.showSaveNotification('error', error); return; }
            if (name === 'brandCount') {
                if (value === '') delete project.brandCountOverride;
                else project.brandCountOverride = Number(value);
                project.brandCount = project.brandCountOverride ?? this.brands(project).length;
            }
            else if (name === 'brands') this.setCollections(project, value.split('\n'), this.accounts(project));
            else if (name === 'accounts') {
                project.accounts = [...new Set(value.split('\n').map(item => item.trim()).filter(Boolean))];
                project.account = project.accounts[0] || '';
            }
            else project[name] = value;
            project.updatedAt = new Date().toISOString();
            if (name === 'progress') project.completedAt = value === '已结项' ? (project.completedAt || project.updatedAt) : null;
            if (!this.save(projects)) { field.value = original; app.showSaveNotification('error', '项目保存失败，请检查浏览器存储空间'); return; }
            if (name === 'nature' && value) {
                const labels = this.labels();
                if (!labels.nature.includes(value)) {
                    labels.nature.push(value);
                    this.saveLabels(labels);
                }
            }
            field.value = this.inlineValue(project, name);
            const count = row.querySelector('[data-brand-count]');
            if (count) count.textContent = this.brandCount(project);
            const countInput = row.querySelector('input[data-project-field="brandCount"]');
            if (countInput) countInput.value = this.brandCount(project);
            if (row.matches('.workspace-project-detail')) root.querySelector('h1').textContent = this.projectName(project);
            row.querySelectorAll('[data-project-timeline]').forEach(item => {
                const key = item.dataset.projectTimeline;
                item.textContent = project[key] ? this.date(project[key]) : key === 'completedAt' ? '未结项' : this.date('');
            });
            onSave?.();
        });
    },
    bindColumnWidths(root) {
        const table = root.querySelector('.workspace-project-table');
        const widths = this.columnWidths();
        const columns = table.querySelectorAll('col');
        const total = widths.reduce((sum, width) => sum + width, 0);
        const resize = (index, width) => {
            const pair = widths[index] + widths[index + 1];
            widths[index] = Math.min(pair - 64, Math.max(64, width));
            widths[index + 1] = pair - widths[index];
            for (const column of [index, index + 1]) {
                columns[column].style.width = `${100 * widths[column] / total}%`;
            }
        };
        const unitsFor = pixels => pixels * total / table.clientWidth;
        const persist = () => {
            try { localStorage.setItem('annoProjectColumnWidths', JSON.stringify(widths)); } catch (_) {}
        };
        table.querySelectorAll('[data-column-resize]').forEach(handle => {
            const index = Number(handle.dataset.columnResize);
            let start;
            handle.addEventListener('pointerdown', event => {
                if (event.button !== 0) return;
                start = {x: event.clientX, width: widths[index]};
                handle.setPointerCapture(event.pointerId);
            });
            handle.addEventListener('pointermove', event => {
                if (start) resize(index, start.width + unitsFor(event.clientX - start.x));
            });
            handle.addEventListener('lostpointercapture', () => {
                start = null;
                persist();
            });
            handle.addEventListener('keydown', event => {
                if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                event.preventDefault();
                resize(index, widths[index] + unitsFor(event.key === 'ArrowRight' ? 12 : -12));
                persist();
            });
        });
    },
    readSessionPeriod() {
        try {
            const value = JSON.parse(sessionStorage.getItem('businessListPeriod'));
            if (Array.isArray(value) && value.length === 2) return value;
        } catch (_) {}
        return this.periodBounds('year', '');
    },
    bindBoard(root, app) {
        const board = root.querySelector('.workspace-project-board');
        if (!board) return;
        this.bindBoardDrag(board, 'dragProject', 'dropProgress', (id, progress) => {
            const projects = this.projects();
            const project = projects.find(item => item.id === id);
            if (!project || project.progress === progress) return;
            project.progress = progress;
            project.updatedAt = new Date().toISOString();
            project.completedAt = progress === '已结项' ? project.completedAt || project.updatedAt : null;
            if (this.save(projects)) app.router.reload();
            else app.showSaveNotification('error', '进度保存失败，请检查数据目录');
        });
        root.querySelector('[data-board-current]')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
    },
    showCreateDialog(app) {
        document.getElementById('business-create-dialog')?.remove();
        const overlay = document.createElement('div');
        overlay.id = 'business-create-dialog';
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = `<section role="dialog" aria-modal="true" aria-labelledby="business-create-title" class="workspace-form-dialog workspace-create-dialog">
            <header><h2 id="business-create-title">新建</h2><button type="button" data-close aria-label="关闭"><span class="material-symbols-outlined" aria-hidden="true">close</span></button></header>
            <div class="workspace-form-fields">
                <button type="button" data-create-kind="project"><span class="material-symbols-outlined" aria-hidden="true">folder_open</span><span>项目</span></button>
                <fieldset class="workspace-form-grid"><legend>制版任务</legend>
                    <button type="button" data-create-kind="pim"><span class="material-symbols-outlined" aria-hidden="true">view_sidebar</span><span>PIM</span></button>
                    <button type="button" data-create-kind="deep"><span class="material-symbols-outlined" aria-hidden="true">dashboard_customize</span><span>深绘</span></button>
                </fieldset>
            </div>
        </section>`;
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = event => { if (event.key === 'Escape') close(); };
        overlay.addEventListener('click', event => {
            if (event.target === overlay || event.target.closest('[data-close]')) return close();
            const choice = event.target.closest('[data-create-kind]');
            if (!choice) return;
            const kind = choice.dataset.createKind;
            close();
            if (kind === 'project') this.showForm(app);
            else app.createNewProject(kind);
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        overlay.querySelector('[data-create-kind="project"]')?.focus();
    },
    showLinkTaskDialog(app, businessProjectId, onSaved = () => app.router.reload()) {
        const manager = app.projectManager;
        const available = manager?.listProjects().filter(task =>
            !task.businessProjectId || task.businessProjectId === businessProjectId) || [];
        const overlay = document.createElement('div');
        overlay.className = 'workspace-overlay workspace-link-overlay';
        overlay.innerHTML = `<div role="dialog" aria-modal="true" aria-labelledby="link-task-title" class="workspace-dialog">
            <header><h2 id="link-task-title">管理关联任务</h2><button type="button" data-close aria-label="关闭">×</button></header>
            <form><div class="workspace-dialog-body">
                <label class="workspace-search"><span class="material-symbols-outlined" aria-hidden="true">search</span><input type="search" data-task-search aria-label="搜索制版任务" placeholder="搜索制版任务"></label>
                <div class="workspace-task-choices">${available.length ? available.map(task => `<label class="workspace-task-choice">
                    <input type="checkbox" name="taskId" value="${this.escape(task.id)}" ${task.businessProjectId ? 'checked' : ''}>
                    <span>${this.escape(task.name)}</span><small>${task.mode === 'deep' ? '深绘' : 'PIM'}</small>
                </label>`).join('') : ''}
                <p class="workspace-link-empty" data-task-empty ${available.length ? 'hidden' : ''}>${available.length ? '没有匹配的制版任务' : '暂无制版任务'}</p></div>
                <p data-link-error role="alert" class="hidden text-sm text-red-500"></p>
            </div><footer><span data-task-count></span><button type="button" class="workspace-secondary" data-close>取消</button><button class="workspace-action" type="submit">保存关联</button></footer></form>
        </div>`;
        const previous = document.activeElement;
        const close = () => {
            overlay.remove();
            document.removeEventListener('keydown', onKey);
            previous?.focus();
        };
        const onKey = event => { if (event.key === 'Escape') close(); };
        const form = overlay.querySelector('form');
        const search = form.querySelector('[data-task-search]');
        const count = () => {
            form.querySelector('[data-task-count]').textContent = `已选 ${new FormData(form).getAll('taskId').length} 项`;
        };
        overlay.addEventListener('click', event => {
            if (event.target === overlay || event.target.closest('[data-close]')) close();
        });
        search.addEventListener('input', () => {
            const query = search.value.trim().toLowerCase();
            let hasMatch = false;
            form.querySelectorAll('.workspace-task-choice').forEach(row => {
                row.hidden = !row.textContent.toLowerCase().includes(query);
                hasMatch ||= !row.hidden;
            });
            form.querySelector('[data-task-empty]').hidden = hasMatch;
        });
        form.addEventListener('change', count);
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (!this.find(businessProjectId) || !manager?.saveBusinessTaskLinks(businessProjectId, new FormData(form).getAll('taskId'))) {
                const error = form.querySelector('[data-link-error]');
                error.textContent = '无法保存关联，请检查任务是否已关联其他项目，或检查数据目录';
                error.classList.remove('hidden');
                return;
            }
            close();
            app.loadProjectList?.();
            onSaved();
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        count();
        search.focus();
    },
    showForm(app, existing = null, stay = false) {
        const labels = this.labels();
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        const field = (label, name, type = 'text', value = '', required = false) =>
            `<label><span>${label}</span><input name="${name}" type="${type}" value="${this.escape(value)}" ${required ? 'required' : ''}></label>`;
        const tagField = (label, name, values) => `<div data-tag-group="${name}">
            <label for="business-${name}"><span>${label}</span></label>
            <div class="workspace-tag-editor">
                <input id="business-${name}" data-tag-input type="text" placeholder="输入${label}后按回车">
                <button type="button" data-tag-add>添加</button>
                ${name === 'accounts' ? '<button type="button" data-tag-vault aria-label="从密码本选择账号" title="从密码本选择账号"><span class="material-symbols-outlined">menu_book</span></button>' : ''}
            </div>
            <div data-tag-list class="flex flex-wrap gap-2"></div>
            <input type="hidden" name="${name}" value="${this.escape(values.join('\n'))}">
        </div>`;
        const fields = `<div class="workspace-form-grid">
            ${field('公司名', 'company', 'text', existing?.company, true)}
            ${field('系统名', 'system', 'text', existing?.system)}
            ${tagField('品牌', 'brands', existing ? this.brands(existing) : [])}
            ${tagField('账号', 'accounts', existing ? this.accounts(existing) : [])}
            ${field('项目性质', 'nature', 'text', existing?.nature)}
            <label><span>项目进度</span><select name="progress">${labels.progress.map(label => `<option value="${this.escape(label)}" ${label === (existing?.progress || '待启动') ? 'selected' : ''}>${this.escape(label)}</option>`).join('')}</select></label>
            ${field('项目启动时间', 'startDate', 'date', existing?.startDate, true)}
            ${field('计划结项时间', 'endDate', 'date', existing?.endDate)}
        </div>${existing ? this.deliveryField() : ''}${existing ? `<div class="workspace-form-task-links"><button type="button" data-edit-task-links>管理关联任务</button><span data-linked-task-count></span></div>` : ''}<p id="business-form-error" role="alert" class="hidden workspace-form-error"></p>`;
        const actions = `<button type="button" data-close>取消</button><button type="submit">${existing ? '保存修改' : '创建项目'}</button>`;
        overlay.innerHTML = WorkspaceForm.dialog('business-form-title', existing ? '编辑项目' : '新建项目', fields, actions, 'business-form');
        WorkspaceForm.enhance(overlay);
        const linkButton = overlay.querySelector('[data-edit-task-links]');
        if (linkButton) {
            const updateCount = () => {
                overlay.querySelector('[data-linked-task-count]').textContent = `已关联 ${this.tasks(app, existing.id).length} 项`;
            };
            updateCount();
            linkButton.onclick = () => this.showLinkTaskDialog(app, existing.id, updateCount);
        }
        overlay.querySelectorAll('[data-tag-group]').forEach(group => {
            const name = group.dataset.tagGroup;
            const hidden = group.querySelector(`[name="${name}"]`);
            const input = group.querySelector('[data-tag-input]');
            const list = group.querySelector('[data-tag-list]');
            let values = hidden.value.split('\n').filter(Boolean);
            const render = () => {
                list.replaceChildren();
                values.forEach((value, index) => {
                    const chip = document.createElement('span');
                    chip.className = 'inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1 text-slate-700 dark:bg-white/10 dark:text-white';
                    const label = document.createElement('span');
                    label.textContent = value;
                    const remove = document.createElement('button');
                    remove.type = 'button';
                    remove.dataset.tagRemove = String(index);
                    remove.setAttribute('aria-label', `移除${value}`);
                    remove.className = 'ml-1 text-slate-500 hover:text-red-500';
                    remove.textContent = '×';
                    chip.append(label, remove);
                    list.appendChild(chip);
                });
                hidden.value = values.join('\n');
            };
            const add = () => {
                const value = input.value.trim();
                if (value && !values.includes(value)) values.push(value);
                input.value = '';
                render();
                input.focus();
            };
            group.querySelector('[data-tag-add]').addEventListener('click', add);
            const vaultButton = group.querySelector('[data-tag-vault]');
            if (vaultButton) {
                vaultButton.onclick = () => ResourceHub.pickVaultAccount(input, vaultButton);
                input.addEventListener('change', () => { if (input.value.trim()) add(); });
            }
            input.addEventListener('keydown', event => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                add();
            });
            group.addEventListener('click', event => {
                const remove = event.target.closest('[data-tag-remove]');
                if (!remove) return;
                values.splice(Number(remove.dataset.tagRemove), 1);
                render();
            });
            group.commitPending = () => { if (input.value.trim()) add(); };
            render();
        });
        let saving = false;
        const delivery = existing ? this.bindDeliveryField(overlay, app.projectManager, existing, overlay.querySelector('#business-form-error'), () => saving) : null;
        const close = () => {
            if (saving) return;
            delivery?.close();
            overlay.querySelector('[data-tag-vault]')?.closeVaultPicker?.();
            overlay.remove();
            document.removeEventListener('keydown', onKey);
        };
        const onKey = event => { if (event.key === 'Escape' && !document.getElementById('link-task-title') && !delivery?.isPreviewOpen()) close(); };
        overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('[data-close]')) close(); });
        overlay.querySelector('form').addEventListener('submit', async event => {
            event.preventDefault();
            if (saving) return;
            overlay.querySelectorAll('[data-tag-group]').forEach(group => group.commitPending());
            const data = new FormData(event.currentTarget);
            const error = overlay.querySelector('#business-form-error');
            const startDate = String(data.get('startDate'));
            const endDate = String(data.get('endDate'));
            if (endDate && endDate < startDate) { error.textContent = '结项时间不能早于启动时间'; error.classList.remove('hidden'); return; }
            const brands = String(data.get('brands') || '').split('\n');
            const accounts = String(data.get('accounts') || '').split('\n');
            if (!brands.some(value => value.trim())) { error.textContent = '请填写至少一个品牌'; error.classList.remove('hidden'); return; }
            const progress = String(data.get('progress'));
            if (!this.defaultProgress.includes(progress)) {
                error.textContent = '请选择项目进度';
                error.classList.remove('hidden');
                return;
            }
            const now = new Date().toISOString();
            const project = { ...existing, id: existing?.id || `business_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, company: String(data.get('company')).trim(), system: String(data.get('system')).trim(), nature: String(data.get('nature')).trim(), startDate, endDate, progress, createdAt: existing?.createdAt || now, updatedAt: now, completedAt: progress === '已结项' ? (existing?.completedAt || now) : null };
            if (delivery) {
                const submit = event.currentTarget.querySelector('[type=submit]');
                saving = submit.disabled = true;
                try {
                    Object.assign(project, await delivery.save());
                } catch (failure) {
                    error.textContent = failure.message;
                    error.classList.remove('hidden');
                    return;
                } finally {
                    saving = submit.disabled = false;
                }
            }
            this.setCollections(project, brands, accounts);
            const projects = this.projects();
            const index = projects.findIndex(p => p.id === project.id);
            if (index >= 0) projects[index] = project; else projects.push(project);
            if (!this.save(projects)) { error.textContent = '项目保存失败，请检查浏览器存储空间'; error.classList.remove('hidden'); return; }
            await this.removeReplacedDeliveryImages(app, existing, project, this.storageKey);
            if (project.nature && !labels.nature.includes(project.nature)) labels.nature.push(project.nature);
            this.saveLabels(labels);
            close();
            if (stay || existing) app.router.reload();
            else app.router.navigate('business-detail', { id: project.id });
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        overlay.querySelector('[name="company"]')?.focus();
    }
};
