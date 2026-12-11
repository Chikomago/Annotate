'use strict';

const AppHotkeys = {
    /**
     * 初始化全局热键处理
     */
    initGlobalHotkeys() {
        // 移除之前的监听器（如果存在）
        if (this._globalHotkeyHandler) {
            document.removeEventListener('keydown', this._globalHotkeyHandler);
        }

        this._globalHotkeyHandler = (e) => {
            // 如果正在输入文本，不处理热键（除了特定的组合键）
            const activeElement = document.activeElement;
            const isTyping = activeElement && (
                activeElement.tagName === 'INPUT' ||
                activeElement.tagName === 'TEXTAREA' ||
                activeElement.isContentEditable ||
                activeElement.closest('[contenteditable="true"]')
            );

            // 获取热键配置
            const hotkeys = this.getHotkeyConfig();

            // 检查是否匹配任何热键
            for (const [actionId, config] of Object.entries(hotkeys)) {
                if (this.matchHotkey(e, config)) {
                    // 如果正在输入，只允许带修饰键的热键
                    if (isTyping && !config.ctrl && !config.alt) {
                        continue;
                    }

                    e.preventDefault();
                    e.stopPropagation();
                    this.executeHotkeyAction(actionId);
                    return;
                }
            }
        };

        document.addEventListener('keydown', this._globalHotkeyHandler);
    },

    /**
     * 获取热键配置
     */
    getHotkeyConfig() {
        // 默认热键配置 - 全部为空，用户自行设置
        const defaultHotkeys = {
            // 标注工具
            'tool-rectangle': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '矩形工具', group: '标注工具' },
            'tool-text': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '文本工具', group: '标注工具' },
            'tool-step': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '步骤标注', group: '标注工具' },
            'tool-reset-steps': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '重置序号', group: '标注工具' },
            'tool-divider': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '分割线工具', group: '标注工具' },
            'tool-image-box': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '图片框工具', group: '标注工具' },
            'tool-clear': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '清除所有', group: '标注工具' },
            'tool-undo': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '撤销', group: '标注工具' },
            'tool-redo': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '重做', group: '标注工具' },
            'draw-color-cycle': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '切换颜色', group: '标注工具' },
            // 富文本工具
            'richtext-color': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '文本颜色', group: '富文本工具' },
            'richtext-fontsize-up': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '增大字号', group: '富文本工具' },
            'richtext-fontsize-down': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '减小字号', group: '富文本工具' },
            'richtext-quick-text': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '快捷文本', group: '富文本工具' },
            // 任务操作
            'save': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '保存', group: '任务操作' },
            'export': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '导出', group: '任务操作' }
        };

        // 加载已保存的热键配置，只合并热键设置，保留默认的 label 和 group
        const savedHotkeys = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('hotkeys') || '{}');
        const result = { ...defaultHotkeys };

        // 只合并热键相关的属性，不覆盖 label 和 group
        Object.keys(savedHotkeys).forEach(id => {
            if (result[id]) {
                const saved = savedHotkeys[id];
                result[id] = {
                    ...result[id],
                    key: saved.key || '',
                    code: saved.code || '',
                    ctrl: saved.ctrl || false,
                    alt: saved.alt || false,
                    shift: saved.shift || false
                };
            }
        });

        return result;
    },

    /**
     * 检查按键事件是否匹配热键配置
     * @param {KeyboardEvent} e - 键盘事件
     * @param {Object} config - 热键配置
     * @returns {boolean} 是否匹配
     */
    matchHotkey(e, config) {
        // 如果热键未设置，跳过
        if (!config.key && !config.code) {
            return false;
        }

        // 检查修饰键
        const ctrlMatch = config.ctrl === (e.ctrlKey || e.metaKey);
        const altMatch = config.alt === e.altKey;
        const shiftMatch = config.shift === e.shiftKey;

        if (!ctrlMatch || !altMatch || !shiftMatch) {
            return false;
        }

        // 使用 code 来匹配按键（避免 Option+字母 产生特殊字符的问题）
        if (config.code && e.code) {
            return e.code === config.code;
        }

        // 回退到 key 匹配
        if (config.key) {
            const pressedKey = e.key.toLowerCase();
            const configKey = config.key.toLowerCase();
            return pressedKey === configKey;
        }

        return false;
    },

    /**
     * 执行热键对应的操作
     * @param {string} actionId - 操作ID
     */
    executeHotkeyAction(actionId) {
        // 标注绘制颜色预设列表（循环切换用，与工具栏颜色一致）
        const drawColorList = [
            '#FFFF00', // 黄色 - 文案可编辑
            '#16DCDB', // 青色 - 文案导入
            '#FF0100', // 红色 - 文案映射
            '#97CC02', // 绿色 - 读取SKU颜色文案
            '#F31CF4', // 紫色 - 读取图片命名文案
            '#3894E4'  // 蓝色 - 读取模特配置文案
        ];

        switch (actionId) {
            case 'tool-rectangle':
                this.setActiveTool(ToolType.RECTANGLE, document.getElementById('tool-rectangle'));
                break;
            case 'tool-text':
                this.setActiveTool(ToolType.TEXT, document.getElementById('tool-text'));
                break;
            case 'tool-step':
                this.setActiveTool(ToolType.STEP, document.getElementById('tool-step'));
                break;
            case 'tool-reset-steps':
                document.getElementById('tool-reset-steps')?.click();
                break;
            case 'tool-divider':
                this.setActiveTool(ToolType.DIVIDER, document.getElementById('tool-divider'));
                break;
            case 'tool-image-box':
                this.setActiveTool(ToolType.IMAGE_BOX, document.getElementById('tool-image-box'));
                break;
            case 'tool-clear':
                document.getElementById('tool-clear')?.click();
                break;
            case 'tool-undo':
                if (this.canvasManager && this.canvasManager.canUndo()) {
                    this.canvasManager.undo();
                }
                break;
            case 'tool-redo':
                if (this.canvasManager && this.canvasManager.canRedo()) {
                    this.canvasManager.redo();
                }
                break;
            // 标注绘制颜色循环切换
            case 'draw-color-cycle':
                if (this.canvasManager) {
                    const currentColor = (this.canvasManager.currentColor || '#FFFF00').toUpperCase();
                    let currentIndex = drawColorList.findIndex(c => c.toUpperCase() === currentColor);
                    if (currentIndex === -1) currentIndex = 0;
                    const nextIndex = (currentIndex + 1) % drawColorList.length;
                    const nextColor = drawColorList[nextIndex];

                    this.canvasManager.setColor(nextColor);
                    // 更新颜色选择器显示
                    const colorPicker = document.getElementById('element-color');
                    if (colorPicker) {
                        colorPicker.value = nextColor;
                    }
                    // 更新颜色预设按钮的选中状态
                    this.updateColorPickerSelection(nextColor);
                }
                break;
            // 富文本文本颜色
            case 'richtext-color':
                // 打开颜色选择器
                document.getElementById('rich-font-color')?.click();
                break;
            // 快捷文本
            case 'richtext-quick-text':
                document.getElementById('quick-text-btn')?.click();
                break;
            case 'save':
                this.handleManualSave();
                break;
            case 'export':
                document.getElementById('export-btn')?.click();
                break;
        }
    },

    /**
     * 更新颜色选择器的选中状态
     * @param {string} color - 颜色值
     */
    updateColorPickerSelection(color) {
        const colorPickers = document.querySelectorAll('.color-picker');
        colorPickers.forEach(picker => {
            const pickerColor = picker.dataset.color?.toUpperCase();
            if (pickerColor === color.toUpperCase()) {
                picker.classList.add('ring-2', 'ring-white/20');
            } else {
                picker.classList.remove('ring-2', 'ring-white/20');
            }
        });
    },

    /**
     * 调整富文本字号
     * @param {number} delta - 字号变化量
     */
    adjustRichTextFontSize(delta) {
        const fontSizeSelect = document.getElementById('richtext-font-size');
        if (!fontSizeSelect) return;

        const currentSize = parseInt(fontSizeSelect.value) || 24;
        const newSize = Math.max(12, Math.min(72, currentSize + delta));
        fontSizeSelect.value = newSize;

        if (this.richTextManager) {
            this.richTextManager.applyFontSize(newSize);
        }
    },

    /**
     * 显示热键设置弹窗
     */
    showHotkeySettingsModal() {
        // 检测是否是 Mac
        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0 || navigator.userAgent.toUpperCase().indexOf('MAC') >= 0;

        // 默认热键配置 - 全部为空
        const defaultHotkeys = {
            // 标注工具
            'tool-rectangle': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '矩形工具', group: '标注工具' },
            'tool-text': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '文本工具', group: '标注工具' },
            'tool-step': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '步骤标注', group: '标注工具' },
            'tool-divider': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '分割线工具', group: '标注工具' },
            'tool-image-box': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '图片框工具', group: '标注工具' },
            'tool-clear': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '清除所有', group: '标注工具' },
            'tool-undo': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '撤销', group: '标注工具' },
            'tool-redo': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '重做', group: '标注工具' },
            'draw-color-cycle': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '切换颜色', group: '标注工具' },
            // 富文本工具
            'richtext-color': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '文本颜色', group: '富文本工具' },
            'richtext-fontsize-up': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '增大字号', group: '富文本工具' },
            'richtext-fontsize-down': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '减小字号', group: '富文本工具' },
            'richtext-quick-text': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '快捷文本', group: '富文本工具' },
            // 任务操作
            'save': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '保存', group: '任务操作' },
            'export': { key: '', code: '', ctrl: false, alt: false, shift: false, label: '导出', group: '任务操作' }
        };

        // 加载已保存的热键配置
        const savedHotkeys = JSON.parse((globalThis.AnnoRecords || localStorage).getItem('hotkeys') || '{}');
        const hotkeys = { ...defaultHotkeys, ...savedHotkeys };

        // 按分组组织热键
        const groups = {};
        Object.entries(hotkeys).forEach(([id, config]) => {
            const group = config.group || '绘制工具';
            if (!groups[group]) groups[group] = [];
            groups[group].push({ id, ...config });
        });

        // 创建弹窗
        const modal = document.createElement('div');
        modal.id = 'hotkey-settings-modal';
        modal.className = 'fixed inset-0 bg-black/50 flex items-center justify-center z-[100]';
        modal.innerHTML = `
            <div class="bg-[#1c2127] rounded-xl shadow-2xl w-[500px] max-h-[80vh] flex flex-col">
                <div class="flex items-center justify-between p-4 border-b border-[#283039]">
                    <h3 class="text-white font-medium">热键设置</h3>
                    <button id="close-hotkey-modal" class="text-gray-400 hover:text-white">
                        <span class="material-symbols-outlined">close</span>
                    </button>
                </div>
                <div class="flex-1 overflow-y-auto p-4">
                    <div id="hotkey-list" class="space-y-4">
                        ${Object.entries(groups).map(([groupName, items]) => `
                            <div class="space-y-2">
                                <div class="text-xs text-gray-500 font-medium px-1">${groupName}</div>
                                ${items.map(item => `
                                    <div class="flex items-center justify-between p-3 bg-[#283039] rounded-lg" data-hotkey-id="${item.id}">
                                        <span class="text-white text-sm">${item.label}</span>
                                        <div class="flex items-center gap-2">
                                            <div class="hotkey-display flex items-center gap-1 px-3 py-1.5 bg-[#1c2127] rounded text-xs text-gray-300 cursor-pointer hover:bg-[#3b4754] min-w-[80px] justify-center" data-hotkey-id="${item.id}">
                                                ${this.formatHotkeyDisplay(item)}
                                            </div>
                                            <button class="reset-hotkey text-gray-400 hover:text-white" data-hotkey-id="${item.id}" title="清除">
                                                <span class="material-symbols-outlined text-[16px]">close</span>
                                            </button>
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        `).join('')}
                    </div>
                    <div id="hotkey-conflict" class="hidden mt-3 p-3 bg-red-500/20 border border-red-500/30 rounded-lg text-red-400 text-sm">
                        <span class="material-symbols-outlined text-[16px] mr-1">warning</span>
                        <span id="conflict-message"></span>
                    </div>
                </div>
                <div class="p-4 border-t border-[#283039] flex gap-2">
                    <button id="reset-all-hotkeys" class="flex-1 py-2 bg-[#283039] text-white rounded-lg hover:bg-[#3b4754]">清除全部</button>
                    <button id="save-hotkeys" class="flex-1 py-2 bg-primary text-white rounded-lg hover:bg-primary/90">保存</button>
                </div>
            </div>
        `;

        document.body.appendChild(modal);

        // 当前编辑的热键
        let editingHotkeyId = null;
        let tempHotkeys = JSON.parse(JSON.stringify(hotkeys));

        // 关闭按钮
        modal.querySelector('#close-hotkey-modal').addEventListener('click', () => {
            modal.remove();
        });

        // 点击背景关闭
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.remove();
            }
        });

        // 点击热键显示区域开始编辑
        modal.querySelectorAll('.hotkey-display').forEach(display => {
            display.addEventListener('click', () => {
                editingHotkeyId = display.dataset.hotkeyId;
                display.textContent = '按下新热键...';
                display.classList.add('ring-2', 'ring-primary');
            });
        });

        // 修饰键列表 - 包括所有可能的修饰键名称
        const modifierKeys = new Set([
            'Control', 'Alt', 'Shift', 'Meta',
            'CapsLock', 'NumLock', 'ScrollLock',
            'OS', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock'
        ]);

        // 当前按下的修饰键状态
        let currentModifiers = { ctrl: false, alt: false, shift: false };

        // 监听键盘输入
        const handleKeyDown = (e) => {
            if (!editingHotkeyId) return;

            e.preventDefault();
            e.stopPropagation();

            // 更新当前修饰键状态
            currentModifiers = {
                ctrl: e.ctrlKey || e.metaKey,
                alt: e.altKey,
                shift: e.shiftKey
            };

            // 如果只按下了修饰键，不确认，等待按下其他键
            if (modifierKeys.has(e.key)) {
                // 更新显示当前按下的修饰键
                const parts = [];
                if (currentModifiers.ctrl) parts.push(isMac ? '⌘' : 'Ctrl');
                if (currentModifiers.alt) parts.push(isMac ? '⌥' : 'Alt');
                if (currentModifiers.shift) parts.push(isMac ? '⇧' : 'Shift');
                const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${editingHotkeyId}"]`);
                if (parts.length > 0) {
                    display.textContent = parts.join(isMac ? '' : ' + ') + (isMac ? '' : ' + ') + '...';
                } else {
                    display.textContent = '按下新热键...';
                }
                return;
            }

            // 从 code 获取实际按键（避免 Option+字母 产生特殊字符）
            let actualKey = e.key;
            if (e.code && e.code.startsWith('Key')) {
                actualKey = e.code.replace('Key', '').toLowerCase();
            } else if (e.code && e.code.startsWith('Digit')) {
                actualKey = e.code.replace('Digit', '');
            }

            const newConfig = {
                key: actualKey,
                code: e.code,
                ctrl: currentModifiers.ctrl,
                alt: currentModifiers.alt,
                shift: currentModifiers.shift,
                label: tempHotkeys[editingHotkeyId].label
            };

            // 检测冲突
            const conflict = this.checkHotkeyConflict(tempHotkeys, editingHotkeyId, newConfig);
            const conflictEl = modal.querySelector('#hotkey-conflict');
            const conflictMsg = modal.querySelector('#conflict-message');

            if (conflict) {
                conflictEl.classList.remove('hidden');
                conflictMsg.textContent = `与"${conflict.label}"冲突`;
                // 标红冲突的热键显示
                const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${editingHotkeyId}"]`);
                display.classList.add('ring-2', 'ring-red-500', 'text-red-400');
            } else {
                conflictEl.classList.add('hidden');
                tempHotkeys[editingHotkeyId] = newConfig;
            }

            // 更新显示
            const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${editingHotkeyId}"]`);
            display.innerHTML = this.formatHotkeyDisplay(newConfig);
            display.classList.remove('ring-2', 'ring-primary', 'ring-red-500', 'text-red-400');

            editingHotkeyId = null;
        };

        // 监听键盘松开 - 当松开修饰键时重置显示
        const handleKeyUp = (e) => {
            if (!editingHotkeyId) return;

            // 如果松开的是修饰键，更新显示
            if (modifierKeys.has(e.key)) {
                const parts = [];
                if (e.ctrlKey || e.metaKey) parts.push(isMac ? '⌘' : 'Ctrl');
                if (e.altKey) parts.push(isMac ? '⌥' : 'Alt');
                if (e.shiftKey) parts.push(isMac ? '⇧' : 'Shift');
                const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${editingHotkeyId}"]`);
                if (parts.length > 0) {
                    display.textContent = parts.join(isMac ? '' : ' + ') + (isMac ? '' : ' + ') + '...';
                } else {
                    display.textContent = '按下新热键...';
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        document.addEventListener('keyup', handleKeyUp);

        // 重置单个热键
        modal.querySelectorAll('.reset-hotkey').forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.hotkeyId;
                tempHotkeys[id] = { ...defaultHotkeys[id] };
                const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${id}"]`);
                display.innerHTML = this.formatHotkeyDisplay(tempHotkeys[id]);
            });
        });

        // 重置全部
        modal.querySelector('#reset-all-hotkeys').addEventListener('click', () => {
            tempHotkeys = JSON.parse(JSON.stringify(defaultHotkeys));
            Object.entries(tempHotkeys).forEach(([id, config]) => {
                const display = modal.querySelector(`.hotkey-display[data-hotkey-id="${id}"]`);
                if (display) {
                    display.innerHTML = this.formatHotkeyDisplay(config);
                }
            });
            modal.querySelector('#hotkey-conflict').classList.add('hidden');
        });

        // 保存
        modal.querySelector('#save-hotkeys').addEventListener('click', () => {
            (globalThis.AnnoRecords || localStorage).setItem('hotkeys', JSON.stringify(tempHotkeys));
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('keyup', handleKeyUp);
            modal.remove();
            this.showSaveNotification('success', '热键设置已保存');
        });

        // 清理
        modal.addEventListener('remove', () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.removeEventListener('keyup', handleKeyUp);
        });
    },

    /**
     * 格式化热键显示
     * @param {Object} config - 热键配置
     * @returns {string} 格式化的热键字符串
     */
    formatHotkeyDisplay(config) {
        // 如果热键未设置，显示"未设置"
        if (!config.key && !config.code) {
            return '<span class="text-gray-500">未设置</span>';
        }

        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0 || navigator.userAgent.toUpperCase().indexOf('MAC') >= 0;
        const parts = [];
        if (config.ctrl) parts.push(isMac ? '⌘' : 'Ctrl');
        if (config.alt) parts.push(isMac ? '⌥' : 'Alt');
        if (config.shift) parts.push(isMac ? '⇧' : 'Shift');

        // 格式化特殊键名
        let keyDisplay = config.key;
        if (config.key && config.key.length === 1) {
            keyDisplay = config.key.toUpperCase();
        } else if (config.key) {
            // 特殊键名映射
            const keyMap = {
                'Delete': isMac ? '⌫' : 'Del',
                'Backspace': isMac ? '⌫' : 'Backspace',
                'Enter': isMac ? '↵' : 'Enter',
                'Escape': 'Esc',
                'ArrowUp': '↑',
                'ArrowDown': '↓',
                'ArrowLeft': '←',
                'ArrowRight': '→',
                'Tab': isMac ? '⇥' : 'Tab',
                ' ': 'Space'
            };
            keyDisplay = keyMap[config.key] || config.key;
        }
        if (keyDisplay) {
            parts.push(keyDisplay);
        }
        return parts.join(isMac ? '' : ' + ');
    },

    /**
     * 检测热键冲突
     * @param {Object} hotkeys - 热键配置对象
     * @param {string} currentId - 当前编辑的热键ID
     * @param {Object} newConfig - 新的热键配置
     * @returns {Object|null} 冲突的热键配置，无冲突返回null
     */
    checkHotkeyConflict(hotkeys, currentId, newConfig) {
        // 如果新配置是空的，不检测冲突
        if (!newConfig.key && !newConfig.code) {
            return null;
        }

        for (const [id, config] of Object.entries(hotkeys)) {
            if (id === currentId) continue;

            // 跳过空热键
            if (!config.key && !config.code) continue;

            // 优先使用 code 进行比较
            const codeMatch = config.code && newConfig.code && config.code === newConfig.code;
            const keyMatch = config.key && newConfig.key && config.key.toLowerCase() === newConfig.key.toLowerCase();

            if ((codeMatch || keyMatch) &&
                config.ctrl === newConfig.ctrl &&
                config.alt === newConfig.alt &&
                config.shift === newConfig.shift) {
                return config;
            }
        }
        return null;
    }
};
