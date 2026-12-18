'use strict';

const AppSettings = {
    /**
     * 初始化设置页面
     */
    initSettingsPage() {
        debugLogger.call('initSettingsPage');
        debugLogger.step('开始初始化设置页面');

        // 等待 DOM 渲染完成后再初始化
        setTimeout(() => {
            debugLogger.step('DOM渲染完成，开始初始化各项设置');

            // 设置页面特定初始化逻辑
            ThemeManager.initSettings();

            // 初始化自动保存开关
            debugLogger.step('初始化自动保存开关');
            this.initAutoSaveToggle();

            // 初始化热键设置
            debugLogger.step('初始化热键设置');
            this.initHotkeySettings();

            // 初始化调试模式开关
            debugLogger.step('初始化调试模式开关');
            this.initDebugModeToggle();

            // 初始化图片质量滑块
            debugLogger.step('初始化图片质量滑块');
            this.initImageQualitySlider();
            this.initPimTemplateSetting();
            this.initRuntimeSettings();
            this.initStorageSettings();

            debugLogger.checkpoint('设置页面初始化完成');
            debugLogger.return('initSettingsPage');
        }, 0);
    },

    initStorageSettings() {
        const list = document.querySelector('[data-storage-list]');
        if (!list) return;
        const total = document.querySelector('[data-storage-total]');
        const refresh = document.querySelector('[data-storage-refresh]');
        const format = bytes => {
            const units = ['B','KB','MB','GB','TB'];
            const index = Math.min(units.length-1, bytes ? Math.floor(Math.log(bytes)/Math.log(1024)) : 0);
            return `${(bytes/1024**index).toLocaleString('zh-CN',{maximumFractionDigits:index?1:0})} ${units[index]}`;
        };
        const load = async () => {
            refresh.disabled = true;
            try {
                const response = await fetch('/api/runtime/storage',{cache:'no-store'});
                if (!response.ok) throw new Error('无法读取存储占用');
                const result = await response.json();
                if (!list.isConnected) return;
                total.textContent = `本地数据共 ${format(result.total)}`;
                list.replaceChildren();
                const details = document.createElement('details');
                const summary = document.createElement('summary');
                const remaining = result.items.length - 3;
                summary.textContent = `展开其余 ${remaining} 项`;
                details.ontoggle = () => {
                    summary.textContent = details.open ? '收起' : `展开其余 ${remaining} 项`;
                };
                details.append(summary);
                const items = result.items.sort((a, b) => b.bytes - a.bytes);
                for (const [index, item] of items.entries()) {
                    const row = document.createElement('div');
                    row.className = 'settings-storage-row';
                    const label = document.createElement('span');
                    label.textContent = item.label;
                    const bar = document.createElement('progress');
                    bar.max = Math.max(1,result.total);
                    bar.value = item.bytes;
                    bar.setAttribute('aria-label',item.label);
                    const size = document.createElement('span');
                    size.textContent = format(item.bytes);
                    row.append(label, bar, size);
                    (index < 3 ? list : details).append(row);
                }
                if (remaining > 0) list.append(details);
            } catch(error) { total.textContent = error.message; }
            finally { refresh.disabled = false; }
        };
        refresh.onclick = load;
        void load();
    },

    initRuntimeSettings() {
        const logContent = document.getElementById('runtime-log-content');
        const refreshButton = document.getElementById('runtime-log-refresh');
        if (!logContent || !refreshButton) return;

        const refreshLog = async () => {
            refreshButton.disabled = true;
            try {
                const response = await fetch('/api/runtime/log');
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const result = await response.json();
                if (logContent.isConnected) {
                    logContent.textContent = result.available
                        ? (result.lines.join('\n') || '本次启动还没有运行日志')
                        : '当前服务没有可读取的运行日志';
                }
            } catch (error) {
                if (logContent.isConnected) logContent.textContent = `读取失败：${error.message}。请检查本地服务`;
            } finally {
                if (refreshButton.isConnected) refreshButton.disabled = false;
            }
        };
        refreshButton.addEventListener('click', refreshLog);
        void refreshLog();
    },

    /**
     * 初始化热键设置
     */
    initHotkeySettings() {
        const editHotkeysBtn = document.getElementById('edit-hotkeys-btn');
        if (!editHotkeysBtn) return;

        editHotkeysBtn.addEventListener('click', () => {
            this.showHotkeySettingsModal();
        });
    },

    /**
     * 初始化自动保存开关
     * 需求: 11.1, 11.7
     */
    initAutoSaveToggle() {
        const toggle = document.getElementById('auto-save-toggle');
        if (!toggle) return;

        // 从AutoSaveManager加载设置
        if (this.autoSaveManager) {
            toggle.checked = this.autoSaveManager.isAutoSaveEnabled();
        } else {
            // 回退到直接读取LocalStorage
            toggle.checked = (globalThis.AnnoRecords || localStorage).getItem('autoSave') === 'true';
        }

        toggle.addEventListener('change', () => {
            if (this.autoSaveManager) {
                if (toggle.checked) {
                    this.autoSaveManager.enable();
                } else {
                    this.autoSaveManager.disable();
                }
            } else {
                (globalThis.AnnoRecords || localStorage).setItem('autoSave', toggle.checked);
            }
        });
    },

    /**
     * 初始化调试模式开关
     */
    initDebugModeToggle() {
        debugLogger.call('initDebugModeToggle');
        debugLogger.step('查找调试模式相关DOM元素');

        const toggle = document.getElementById('debug-mode-toggle');
        const debugActions = document.getElementById('debug-actions');
        const exportBtn = document.getElementById('export-debug-log-btn');
        const statsBtn = document.getElementById('view-debug-stats-btn');
        const clearBtn = document.getElementById('clear-debug-log-btn');

        debugLogger.checkpoint('DOM元素查找结果', {
            hasToggle: !!toggle,
            hasDebugActions: !!debugActions,
            hasExportBtn: !!exportBtn,
            hasStatsBtn: !!statsBtn,
            hasClearBtn: !!clearBtn
        });

        if (!toggle) {
            debugLogger.logError('调试模式开关元素未找到', {
                toggleId: 'debug-mode-toggle',
                pageContent: document.getElementById('page-container')?.innerHTML?.substring(0, 200)
            });
            debugLogger.return('initDebugModeToggle', false);
            return;
        }

        // 加载当前设置
        const isDebugMode = (globalThis.AnnoRecords || localStorage).getItem('debugMode') === 'true';
        toggle.checked = isDebugMode;

        debugLogger.checkpoint('调试模式状态', {
            isDebugMode,
            toggleChecked: toggle.checked
        });

        // 显示/隐藏调试操作按钮
        if (debugActions) {
            if (isDebugMode) {
                debugActions.classList.remove('hidden');
                debugActions.classList.add('flex', 'flex-col', 'sm:flex-row');
                debugLogger.step('显示调试操作按钮');
            } else {
                debugActions.classList.add('hidden');
                debugActions.classList.remove('flex', 'flex-col', 'sm:flex-row');
                debugLogger.step('隐藏调试操作按钮');
            }
        }

        // 切换调试模式
        toggle.addEventListener('change', async () => {
            const enabled = toggle.checked;
            debugLogger.logAction('切换调试模式', { enabled });

            if (enabled) {
                (globalThis.AnnoRecords || localStorage).setItem('debugMode', 'true');
                if (debugActions) {
                    debugActions.classList.remove('hidden');
                    debugActions.classList.add('flex', 'flex-col', 'sm:flex-row');
                }

                // 提示需要刷新
                const confirmed = await modalDialog.confirm(
                    '调试模式已启用，需要刷新页面才能生效。是否立即刷新？',
                    '刷新页面',
                    '稍后刷新'
                );

                if (confirmed) {
                    location.reload();
                }
            } else {
                (globalThis.AnnoRecords || localStorage).removeItem('debugMode');
                if (debugActions) {
                    debugActions.classList.add('hidden');
                    debugActions.classList.remove('flex', 'flex-col', 'sm:flex-row');
                }

                // 提示需要刷新
                const confirmed = await modalDialog.confirm(
                    '调试模式已关闭，需要刷新页面才能生效。是否立即刷新？',
                    '刷新页面',
                    '稍后刷新'
                );

                if (confirmed) {
                    location.reload();
                }
            }
        });

        // 导出调试日志
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                debugLogger.logAction('导出调试日志');
                if (window.debugLogger) {
                    debugLogger.export();
                    this.showSaveNotification('success', '调试日志已导出');
                } else {
                    this.showSaveNotification('error', '调试模式未启用，请刷新页面');
                }
            });
        }

        // 查看统计
        if (statsBtn) {
            statsBtn.addEventListener('click', () => {
                debugLogger.logAction('查看调试统计');
                if (window.debugLogger) {
                    debugLogger.getStats();
                    this.showSaveNotification('success', '统计信息已输出到控制台（按F12查看）');
                } else {
                    this.showSaveNotification('error', '调试模式未启用，请刷新页面');
                }
            });
        }

        // 清空日志
        if (clearBtn) {
            clearBtn.addEventListener('click', async () => {
                if (window.debugLogger) {
                    const confirmed = await modalDialog.confirm('确定要清空所有调试日志吗？');
                    if (confirmed) {
                        debugLogger.clear();
                        this.showSaveNotification('success', '调试日志已清空');
                    }
                } else {
                    this.showSaveNotification('error', '调试模式未启用，请刷新页面');
                }
            });
        }
    },

    /**
     * 初始化图片质量滑块
     */
    async initPimTemplateSetting() {
        const input = document.getElementById('pim-template-input');
        const status = document.getElementById('pim-template-status');
        const uploadLabel = document.getElementById('pim-template-upload-label');
        if (!input || !status || !uploadLabel) return;
        try {
            const response = await fetch('/api/export/template');
            if (!response.ok) throw new Error('无法读取模板状态');
            const data = await response.json();
            if (status.isConnected) {
                status.textContent = data.uploaded ? '已上传' : '未上传模板，PIM 导出前请先上传 .docx 文件';
                uploadLabel.textContent = data.uploaded ? '重新上传' : '上传模板';
            }
        } catch (error) {
            if (status.isConnected) status.textContent = '无法读取模板状态，请检查服务连接';
        }
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            if (!file) return;
            if (!file.name.toLowerCase().endsWith('.docx')) {
                status.textContent = '请选择 .docx 模板文件';
                input.value = '';
                return;
            }
            const form = new FormData();
            form.append('file', file);
            status.textContent = '正在上传模板…';
            try {
                const response = await fetch('/api/export/template', { method: 'POST', body: form });
                const result = await response.json();
                if (!response.ok) throw new Error(result.message || '上传失败');
                status.textContent = '已上传';
                uploadLabel.textContent = '重新上传';
            } catch (error) {
                status.textContent = error.message || '上传失败，请重新选择文件';
            } finally {
                input.value = '';
            }
        });
    },

    initImageQualitySlider() {
        const slider = document.getElementById('image-quality-slider');
        const valueDisplay = document.getElementById('image-quality-value');

        if (!slider || !valueDisplay) {
            return;
        }

        // 加载保存的设置，默认85%
        const savedQuality = (globalThis.AnnoRecords || localStorage).getItem('imageQuality') || '85';
        slider.value = savedQuality;
        valueDisplay.textContent = `${savedQuality}%`;

        // 监听滑块变化
        slider.addEventListener('input', (e) => {
            const value = e.target.value;
            valueDisplay.textContent = `${value}%`;
            (globalThis.AnnoRecords || localStorage).setItem('imageQuality', value);
        });
    }
};
