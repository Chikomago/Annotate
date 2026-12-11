'use strict';

const AppAnnotationText = {
    /**
     * 初始化富文本管理器
     * 需求: 7.1, 7.2, 7.3, 7.4, 7.5, 7.7
     */
    initRichTextManager() {
        const richTextContainer = document.getElementById('rich-text-container');
        if (!richTextContainer) return;

        // 检查 RichTextManager 是否已定义
        if (typeof RichTextManager === 'undefined') {
            return;
        }

        // 获取或创建当前项目的管理器
        const managers = this.getOrCreateProjectManagers(this.currentProjectId);
        if (!managers) return;

        // 如果当前项目已有 RichTextManager，重新绑定容器
        if (managers.richTextManager) {
            debugLogger.step('重新绑定RichTextManager容器');
            debugLogger.checkpoint('绑定前状态', {
                projectId: this.currentProjectId,
                textBoxCount: managers.richTextManager.textBoxes.size,
                textBoxes: Array.from(managers.richTextManager.textBoxes.entries()).map(([id, tb]) => ({
                    id,
                    regionId: tb.regionId,
                    height: tb.height
                }))
            });

            managers.richTextManager.rebindContainer(richTextContainer);

            debugLogger.checkpoint('绑定后状态', {
                textBoxCount: managers.richTextManager.textBoxes.size
            });

            // 重新同步区域高度（从 CanvasManager 获取最新的区域信息）
            // 使用 skipSave=true 防止在图像加载前保存错误的高度
            if (this.canvasManager) {
                const regions = this.canvasManager.getImageRegions();
                debugLogger.step('重新绑定后同步区域（skipSave=true）');
                debugLogger.checkpoint('区域数据（临时同步）', {
                    regionCount: regions.length,
                    imageHeight: this.canvasManager.getImageHeight()
                });
                managers.richTextManager.syncWithRegions(regions, true); // skipSave=true
            }

            // 重新初始化滚动同步（因为容器被重新绑定）
            this.initScrollSync();
            return;
        }

        // 创建新的 RichTextManager 实例
        managers.richTextManager = new RichTextManager(richTextContainer);

        // 初始化时设置为加载状态，防止触发保存
        managers.richTextManager.isLoading = true;

        // 设置内容变化回调
        this.richTextManager.onContentChange((textBoxes) => {
            // 标记数据已变化（不自动保存，等待手动保存或自动保存定时器）
            this.markDataDirty();

            // 保存到当前项目
            if (this.currentProjectId && this.projectManager) {
                const project = this.projectManager.loadProject(this.currentProjectId);
                if (project) {
                    project.textBoxes = textBoxes;
                    this.projectManager.saveProject(project);
                }
            }
        });

        // 如果已有分割线数据，同步文本框
        if (this.canvasManager) {
            const regions = this.canvasManager.getImageRegions();
            this.richTextManager.syncWithRegions(regions);
        }

        // 加载已保存的文本框数据
        this.loadSavedTextBoxes();

        // 初始化滚动同步
        this.initScrollSync();
    },

    /**
     * 初始化图像和文本区域的滚动同步
     */
    initScrollSync() {
        const canvasContainer = document.getElementById('canvas-container');
        const richTextContainer = document.getElementById('rich-text-container');

        if (!canvasContainer || !richTextContainer) return;

        // 移除旧的事件监听器（如果存在）
        if (this._scrollSyncHandlers) {
            this._scrollSyncHandlers.cancel?.();
            if (this._scrollSyncHandlers.canvasContainer && this._scrollSyncHandlers.canvasHandler) {
                this._scrollSyncHandlers.canvasContainer.removeEventListener('scroll', this._scrollSyncHandlers.canvasHandler);
            }
            if (this._scrollSyncHandlers.richTextContainer && this._scrollSyncHandlers.richTextHandler) {
                this._scrollSyncHandlers.richTextContainer.removeEventListener('scroll', this._scrollSyncHandlers.richTextHandler);
            }
        }

        let isSyncing = false;
        let syncFrame = null;
        let releaseFrame = null;

        // 计算滚动比例的辅助函数
        const getScrollRatio = (element) => {
            const maxScroll = element.scrollHeight - element.clientHeight;
            if (maxScroll <= 0) return 0;
            return element.scrollTop / maxScroll;
        };

        // 设置滚动位置的辅助函数
        const setScrollByRatio = (element, ratio) => {
            const maxScroll = element.scrollHeight - element.clientHeight;
            if (maxScroll <= 0) return;
            element.scrollTop = ratio * maxScroll;
        };

        // 将布局读取和另一侧的滚动写入合并到下一帧。
        const scheduleSync = (source, target) => {
            if (isSyncing) return;
            isSyncing = true;
            syncFrame = requestAnimationFrame(() => {
                syncFrame = null;
                const syncedTop = source.scrollTop;
                setScrollByRatio(target, getScrollRatio(source));
                releaseFrame = requestAnimationFrame(() => {
                    releaseFrame = null;
                    isSyncing = false;
                    // 同步期间若仍在滚动，补上最后一帧的位置。
                    if (source.scrollTop !== syncedTop) scheduleSync(source, target);
                });
            });
        };

        // 图像区域滚动时同步文本区域
        const canvasScrollHandler = () => scheduleSync(canvasContainer, richTextContainer);

        // 文本区域滚动时同步图像区域
        const richTextScrollHandler = () => scheduleSync(richTextContainer, canvasContainer);

        const cancel = () => {
            if (syncFrame !== null) cancelAnimationFrame(syncFrame);
            if (releaseFrame !== null) cancelAnimationFrame(releaseFrame);
            syncFrame = null;
            releaseFrame = null;
            isSyncing = false;
        };

        // 添加新的事件监听器
        canvasContainer.addEventListener('scroll', canvasScrollHandler);
        richTextContainer.addEventListener('scroll', richTextScrollHandler);

        // 保存事件处理器引用，以便后续移除
        this._scrollSyncHandlers = {
            canvasContainer: canvasContainer,
            canvasHandler: canvasScrollHandler,
            richTextContainer: richTextContainer,
            richTextHandler: richTextScrollHandler,
            syncFromCanvas() {
                cancel();
                canvasScrollHandler();
            },
            cancel
        };
    },

    /**
     * 初始化富文本工具栏
     * 需求: 8.1, 8.2, 8.3, 8.5
     */
    initRichTextToolbar() {
        const formatButtons = document.querySelectorAll('.rich-format-btn');

        formatButtons.forEach(btn => {
            // 跳过字体大小选择器
            if (btn.tagName === 'SELECT') return;

            // 使用 mousedown 而不是 click，防止编辑器失去焦点
            btn.addEventListener('mousedown', (e) => {
                e.preventDefault(); // 阻止默认行为，防止编辑器失去焦点
                const format = btn.dataset.format;
                if (this.richTextManager && format) {
                    this.richTextManager.applyFormatToActive(format);
                }
            });
        });

        // 富文本字体颜色选择器
        const richFontColor = document.getElementById('rich-font-color');
        const richFontColorBtn = document.getElementById('rich-font-color-btn');
        const richFontColorPreview = document.getElementById('rich-font-color-preview');

        if (richFontColor && richFontColorBtn) {
            richFontColorBtn.addEventListener('mousedown', (e) => {
                e.preventDefault();
                e.stopPropagation();
                // 在点击按钮时保存当前选区，防止颜色选择器弹出后选区丢失
                if (this.richTextManager) {
                    this.richTextManager.saveSelection();
                }
                richFontColor.click();
            });

            richFontColor.addEventListener('input', () => {
                const color = richFontColor.value;
                if (richFontColorPreview) {
                    richFontColorPreview.style.backgroundColor = color;
                }
                if (this.richTextManager) {
                    this.richTextManager.applyFontColor(color);
                }
            });
        }

        // 文本框选择器 - 跳转到指定区域
        const textboxSelector = document.getElementById('textbox-selector');
        if (textboxSelector) {
            textboxSelector.addEventListener('change', () => {
                const textboxId = textboxSelector.value;
                if (textboxId && this.richTextManager) {
                    this.richTextManager.scrollToTextBox(textboxId);
                }
            });
        }

        // 初始化文本框选择器选项
        this.updateTextboxSelector();

        // 初始化快捷文本功能
        this.initQuickTextFeature();
    },

    /**
     * 初始化快捷文本功能
     */
    initQuickTextFeature() {
        const quickTextBtn = document.getElementById('quick-text-btn');
        if (!quickTextBtn) return;

        // 创建快捷文本弹出菜单
        const popup = document.createElement('div');
        popup.id = 'quick-text-popup';
        popup.className = 'absolute top-full left-0 mt-1 bg-[#1c2127] border border-[#283039] rounded-lg shadow-xl z-50 hidden min-w-[280px]';
        popup.innerHTML = `
            <div class="p-2 border-b border-[#283039]">
                <div class="flex items-center justify-between mb-2">
                    <span class="text-xs text-gray-400 font-medium">快捷文本</span>
                    <button id="quick-text-manage" class="text-xs text-primary hover:text-primary/80">管理</button>
                </div>
                <div id="quick-text-list" class="max-h-[200px] overflow-y-auto space-y-1">
                    <!-- 快捷文本列表 -->
                </div>
            </div>
            <div class="p-2 space-y-2">
                <div class="flex items-center gap-2">
                    <input type="text" id="quick-text-input" class="flex-1 bg-[#283039] text-white text-xs h-7 rounded px-2 border-none focus:ring-1 focus:ring-primary outline-none min-w-0" placeholder="输入文本..." />
                    <button id="quick-text-add" class="shrink-0 px-3 h-7 bg-primary text-white text-xs rounded hover:bg-primary/90 whitespace-nowrap">添加</button>
                </div>
                <button id="quick-text-add-selection" class="w-full h-7 bg-[#283039] text-gray-300 text-xs rounded hover:bg-[#3b4754] flex items-center justify-center gap-1">
                    <span class="material-symbols-outlined text-[14px]">add_circle</span>
                    <span>添加选中文本</span>
                </button>
            </div>
        `;

        quickTextBtn.parentElement.appendChild(popup);

        // 加载快捷文本
        this.loadQuickTexts();

        // 切换弹出菜单
        quickTextBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            popup.classList.toggle('hidden');
            this.loadQuickTexts();
        });

        // 点击外部关闭
        document.addEventListener('click', (e) => {
            if (!popup.contains(e.target) && e.target !== quickTextBtn) {
                popup.classList.add('hidden');
            }
        });

        // 添加快捷文本
        const addBtn = popup.querySelector('#quick-text-add');
        const input = popup.querySelector('#quick-text-input');

        addBtn.addEventListener('click', () => {
            const text = input.value.trim();
            if (text) {
                this.addQuickText(text);
                input.value = '';
                this.loadQuickTexts();
            }
        });

        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                addBtn.click();
            }
        });

        // 添加选中文本按钮
        const addSelectionBtn = popup.querySelector('#quick-text-add-selection');
        addSelectionBtn.addEventListener('click', () => {
            this.addSelectedTextToQuickTexts();
        });

        // 管理按钮
        const manageBtn = popup.querySelector('#quick-text-manage');
        manageBtn.addEventListener('click', () => {
            this.showQuickTextManager();
        });
    },

    /**
     * 添加选中文本到快捷文本（保留格式和换行）
     */
    addSelectedTextToQuickTexts() {
        if (!this.richTextManager) return;

        const activeEditor = this.richTextManager.getActiveEditor();
        if (!activeEditor) {
            this.showSaveNotification('error', '请先选择一个编辑区域');
            return;
        }

        const selection = window.getSelection();
        if (!selection.rangeCount || selection.isCollapsed) {
            this.showSaveNotification('error', '请先选中要添加的文本');
            return;
        }

        // 获取选中的HTML内容（保留格式）
        const range = selection.getRangeAt(0);
        const container = document.createElement('div');
        container.appendChild(range.cloneContents());
        const htmlContent = container.innerHTML;

        if (!htmlContent.trim()) {
            this.showSaveNotification('error', '选中的内容为空');
            return;
        }

        // 保存HTML格式的快捷文本
        this.addQuickText(htmlContent, true);
        this.loadQuickTexts();
        this.showSaveNotification('success', '已添加到快捷文本');
    },

    /**
     * 加载快捷文本列表
     */
    loadQuickTexts() {
        const list = document.getElementById('quick-text-list');
        if (!list) return;

        const quickTexts = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('quickTexts') || '[]');

        if (quickTexts.length === 0) {
            list.innerHTML = '<div class="text-xs text-gray-500 py-2 text-center">暂无快捷文本</div>';
            return;
        }

        list.innerHTML = quickTexts.map((item, index) => {
            // 支持新旧格式：旧格式是字符串，新格式是对象 {text, isHtml}
            const text = typeof item === 'string' ? item : item.text;
            const isHtml = typeof item === 'object' && item.isHtml;
            // 显示时去除HTML标签，只显示纯文本预览
            const displayText = isHtml ? text.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ') : text;
            return `
                <div class="quick-text-item flex items-center gap-2 px-2 py-1.5 rounded hover:bg-[#283039] cursor-pointer group" data-index="${index}">
                    <span class="flex-1 text-xs text-white truncate" title="${this._escapeHtml(displayText)}">${this._escapeHtml(displayText.substring(0, 50))}${displayText.length > 50 ? '...' : ''}</span>
                    <button class="quick-text-delete opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-300 transition-opacity shrink-0" data-index="${index}">
                        <span class="material-symbols-outlined text-[14px]">close</span>
                    </button>
                </div>
            `;
        }).join('');

        // 绑定点击插入事件
        list.querySelectorAll('.quick-text-item').forEach(item => {
            item.addEventListener('click', (e) => {
                if (e.target.closest('.quick-text-delete')) return;
                const index = parseInt(item.dataset.index);
                const quickTextItem = quickTexts[index];
                const text = typeof quickTextItem === 'string' ? quickTextItem : quickTextItem.text;
                const isHtml = typeof quickTextItem === 'object' && quickTextItem.isHtml;
                this.insertQuickText(text, isHtml);
                document.getElementById('quick-text-popup')?.classList.add('hidden');
            });
        });

        // 绑定删除事件
        list.querySelectorAll('.quick-text-delete').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const index = parseInt(btn.dataset.index);
                this.removeQuickText(index);
                this.loadQuickTexts();
            });
        });
    },

    /**
     * 添加快捷文本
     * @param {string} text - 文本内容
     * @param {boolean} isHtml - 是否是HTML格式
     */
    addQuickText(text, isHtml = false) {
        const quickTexts = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('quickTexts') || '[]');
        const newItem = isHtml ? { text, isHtml: true } : text;

        // 检查是否已存在
        const exists = quickTexts.some(item => {
            const itemText = typeof item === 'string' ? item : item.text;
            return itemText === text;
        });

        if (!exists) {
            quickTexts.push(newItem);
            (globalThis.AnnoRecords || localStorage).setItem('quickTexts', JSON.stringify(quickTexts));
        }
    },

    /**
     * 移除快捷文本
     * @param {number} index - 索引
     */
    removeQuickText(index) {
        const quickTexts = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('quickTexts') || '[]');
        quickTexts.splice(index, 1);
        (globalThis.AnnoRecords || localStorage).setItem('quickTexts', JSON.stringify(quickTexts));
    },

    /**
     * 插入快捷文本到当前编辑器
     * @param {string} text - 文本内容
     * @param {boolean} isHtml - 是否是HTML格式
     */
    insertQuickText(text, isHtml = false) {
        if (this.richTextManager) {
            const activeEditor = this.richTextManager.getActiveEditor();
            if (activeEditor) {
                activeEditor.focus();
                if (isHtml) {
                    document.execCommand('insertHTML', false, text);
                } else {
                    document.execCommand('insertText', false, text);
                }
            }
        }
    },

    /**
     * 显示快捷文本管理器
     */
    async showQuickTextManager() {
        const quickTexts = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('quickTexts') || '[]');

        // 创建管理弹窗
        const modal = document.createElement('div');
        modal.className = 'fixed inset-0 bg-black/50 flex items-center justify-center z-[100]';
        modal.innerHTML = `
            <div class="bg-[#1c2127] rounded-xl shadow-2xl w-[500px] max-h-[80vh] flex flex-col">
                <div class="flex items-center justify-between p-4 border-b border-[#283039]">
                    <h3 class="text-white font-medium">管理快捷文本</h3>
                    <button id="close-quick-text-manager" class="text-gray-400 hover:text-white">
                        <span class="material-symbols-outlined">close</span>
                    </button>
                </div>
                <div class="flex-1 overflow-y-auto p-4">
                    <div id="quick-text-manager-list" class="space-y-3">
                        ${quickTexts.map((item, index) => {
            // 支持新旧格式
            const text = typeof item === 'string' ? item : item.text;
            const isHtml = typeof item === 'object' && item.isHtml;
            // 显示时去除HTML标签，保留换行
            const displayText = isHtml ? text.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(p|div)[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : text;
            return `
                                <div class="flex gap-2 p-2 bg-[#283039] rounded-lg" data-is-html="${isHtml}">
                                    <textarea class="quick-text-edit flex-1 bg-transparent text-white text-sm border-none outline-none resize-none min-h-[60px]" data-index="${index}" data-original="${this._escapeHtml(text)}" data-is-html="${isHtml}">${this._escapeHtml(displayText)}</textarea>
                                    <button class="quick-text-manager-delete text-red-400 hover:text-red-300 self-start mt-1" data-index="${index}">
                                        <span class="material-symbols-outlined text-[18px]">delete</span>
                                    </button>
                                </div>
                            `;
        }).join('')}
                    </div>
                </div>
                <div class="p-4 border-t border-[#283039]">
                    <button id="save-quick-texts" class="w-full py-2 bg-primary text-white rounded-lg hover:bg-primary/90">保存</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        // 关闭按钮
        modal.querySelector('#close-quick-text-manager').addEventListener('click', () => {
            modal.remove();
        });

        // 点击背景关闭
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.remove();
            }
        });

        // 删除按钮
        modal.querySelectorAll('.quick-text-manager-delete').forEach(btn => {
            btn.addEventListener('click', () => {
                btn.closest('.flex').remove();
            });
        });

        // 保存按钮
        modal.querySelector('#save-quick-texts').addEventListener('click', () => {
            const textareas = modal.querySelectorAll('.quick-text-edit');
            const newQuickTexts = Array.from(textareas).map(textarea => {
                const text = textarea.value.trim();
                if (!text) return null;
                // 将换行转换为 <br> 保存为 HTML 格式
                if (text.includes('\n')) {
                    return { text: text.replace(/\n/g, '<br>'), isHtml: true };
                }
                return text;
            }).filter(item => item !== null);
            (globalThis.AnnoRecords || localStorage).setItem('quickTexts', JSON.stringify(newQuickTexts));
            this.loadQuickTexts();
            modal.remove();
            this.showSaveNotification('success', '快捷文本已保存');
        });
    },

    /**
     * 更新文本框选择器选项
     */
    updateTextboxSelector() {
        const textboxSelector = document.getElementById('textbox-selector');
        if (!textboxSelector || !this.richTextManager) return;

        const textBoxes = this.richTextManager.getAllTextBoxes();

        // 清空现有选项（保留第一个默认选项）
        textboxSelector.innerHTML = '<option value="">选择模块</option>';

        // 添加文本框选项
        textBoxes.forEach((textBox, index) => {
            const option = document.createElement('option');
            option.value = textBox.id;
            option.textContent = textBox.title || `模块 ${index + 1}`;
            textboxSelector.appendChild(option);
        });
    }
};
