'use strict';

const AppProjectPersistence = {
    /**
     * 获取当前项目的管理器
     */
    getCurrentProjectManagers() {
        if (!this.currentProjectId) return null;
        return this.projectManagers.get(this.currentProjectId);
    },

    /**
     * 获取或创建项目的管理器
     */
    getOrCreateProjectManagers(projectId) {
        if (!projectId) return null;

        if (!this.projectManagers.has(projectId)) {
            this.projectManagers.set(projectId, {
                canvasManager: null,
                richTextManager: null
            });
        }

        return this.projectManagers.get(projectId);
    },

    /**
     * 初始化项目管理器
     */
    initProjectManager() {
        // 使用全局实例或创建新实例
        if (typeof ProjectManager !== 'undefined') {
            this.projectManager = typeof projectManager !== 'undefined' ? projectManager : new ProjectManager();
        }
    },

    /**
     * 初始化自动保存管理器
     * 需求: 11.1, 11.2
     */
    initAutoSaveManager() {
        if (typeof AutoSaveManager !== 'undefined') {
            this.autoSaveManager = getAutoSaveManager({
                interval: 60000, // 1分钟
                onSave: (projectId) => this.performSave(projectId),
                onStatusChange: (status, data) => this.onAutoSaveStatusChange(status, data)
            });

            // 设置自动保存成功回调，用于保存快照
            this.autoSaveManager.onAutoSaveSuccess((projectId) => {
                if (this.projectManager) {
                    this.projectManager.saveProjectSnapshot(projectId, 'auto');
                }
            });
        }
    },

    /**
     * 执行保存操作
     * 需求: 11.3, 11.4, 11.5, 11.6
     * @param {string} projectId - 项目ID
     * @returns {boolean} 是否保存成功
     */
    async performSave(projectId) {
        debugLogger.call('performSave', { projectId });
        debugLogger.step('开始保存项目');

        if (!projectId || !this.projectManager) {
            debugLogger.logError('保存失败：缺少必要参数', { projectId, hasProjectManager: !!this.projectManager });
            debugLogger.return('performSave', false);
            return false;
        }

        const project = this.projectManager.loadProject(projectId);
        if (!project) {
            debugLogger.logError('保存失败：项目不存在', { projectId });
            debugLogger.return('performSave', false);
            return false;
        }

        debugLogger.checkpoint('项目加载成功', { projectId, projectName: project.name });

        // 将旧项目的内嵌贴图迁移到 IndexedDB 后再写入项目记录。
        try {
            await this.richTextManager?.persistInlineImages();
        } catch (error) {
            debugLogger.logError('贴图保存失败', { message: error.message });
            return false;
        }

        // 收集所有数据
        debugLogger.step('收集项目数据');
        const saveData = this.collectProjectData();
        debugLogger.checkpoint('数据收集完成', {
            hasDrawingElements: !!saveData.drawingElements,
            drawingElementCount: saveData.drawingElements?.length || 0,
            hasDividerLines: !!saveData.dividerLines,
            dividerLineCount: saveData.dividerLines?.length || 0,
            hasTextBoxes: !!saveData.textBoxes,
            textBoxCount: saveData.textBoxes?.length || 0
        });

        const latest = this.projectManager.loadProject(projectId);
        if (!latest || latest.annotationRemoved || this.currentProjectId !== projectId) return false;
        Object.assign(latest, saveData);

        // 保存项目
        debugLogger.step('保存到存储');
        const success = this.projectManager.saveProject(latest);
        debugLogger.checkpoint('保存结果', { success });

        if (success) {
            debugLogger.logSave('项目保存成功', { projectId, projectName: project.name });
        } else {
            debugLogger.logError('项目保存失败', { projectId });
        }

        debugLogger.return('performSave', success);
        return success;
    },

    /**
     * 收集项目数据
     * 需求: 11.3, 11.4, 11.5, 11.6
     * @returns {Object} 项目数据
     */
    collectProjectData() {
        debugLogger.call('collectProjectData');
        const data = {};

        // 收集绘制元素 (需求: 11.3)
        if (this.canvasManager) {
            const elements = this.canvasManager.getAllElements();
            debugLogger.checkpoint('收集绘制元素', { elementCount: elements.length });
            data.drawingElements = typeof DataSerializer !== 'undefined'
                ? DataSerializer.serializeDrawingElements(elements)
                : elements;

            // 收集分割线 (需求: 11.4)
            const dividerLines = this.canvasManager.exportDividerLines();
            debugLogger.checkpoint('收集分割线', { dividerLineCount: dividerLines.length });
            data.dividerLines = typeof DataSerializer !== 'undefined'
                ? DataSerializer.serializeDividerLines(dividerLines)
                : dividerLines;
        }

        // 收集富文本内容 (需求: 11.5)
        if (this.richTextManager) {
            const textBoxes = this.richTextManager.exportTextBoxes();
            debugLogger.checkpoint('收集文本框', { textBoxCount: textBoxes.length });
            data.textBoxes = typeof DataSerializer !== 'undefined'
                ? DataSerializer.serializeTextBoxes(textBoxes)
                : textBoxes;
        }

        // 图像数据已在上传时保存 (需求: 11.6)

        debugLogger.return('collectProjectData', data);
        return data;
    },

    /**
     * 自动保存状态变化回调
     * @param {string} status - 状态
     * @param {Object} data - 状态数据
     */
    onAutoSaveStatusChange(status, data) {
        this.updateSaveStatusDisplay(status);
    },

    /**
     * 更新保存状态显示
     * @param {string} status - 状态
     */
    updateSaveStatusDisplay(status) {
        const saveStatus = document.getElementById('save-status');
        if (!saveStatus) return;

        switch (status) {
            case 'saving':
                saveStatus.textContent = '保存中...';
                saveStatus.className = 'text-xs text-yellow-500';
                break;
            case 'saved':
                const now = new Date();
                const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
                saveStatus.textContent = `已保存 ${timeStr}`;
                saveStatus.className = 'text-xs text-green-500';
                break;
            case 'unsaved':
                saveStatus.textContent = '未保存';
                saveStatus.className = 'text-xs text-[#586472]';
                break;
            case 'error':
                saveStatus.textContent = '保存失败';
                saveStatus.className = 'text-xs text-red-500';
                break;
            case 'disabled':
                saveStatus.textContent = '自动保存已关闭';
                saveStatus.className = 'text-xs text-[#586472]';
                break;
            default:
                saveStatus.textContent = '未保存';
                saveStatus.className = 'text-xs text-[#586472]';
        }
    },

    /**
     * 恢复保存状态显示（根据 AutoSaveManager 的实际状态）
     */
    restoreSaveStatus() {
        const saveStatus = document.getElementById('save-status');
        if (!saveStatus) return;

        if (this.autoSaveManager) {
            // 根据 AutoSaveManager 的实际状态恢复显示
            if (this.autoSaveManager.hasUnsavedChanges()) {
                this.updateSaveStatusDisplay('unsaved');
            } else {
                const lastSaveTime = this.autoSaveManager.getLastSaveTime();
                if (lastSaveTime) {
                    // 显示上次保存时间
                    const timeStr = `${String(lastSaveTime.getHours()).padStart(2, '0')}:${String(lastSaveTime.getMinutes()).padStart(2, '0')}`;
                    saveStatus.textContent = `已保存 ${timeStr}`;
                    saveStatus.className = 'text-xs text-green-500';
                } else {
                    // 没有保存记录，显示未保存
                    this.updateSaveStatusDisplay('unsaved');
                }
            }
        } else {
            this.updateSaveStatusDisplay('unsaved');
        }
    },

    /**
     * 标记数据已变化（触发自动保存）
     */
    markDataDirty() {
        if (this.autoSaveManager) {
            this.autoSaveManager.markDirty();
        }
    },

    /**
     * 初始化保存按钮
     * 需求: 11.2 - 点击保存按钮立即保存
     */
    initSaveButton() {
        const saveBtn = document.getElementById('save-btn');
        if (!saveBtn) return;

        saveBtn.addEventListener('click', () => {
            this.handleManualSave();
        });
    },

    /**
     * 初始化历史记录按钮
     */
    initHistoryButton() {
        const historyBtn = document.getElementById('history-btn');
        if (!historyBtn) return;

        historyBtn.addEventListener('click', () => {
            this.showHistoryModal();
        });
    },

    /**
     * 显示历史记录弹窗
     */
    showHistoryModal(deep = null) {
        const projectId = deep?.project.id || this.currentProjectId;
        if (!projectId || !this.projectManager) {
            modalDialog.alert('请先选择一个项目');
            return;
        }

        const history = this.projectManager.getProjectHistory(projectId);

        // 创建弹窗
        const modal = document.createElement('div');
        modal.className = 'history-modal fixed inset-0 flex items-center justify-center z-[100]';
        modal.innerHTML = `
            <div class="history-dialog rounded-xl shadow-2xl w-[500px] max-h-[70vh] flex flex-col">
                <div class="history-dialog-header flex items-center justify-between p-4 border-b">
                    <h3 class="font-medium">${deep ? '深绘历史记录' : '保存历史记录'}</h3>
                    <button id="close-history-modal" class="history-close" aria-label="关闭历史记录">
                        <span class="material-symbols-outlined">close</span>
                    </button>
                </div>
                <div id="history-list-container" class="flex-1 overflow-y-auto p-4">
                    ${this._renderHistoryList(history)}
                </div>
                ${history.length > 0 ? `
                    <div class="history-dialog-footer p-4 border-t">
                        <button id="clear-history-btn" class="history-danger w-full py-2 text-sm transition-colors">
                            清除所有历史记录
                        </button>
                    </div>
                ` : ''}
            </div>
        `;

        document.body.appendChild(modal);

        // 关闭按钮
        modal.querySelector('#close-history-modal').addEventListener('click', () => {
            modal.remove();
        });

        // 点击背景关闭
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.remove();
            }
        });

        // 绑定列表事件
        this._bindHistoryListEvents(modal, projectId, deep);

        // 清除历史记录按钮
        const clearBtn = modal.querySelector('#clear-history-btn');
        if (clearBtn) {
            clearBtn.addEventListener('click', async () => {
                const confirmed = await modalDialog.confirm('确定要清除所有历史记录吗？此操作不可恢复。');
                if (confirmed) {
                    this.projectManager.clearProjectHistory(projectId);
                    modal.remove();
                    this.showSaveNotification('success', '历史记录已清除');
                }
            });
        }
    },

    /**
     * 渲染历史记录列表
     * @param {Array} history - 历史记录数组
     * @returns {string} HTML字符串
     * @private
     */
    _renderHistoryList(history) {
        if (history.length === 0) {
            return `
                <div class="history-empty text-center py-8">
                    <span class="material-symbols-outlined text-[48px] mb-2">history</span>
                    <p>暂无保存记录</p>
                    <p class="text-xs mt-1">点击保存按钮后会自动记录</p>
                </div>
            `;
        }

        return `
            <div class="space-y-2">
                ${history.map(item => {
            const date = new Date(item.timestamp);
            const timeStr = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`;
            const typeLabel = item.saveType === 'manual' ? '手动保存' : '自动保存';
            const typeClass = item.saveType === 'manual' ? 'history-type-manual' : 'history-type-auto';

            return `
                        <div class="history-item flex items-center justify-between p-3 rounded-lg transition-colors group" data-snapshot-id="${item.id}">
                            <div class="flex items-center gap-3">
                                <span class="history-muted material-symbols-outlined">schedule</span>
                                <div>
                                    <div class="history-time text-sm">${timeStr}</div>
                                    <span class="text-xs px-2 py-0.5 rounded ${typeClass}">${typeLabel}</span>
                                </div>
                            </div>
                            <div class="history-item-actions flex items-center gap-2 transition-all">
                                <button class="restore-btn px-2 py-1 text-xs" data-snapshot-id="${item.id}" title="恢复此记录">
                                    <span class="material-symbols-outlined text-[18px]">restore</span>
                                </button>
                                <button class="delete-snapshot-btn history-danger px-2 py-1 text-xs" data-snapshot-id="${item.id}" title="删除此记录">
                                    <span class="material-symbols-outlined text-[18px]">delete</span>
                                </button>
                            </div>
                        </div>
                    `;
        }).join('')}
            </div>
        `;
    },

    /**
     * 绑定历史记录列表事件
     * @param {HTMLElement} modal - 弹窗元素
     * @private
     */
    _bindHistoryListEvents(modal, projectId = this.currentProjectId, deep = null) {
        const container = modal.querySelector('#history-list-container');
        if (!container) return;

        // 恢复按钮
        container.querySelectorAll('.restore-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const snapshotId = btn.dataset.snapshotId;
                const confirmed = await modalDialog.confirm(deep
                    ? '恢复这个历史版本？当前画布会被替换，本次恢复可以撤销。'
                    : '确定要恢复到此时间点吗？当前未保存的更改将会丢失。');
                if (confirmed) {
                    if (deep) {
                        try {
                            if (!await deep.restoreHistory(snapshotId)) throw new Error('无法读取或保存历史版本');
                        } catch (error) {
                            modalDialog.alert(error.message);
                            return;
                        }
                    } else {
                        this.restoreFromSnapshot(snapshotId);
                    }
                    modal.remove();
                }
            });
        });

        // 删除按钮
        container.querySelectorAll('.delete-snapshot-btn').forEach(btn => {
            btn.addEventListener('click', async () => {
                const snapshotId = btn.dataset.snapshotId;
                const confirmed = await modalDialog.confirm('确定要删除此记录吗？');
                if (confirmed) {
                    this.projectManager.deleteProjectSnapshot(projectId, snapshotId);
                    // 重新渲染列表
                    const history = this.projectManager.getProjectHistory(projectId);
                    container.innerHTML = this._renderHistoryList(history);
                    this._bindHistoryListEvents(modal, projectId, deep);

                    // 如果没有记录了，隐藏清除按钮
                    if (history.length === 0) {
                        const clearBtn = modal.querySelector('#clear-history-btn');
                        if (clearBtn) {
                            clearBtn.parentElement.remove();
                        }
                    }
                }
            });
        });
    },

    /**
     * 从快照恢复项目
     * @param {string} snapshotId - 快照ID
     */
    restoreFromSnapshot(snapshotId) {
        if (!this.currentProjectId || !this.projectManager) return;

        const restoredData = this.projectManager.restoreProjectSnapshot(this.currentProjectId, snapshotId);
        if (!restoredData) {
            this.showSaveNotification('error', '恢复失败');
            return;
        }

        // 重新加载绘制元素
        if (this.canvasManager) {
            this.canvasManager.loadElements(restoredData.drawingElements || []);
            this.canvasManager.loadDividerLines(restoredData.dividerLines || []);
        }

        // 重新加载文本框
        if (this.richTextManager) {
            this.richTextManager.loadTextBoxes(restoredData.textBoxes || []);
        }

        // 更新保存状态
        this.updateSaveStatusDisplay('saved');
        this.showSaveNotification('success', '已恢复到所选时间点');
    },

    /**
     * 处理手动保存
     * 需求: 11.2
     */
    async handleManualSave() {
        if (!this.currentProjectId) {
            this.showSaveNotification('error', '无法保存：未选择项目');
            return;
        }

        const projectName = document.getElementById('project-name')?.value || '未命名项目';

        // 使用AutoSaveManager进行保存
        if (this.autoSaveManager) {
            const success = await this.autoSaveManager.manualSave();
            if (success) {
                // 保存快照到历史记录
                if (this.projectManager) {
                    this.projectManager.saveProjectSnapshot(this.currentProjectId, 'manual');
                }
                this.showSaveNotification('success', '已保存');
                // 添加进行中统计记录
                this.addStatisticsRecord(this.currentProjectId, projectName, 'pending');
            } else {
                this.showSaveNotification('error', '保存失败');
            }
        } else {
            // 回退到直接保存
            const success = await this.performSave(this.currentProjectId);
            if (success) {
                // 保存快照到历史记录
                if (this.projectManager) {
                    this.projectManager.saveProjectSnapshot(this.currentProjectId, 'manual');
                }
                this.showSaveNotification('success', '已保存');
                this.updateSaveStatusDisplay('saved');
                // 添加进行中统计记录
                this.addStatisticsRecord(this.currentProjectId, projectName, 'pending');
            } else {
                this.showSaveNotification('error', '保存失败');
                this.updateSaveStatusDisplay('error');
            }
        }
    },

    /**
     * 显示保存通知
     * @param {string} type - 通知类型 ('success', 'error')
     * @param {string} message - 通知消息
     */
    showSaveNotification(type, message) {
        this.showExportNotification(type, message, null, {channel:'save'});
    },

    /**
     * 初始化删除按钮
     */
    initDeleteButton() {
        const deleteBtn = document.getElementById('delete-btn');
        if (!deleteBtn) return;

        deleteBtn.addEventListener('click', async () => {
            if (!this.currentProjectId) return;

            const confirmed = await modalDialog.confirm('确定要删除此任务吗？此操作不可撤销。');
            if (confirmed) {
                // 删除统计记录
                this.deleteStatisticsRecord(this.currentProjectId);

                const success = this.deleteProject(this.currentProjectId);
                if (success) {
                    // 导航回主页
                    this.router.navigate('home');
                }
            }
        });
    },

    /**
     * 初始化完成按钮
     */
    initCompleteButton() {
        const completeBtn = document.getElementById('complete-btn');
        if (!completeBtn) return;

        completeBtn.addEventListener('click', () => this.showTaskCompletion(this.currentProjectId));
    },

    showTaskCompletion(id) {
        const task = this.projectManager.loadProject(id);
        if (!task || document.getElementById('task-completion-title')) return;
        const overlay = document.createElement('div');
        overlay.className = 'workspace-form-overlay';
        overlay.innerHTML = WorkspaceForm.dialog('task-completion-title', '更新制版状态', `
            <div class="task-completion-delete">
                <label><input type="checkbox" name="removePage" aria-describedby="task-completion-delete-hint"><span>并删除标注页</span></label>
                <p id="task-completion-delete-hint">删除后将移除标注页及其历史记录，制版资料和看板任务会保留。</p>
            </div>
            <fieldset class="workspace-form-grid task-completion-options" aria-label="制版状态">
                <label class="task-completion-card">
                    <input type="radio" name="taskStatus" value="completed" checked>
                    <span class="material-symbols-outlined" aria-hidden="true">task_alt</span>
                    <span>标记为制版完成</span>
                </label>
                <label class="task-completion-card">
                    <input type="radio" name="taskStatus" value="active">
                    <span class="material-symbols-outlined" aria-hidden="true">pending</span>
                    <span>标记为制版中</span>
                </label>
            </fieldset><p role="alert" class="workspace-form-error"></p>`,
            '<button type="button" data-close>取消</button><button type="submit">确认</button>');
        overlay.querySelector('[role="dialog"]').classList.add('workspace-create-dialog', 'task-completion-dialog');
        const close = () => overlay.remove();
        overlay.addEventListener('click', event => {
            if (event.target === overlay || event.target.closest('[data-close]')) close();
        });
        overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
        overlay.querySelector('form').addEventListener('submit', async event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const removePage = data.has('removePage');
            const error = overlay.querySelector('[role=alert]');
            if (removePage && (ImageUploader.activeProjects.has(id) || DeepCanvasManager.imports.has(id))) {
                error.textContent = '图片仍在导入，请在导入完成后删除标注页';
                return;
            }
            const deep = this.deepCanvasManager?.project.id === id ? this.deepCanvasManager : null;
            const changes = {taskStatus: data.get('taskStatus')};
            if (removePage) Object.assign(changes, {
                annotationRemoved: true, drawingElements: [], dividerLines: [], textBoxes: [],
                insertedImageBoxes: [], imageRegions: [], imageData: null, imageOnServer: false,
                imageInIndexedDB: false, deepSceneSaved: false
            });
            if (!BusinessProjects.updateTask(this, id, changes)) {
                error.textContent = '任务保存失败，请检查数据目录';
                return;
            }
            if (removePage) {
                close();
                if (deep) deep.deleted = true;
                this.autoSaveManager?.stop();
                this.imageCache.delete(id);
                this.projectManager.clearProjectHistory(id);
                this.router.navigate('business-board', {tab: 'tasks'});
                await Promise.allSettled([
                    (deep?.writeQueue || Promise.resolve()).then(() => this.projectManager.deleteDeepScene(id)),
                    this.projectManager._deleteImageFromIndexedDB(id),
                    ...(task.imageOnServer ? [fetch(`/api/projects/${encodeURIComponent(id)}/image`, {method: 'DELETE'})] : [])
                ]);
            }
            close();
            this.showSaveNotification('success', '已更新制版状态');
        });
        document.body.append(overlay);
        overlay.querySelector('[name=taskStatus]').focus();
    },

    /**
     * 创建新项目
     * 需求: 3.1, 3.2
     */
    showCreateProjectDialog() {
        document.getElementById('create-project-dialog')?.remove();
        const overlay = document.createElement('div');
        overlay.id = 'create-project-dialog';
        overlay.className = 'create-project-overlay';
        overlay.innerHTML = `
            <div class="create-project-panel" role="dialog" aria-modal="true" aria-labelledby="create-project-title">
                <div class="create-project-heading"><h2 id="create-project-title">选择任务</h2><button type="button" class="create-project-close" aria-label="关闭">×</button></div>
                <div class="create-project-options">
                    <button type="button" data-create-mode="pim" class="create-mode-card"><span class="material-symbols-outlined">view_sidebar</span><strong>PIM</strong></button>
                    <button type="button" data-create-mode="deep" class="create-mode-card"><span class="material-symbols-outlined">dashboard_customize</span><strong>深绘</strong></button>
                </div>
            </div>`;
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
        const onKey = event => { if (event.key === 'Escape') close(); };
        overlay.addEventListener('click', event => { if (event.target === overlay || event.target.closest('.create-project-close')) close(); });
        overlay.querySelectorAll('[data-create-mode]').forEach(button => button.addEventListener('click', () => {
            const mode = button.dataset.createMode;
            close();
            this.createNewProject(mode);
        }));
        document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey);
        overlay.querySelector('[data-create-mode="pim"]')?.focus();
    },

    async initDeepCanvasPage(params) {
        if (this.pendingDeepSave) await this.pendingDeepSave;
        const project = this.projectManager?.loadProject(params?.id);
        if (!project || !document.getElementById('deep-canvas')) return;
        this.deepCanvasManager = new DeepCanvasManager(this, project);
        await this.deepCanvasManager.init();
    },

    createNewProject(mode = 'pim', businessProjectId = null) {
        const date = new Date();
        const projectName = `制版${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        let project;

        if (this.projectManager) {
            // 使用ProjectManager创建项目
            project = this.projectManager.createProject(projectName, mode);
        } else {
            // 回退到直接操作LocalStorage
            const projectId = 'project_' + Date.now();
            const now = new Date().toISOString();

            project = {
                id: projectId,
                name: projectName,
                mode,
                createdAt: now,
                updatedAt: now
            };

            // 保存到LocalStorage
            const projectsData = (globalThis.AnnoRecords || localStorage).getItem('projects');
            let projects = {};
            if (projectsData) {
                try {
                    projects = JSON.parse(projectsData);
                } catch (e) {
                }
            }
            projects[project.id] = project;
            (globalThis.AnnoRecords || localStorage).setItem('projects', JSON.stringify(projects));
        }

        if (businessProjectId && project) {
            project.businessProjectId = businessProjectId;
            project.taskStatus = 'active';
            if (!this.projectManager?.saveProject(project)) {
                this.showSaveNotification('error', '任务创建失败，请检查浏览器存储空间');
                return null;
            }
        }

        // 更新侧边栏 - 立即显示新项目
        if (this.sidebar) {
            this.sidebar.addProject({
                id: project.id,
                name: project.name,
                mode: project.mode || 'pim',
                updatedAt: project.updatedAt
            });
        }

        // 导航到标注页面
        this.router.navigate('annotation', { id: project.id, name: project.name });

        return project;
    },

    /**
     * 删除项目
     * @param {string} projectId - 项目ID
     */
    deleteProject(projectId) {
        if (!projectId) return false;

        let success = false;

        if (this.projectManager) {
            success = this.projectManager.deleteProject(projectId);
        } else {
            // 回退到直接操作LocalStorage
            const projectsData = (globalThis.AnnoRecords || localStorage).getItem('projects');
            if (projectsData) {
                try {
                    const projects = JSON.parse(projectsData);
                    if (projects[projectId]) {
                        delete projects[projectId];
                        (globalThis.AnnoRecords || localStorage).setItem('projects', JSON.stringify(projects));
                        success = true;
                    }
                } catch (e) {
                }
            }
        }

        if (success && this.sidebar) {
            this.sidebar.removeProject(projectId);
        }

        return success;
    },

    /**
     * 保存当前项目
     */
    saveCurrentProject(data) {
        if (!this.currentProjectId || !this.projectManager) return false;

        const project = this.projectManager.loadProject(this.currentProjectId);
        if (!project) return false;

        // 合并更新数据
        Object.assign(project, data);

        return this.projectManager.saveProject(project);
    }
};
