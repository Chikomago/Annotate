'use strict';

const AppStatistics = {
    /**
     * 初始化主页
     */
    initHomePage() {
        // 主页特定初始化逻辑
        document.getElementById('home-new-project-btn')?.addEventListener('click', () => BusinessProjects.showCreateDialog(this));

        // 检测后端服务状态
        this.checkBackendStatus();

        // 初始化统计数据
        this.initStatistics();

        // 初始化查看更多按钮
        this.initViewMoreButton();

    },

    /**
     * 初始化查看更多按钮
     */
    initViewMoreButton() {
        const viewMoreBtn = document.getElementById('view-more-btn');
        if (!viewMoreBtn) return;

        viewMoreBtn.addEventListener('click', () => {
            this.showStatisticsDetailModal();
        });
    },

    /**
     * 显示统计详情弹窗
     */
    async showStatisticsDetailModal() {
        const monthInput = document.getElementById('statistics-month');
        const month = monthInput?.value || new Date().toISOString().slice(0, 7);

        // 获取统计数据
        const [year, monthNum] = month.split('-').map(Number);
        const startDate = `${year}-${String(monthNum).padStart(2, '0')}-01`;
        let endYear = year;
        let endMonth = monthNum + 1;
        if (endMonth > 12) {
            endMonth = 1;
            endYear++;
        }
        const endDate = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;

        try {
            const response = await fetch(`/api/statistics?start_date=${startDate}&end_date=${endDate}`);
            const result = await response.json();

            if (!result.success) {
                await modalDialog.alert('获取数据失败');
                return;
            }

            const records = result.data.records || [];

            // 创建弹窗
            const modal = document.createElement('div');
            modal.className = 'statistics-detail-modal fixed inset-0 bg-black/50 flex items-center justify-center z-[100]';
            modal.innerHTML = `
                <div class="bg-[#1c2127] rounded-xl shadow-2xl w-[800px] max-h-[80vh] flex flex-col">
                    <div class="flex items-center justify-between p-4 border-b border-[#283039]">
                        <h3 class="text-white font-medium">任务详情 - ${year}年${monthNum}月</h3>
                        <div class="flex items-center gap-2">
                            <button id="add-record-btn" class="px-3 py-1.5 bg-primary text-white text-sm rounded-lg hover:bg-primary/90">
                                <span class="material-symbols-outlined text-[16px] mr-1">add</span>新增记录
                            </button>
                            <button id="close-statistics-modal" class="text-gray-400 hover:text-white">
                                <span class="material-symbols-outlined">close</span>
                            </button>
                        </div>
                    </div>
                    <div class="flex-1 overflow-y-auto p-4">
                        <table class="w-full text-sm">
                            <thead class="text-gray-400 border-b border-[#283039]">
                                <tr>
                                    <th class="text-left py-2 px-2">任务名称</th>
                                    <th class="text-left py-2 px-2">状态</th>
                                    <th class="text-left py-2 px-2">工作量</th>
                                    <th class="text-left py-2 px-2">公司名</th>
                                    <th class="text-left py-2 px-2">模板编号</th>
                                    <th class="text-left py-2 px-2">日期</th>
                                    <th class="text-center py-2 px-2">操作</th>
                                </tr>
                            </thead>
                            <tbody id="statistics-table-body" class="text-white">
                                ${this.renderStatisticsRows(records)}
                            </tbody>
                        </table>
                        ${records.length === 0 ? '<div class="text-center text-gray-500 py-8">暂无数据</div>' : ''}
                    </div>
                </div>
            `;

            document.body.appendChild(modal);

            // 关闭按钮
            modal.querySelector('#close-statistics-modal').addEventListener('click', () => {
                modal.remove();
            });

            // 点击背景关闭
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    modal.remove();
                }
            });

            // 新增记录按钮
            modal.querySelector('#add-record-btn').addEventListener('click', () => {
                this.showAddRecordForm(modal, month);
            });

            // 绑定编辑和删除事件
            this.bindStatisticsTableEvents(modal, month);

        } catch (e) {
            await modalDialog.alert('获取数据失败');
        }
    },

    /**
     * 渲染统计表格行
     * @param {Array} records - 记录数组
     * @returns {string} HTML字符串
     */
    renderStatisticsRows(records) {
        return records.map(record => `
            <tr class="border-b border-[#283039] hover:bg-[#283039]/50" data-record-id="${record.id}">
                <td class="py-2 px-2">
                    <input type="text" class="record-field bg-transparent border-none outline-none w-full text-sm" data-field="projectName" value="${this._escapeHtml(record.projectName || '')}" />
                </td>
                <td class="py-2 px-2 min-w-[90px]">
                    <select class="record-field bg-[#283039] text-white text-xs h-7 rounded px-2 border-none w-full" data-field="status">
                        <option value="pending" ${record.status === 'pending' ? 'selected' : ''}>进行中</option>
                        <option value="completed" ${record.status === 'completed' ? 'selected' : ''}>已完成</option>
                    </select>
                </td>
                <td class="py-2 px-2">
                    <input type="text" class="record-field bg-transparent border-none outline-none w-full text-sm" data-field="workload" value="${this._escapeHtml(record.workload || '')}" placeholder="-" />
                </td>
                <td class="py-2 px-2">
                    <input type="text" class="record-field bg-transparent border-none outline-none w-full text-sm" data-field="company" value="${this._escapeHtml(record.company || '')}" placeholder="-" />
                </td>
                <td class="py-2 px-2">
                    <input type="text" class="record-field bg-transparent border-none outline-none w-full text-sm" data-field="templateId" value="${this._escapeHtml(record.templateId || '')}" placeholder="-" />
                </td>
                <td class="py-2 px-2 text-gray-400 text-sm whitespace-nowrap">${record.date ? record.date.slice(0, 10) : '-'}</td>
                <td class="py-2 px-2 text-center">
                    <button class="delete-record-btn text-red-400 hover:text-red-300" data-record-id="${record.id}">
                        <span class="material-symbols-outlined text-[18px]">delete</span>
                    </button>
                </td>
            </tr>
        `).join('');
    },

    /**
     * 绑定统计表格事件
     * @param {HTMLElement} modal - 弹窗元素
     * @param {string} month - 月份
     */
    bindStatisticsTableEvents(modal, month) {
        const tbody = modal.querySelector('#statistics-table-body');
        if (!tbody) return;

        // 字段变化时自动保存
        tbody.querySelectorAll('.record-field').forEach(field => {
            field.addEventListener('change', async () => {
                const row = field.closest('tr');
                const recordId = row.dataset.recordId;
                const fieldName = field.dataset.field;
                const value = field.value;

                await this.updateStatisticsRecord(recordId, { [fieldName]: value });
            });
        });

        // 删除按钮
        tbody.querySelectorAll('.delete-record-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const recordId = btn.dataset.recordId;
                const confirmed = await modalDialog.confirm('确定要删除此记录吗？');
                if (confirmed) {
                    await this.deleteStatisticsRecordById(recordId);
                    btn.closest('tr').remove();
                    // 刷新主页统计
                    this.loadStatistics(month);
                }
            });
        });
    },

    /**
     * 显示新增记录表单
     * @param {HTMLElement} modal - 弹窗元素
     * @param {string} month - 月份
     */
    async showAddRecordForm(modal, month) {
        const form = document.createElement('div');
        form.className = 'statistics-record-form fixed inset-0 bg-black/50 flex items-center justify-center z-[110]';
        form.innerHTML = `
            <div class="bg-[#1c2127] rounded-xl shadow-2xl w-[400px] p-4">
                <h4 class="text-white font-medium mb-4">新增记录</h4>
                <div class="space-y-3">
                    <div>
                        <label class="text-gray-400 text-xs mb-1 block">任务名称</label>
                        <input type="text" id="new-record-name" class="w-full bg-[#283039] text-white text-sm h-9 rounded px-3 border-none focus:ring-1 focus:ring-primary outline-none" />
                    </div>
                    <div>
                        <label class="text-gray-400 text-xs mb-1 block">状态</label>
                        <select id="new-record-status" class="w-full bg-[#283039] text-white text-sm h-9 rounded px-3 border-none focus:ring-1 focus:ring-primary outline-none">
                            <option value="pending">进行中</option>
                            <option value="completed">已完成</option>
                        </select>
                    </div>
                    <div>
                        <label class="text-gray-400 text-xs mb-1 block">工作量</label>
                        <input type="text" id="new-record-workload" class="w-full bg-[#283039] text-white text-sm h-9 rounded px-3 border-none focus:ring-1 focus:ring-primary outline-none" />
                    </div>
                    <div>
                        <label class="text-gray-400 text-xs mb-1 block">公司名</label>
                        <input type="text" id="new-record-company" class="w-full bg-[#283039] text-white text-sm h-9 rounded px-3 border-none focus:ring-1 focus:ring-primary outline-none" />
                    </div>
                    <div>
                        <label class="text-gray-400 text-xs mb-1 block">模板编号</label>
                        <input type="text" id="new-record-template" class="w-full bg-[#283039] text-white text-sm h-9 rounded px-3 border-none focus:ring-1 focus:ring-primary outline-none" />
                    </div>
                </div>
                <div class="flex gap-2 mt-4">
                    <button id="cancel-new-record" class="flex-1 py-2 bg-[#283039] text-white rounded-lg hover:bg-[#3b4754]">取消</button>
                    <button id="save-new-record" class="flex-1 py-2 bg-primary text-white rounded-lg hover:bg-primary/90">保存</button>
                </div>
            </div>
        `;

        document.body.appendChild(form);

        // 取消按钮
        form.querySelector('#cancel-new-record').addEventListener('click', () => {
            form.remove();
        });

        // 保存按钮
        form.querySelector('#save-new-record').addEventListener('click', async () => {
            const name = form.querySelector('#new-record-name').value.trim();
            const status = form.querySelector('#new-record-status').value;
            const workload = form.querySelector('#new-record-workload').value.trim();
            const company = form.querySelector('#new-record-company').value.trim();
            const templateId = form.querySelector('#new-record-template').value.trim();

            if (!name) {
                await modalDialog.alert('请输入任务名称');
                return;
            }

            try {
                const response = await fetch('/api/statistics/record', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        projectId: 'manual_' + Date.now(),
                        projectName: name,
                        status,
                        workload,
                        company,
                        templateId
                    })
                });

                const result = await response.json();
                if (result.success) {
                    form.remove();
                    // 刷新表格
                    this.showStatisticsDetailModal();
                    // 刷新主页统计
                    this.loadStatistics(month);
                } else {
                    await modalDialog.alert('保存失败');
                }
            } catch (e) {
                await modalDialog.alert('保存失败');
            }
        });
    },

    /**
     * 更新统计记录
     * @param {string} recordId - 记录ID
     * @param {Object} data - 更新数据
     */
    async updateStatisticsRecord(recordId, data) {
        try {
            await fetch(`/api/statistics/record/${recordId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            });
        } catch (e) {
        }
    },

    /**
     * 根据ID删除统计记录
     * @param {string} recordId - 记录ID
     */
    async deleteStatisticsRecordById(recordId) {
        try {
            await fetch(`/api/statistics/record/${recordId}`, {
                method: 'DELETE'
            });
        } catch (e) {
        }
    },

    /**
     * 初始化统计数据
     */
    async initStatistics() {
        const monthInput = document.getElementById('statistics-month');
        const trigger = document.getElementById('statistics-month-trigger');
        const popover = document.getElementById('statistics-month-popover');
        const yearLabel = document.getElementById('statistics-month-year');
        const grid = document.getElementById('statistics-month-grid');
        const now = new Date();
        const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        if (monthInput && trigger && popover && yearLabel && grid) {
            monthInput.value = currentMonth;
            let displayYear = now.getFullYear();
            const close = () => {
                popover.hidden = true;
                trigger.setAttribute('aria-expanded', 'false');
            };
            const render = () => {
                const selected = monthInput.value;
                trigger.textContent = `${selected.slice(0, 4)}年${Number(selected.slice(5))}月`;
                yearLabel.textContent = `${displayYear}年`;
                grid.replaceChildren();
                for (let month = 1; month <= 12; month++) {
                    const button = document.createElement('button');
                    button.type = 'button';
                    button.textContent = `${month}月`;
                    const value = `${displayYear}-${String(month).padStart(2, '0')}`;
                    button.classList.toggle('selected', value === selected);
                    button.setAttribute('aria-pressed', String(value === selected));
                    button.addEventListener('click', () => {
                        monthInput.value = value;
                        render();
                        close();
                        trigger.focus();
                        this.loadStatistics(value);
                    });
                    grid.appendChild(button);
                }
            };
            render();
            trigger.addEventListener('click', () => {
                if (!popover.hidden) return close();
                displayYear = Number(monthInput.value.slice(0, 4));
                render();
                popover.hidden = false;
                trigger.setAttribute('aria-expanded', 'true');
            });
            popover.querySelectorAll('[data-year-step]').forEach(button => {
                button.addEventListener('click', () => {
                    displayYear += Number(button.dataset.yearStep);
                    render();
                });
            });
            document.addEventListener('pointerdown', event => {
                if (!popover.hidden && !event.target.closest('.statistics-month-picker')) close();
            }, { signal: this.homeAbortController?.signal });
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && !popover.hidden) {
                    close();
                    trigger.focus();
                }
            }, { signal: this.homeAbortController?.signal });
        }

        // 加载当前月统计
        this.loadStatistics(currentMonth);
    },

    /**
     * 加载统计数据
     * @param {string} month - 月份 (YYYY-MM格式)
     */
    async loadStatistics(month) {
        try {
            // 计算月份的开始和结束日期
            const [year, monthNum] = month.split('-').map(Number);
            const startDate = `${year}-${String(monthNum).padStart(2, '0')}-01`;

            // 计算下个月的第一天
            let endYear = year;
            let endMonth = monthNum + 1;
            if (endMonth > 12) {
                endMonth = 1;
                endYear++;
            }
            const endDate = `${endYear}-${String(endMonth).padStart(2, '0')}-01`;

            const response = await fetch(`/api/statistics?start_date=${startDate}&end_date=${endDate}`);
            const result = await response.json();

            if (result.success) {
                const { completed, pending, total } = result.data.summary;

                // 更新UI
                const totalEl = document.getElementById('total-tasks');
                const completedEl = document.getElementById('completed-tasks');
                const pendingEl = document.getElementById('pending-tasks');
                const completedProgress = document.getElementById('completed-progress');
                const pendingProgress = document.getElementById('pending-progress');

                if (totalEl) totalEl.textContent = total;
                if (completedEl) completedEl.textContent = completed;
                if (pendingEl) pendingEl.textContent = pending;

                const completedPercent = total > 0 ? (completed / total * 100) : 0;
                const pendingPercent = total > 0 ? (pending / total * 100) : 0;

                if (completedProgress) completedProgress.style.width = `${completedPercent}%`;
                if (pendingProgress) pendingProgress.style.width = `${pendingPercent}%`;
            }
        } catch (e) {
        }
    },

    /**
     * 检测后端服务状态
     */
    async checkBackendStatus() {
        const backendStatus = document.getElementById('backend-status');
        if (!backendStatus) return;

        try {
            const response = await fetch('/api/projects', {
                method: 'GET'
            });

            // 只要能收到响应（无论状态码），说明后端在运行
            if (response) {
                backendStatus.className = 'flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20';
                backendStatus.innerHTML = `
                    <div class="w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]"></div>
                    <span class="text-xs font-medium text-emerald-400">后端服务：运行中</span>
                `;
            }
        } catch (error) {
            // 网络错误，后端未运行
            backendStatus.className = 'flex items-center gap-2 px-3 py-1.5 rounded-full bg-red-500/10 border border-red-500/20';
            backendStatus.innerHTML = `
                <div class="w-2 h-2 rounded-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.5)]"></div>
                <span class="text-xs font-medium text-red-400">后端服务：未运行</span>
            `;
        }
    },

    /**
     * 添加统计记录
     * @param {string} projectId - 项目ID
     * @param {string} projectName - 项目名称
     * @param {string} status - 状态 ('completed' 或 'pending')
     */
    async addStatisticsRecord(projectId, projectName, status) {
        try {
            await fetch('/api/statistics/record', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ projectId, projectName, status })
            });
        } catch (e) {
        }
    },

    /**
     * 删除统计记录
     * @param {string} projectId - 项目ID
     */
    async deleteStatisticsRecord(projectId) {
        try {
            await fetch(`/api/statistics/by-project/${projectId}`, {
                method: 'DELETE'
            });
        } catch (e) {
        }
    }
};
