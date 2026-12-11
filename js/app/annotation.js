'use strict';

const AppAnnotation = {
    /**
     * 初始化标注页面
     * 需求: 3.2, 3.4, 5.1, 5.2, 5.3
     */
    async initAnnotationPage(params) {
        // 设置加载标志，防止加载期间触发保存
        this.isLoadingProject = true;

        // 加载项目数据
        if (params && params.id && this.projectManager) {
            const project = this.projectManager.loadProject(params.id);
            if (project) {
                // 更新项目名称输入框
                const projectNameInput = document.getElementById('project-name');
                if (projectNameInput) {
                    projectNameInput.value = project.name;
                }
            }
        }

        // 初始化画布管理器（先初始化，但不加载数据）
        this.initCanvasManager();

        // 初始化富文本管理器（先初始化，但不加载数据）
        this.initRichTextManager();

        // 初始化图像上传区域（会异步加载图像和数据）
        this.initImageUpload();

        // 初始化工具栏
        this.initToolbar();

        // 初始化富文本工具栏
        this.initRichTextToolbar();

        // 初始化保存按钮
        this.initSaveButton();

        // 初始化历史记录按钮
        this.initHistoryButton();

        // 初始化删除按钮
        this.initDeleteButton();

        // 初始化导出按钮
        this.initExportButton();

        // 初始化完成按钮
        this.initCompleteButton();

        // 恢复保存状态显示（根据 AutoSaveManager 的实际状态）
        this.restoreSaveStatus();
    },

    /**
     * 初始化画布管理器
     * 需求: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4
     */
    initCanvasManager() {
        const canvasContainer = document.getElementById('canvas-container');
        if (!canvasContainer) return;

        // 检查 CanvasManager 是否已定义
        if (typeof CanvasManager === 'undefined') {
            return;
        }

        // 获取或创建当前项目的管理器
        const managers = this.getOrCreateProjectManagers(this.currentProjectId);
        if (!managers) return;

        // 如果当前项目已有 CanvasManager，重新绑定容器
        if (managers.canvasManager) {
            managers.canvasManager.rebindContainer(canvasContainer);
            this.setupCanvasManagerCallbacks();
            return;
        }

        // 创建新的 CanvasManager 实例
        managers.canvasManager = new CanvasManager(canvasContainer);

        // 设置回调函数
        this.setupCanvasManagerCallbacks();
    },

    /**
     * 设置 CanvasManager 的回调函数
     */
    setupCanvasManagerCallbacks() {
        if (!this.canvasManager) return;

        // 设置元素变化回调
        this.canvasManager.onElementChange((elements) => {

            // 标记数据已变化
            this.markDataDirty();

            const imageWrapper = document.getElementById('image-wrapper');
            if (this.canvasManager && imageWrapper) {
                this.canvasManager.lastDisplaySize = {
                    width: imageWrapper.clientWidth,
                    height: imageWrapper.clientHeight
                };
            }

            // 保存到当前项目（同时保存当前显示尺寸，供下次加载时校正坐标）
            if (this.currentProjectId && this.projectManager) {
                const project = this.projectManager.loadProject(this.currentProjectId);
                if (project) {
                    project.drawingElements = elements;
                    if (imageWrapper && imageWrapper.clientWidth && imageWrapper.clientHeight) {
                        project.displayWidth = imageWrapper.clientWidth;
                        project.displayHeight = imageWrapper.clientHeight;
                    }
                    this.projectManager.saveProject(project);
                }
            }
        });

        // 设置分割线变化回调 - 连接RichTextManager
        // 需求: 7.4
        this.canvasManager.onDividerChange((dividerLines, regions) => {
            // 如果正在加载项目，不保存
            if (this.isLoadingProject) {
                // 但仍然同步富文本框（跳过保存）
                if (this.richTextManager) {
                    this.richTextManager.syncWithRegions(regions, true);
                }
                return;
            }

            // 修改区域布局时，以图像位置为准，避免文本区回滚带动图像。
            if (this.richTextManager) {
                this._scrollSyncHandlers?.syncFromCanvas();
                this.richTextManager.syncWithRegions(regions, true);
            }

            const imageWrapper = document.getElementById('image-wrapper');
            if (this.canvasManager && imageWrapper) {
                this.canvasManager.lastDisplaySize = {
                    width: imageWrapper.clientWidth,
                    height: imageWrapper.clientHeight
                };
            }

            // 标记数据已变化
            this.markDataDirty();

            // 保存到当前项目（同时保存当前显示尺寸，供下次加载时校正坐标）
            if (this.currentProjectId && this.projectManager) {
                const project = this.projectManager.loadProject(this.currentProjectId);
                if (project) {
                    project.dividerLines = dividerLines;
                    if (this.richTextManager) {
                        project.textBoxes = this.richTextManager.getAllTextBoxes();
                    }
                    if (imageWrapper && imageWrapper.clientWidth && imageWrapper.clientHeight) {
                        project.displayWidth = imageWrapper.clientWidth;
                        project.displayHeight = imageWrapper.clientHeight;
                    }
                    this.projectManager.saveProject(project);
                }
            }
        });

        // 设置选择变化回调
        this.canvasManager.onSelectionChange((element) => {
            this.updateToolbarForSelection(element);
        });

        // 设置历史变化回调（更新撤销/重做按钮状态）
        this.canvasManager.onHistoryChange(({ canUndo, canRedo }) => {
            const undoBtn = document.getElementById('tool-undo');
            const redoBtn = document.getElementById('tool-redo');

            if (undoBtn) {
                undoBtn.disabled = !canUndo;
            }
            if (redoBtn) {
                redoBtn.disabled = !canRedo;
            }
        });
    },

    /**
     * 初始化工具栏
     * 需求: 5.1, 5.2, 5.3, 5.7, 6.1
     */
    initToolbar() {
        // 工具按钮
        const toolButtons = document.querySelectorAll('.tool-btn');
        toolButtons.forEach(btn => {
            // 排除特殊功能按钮
            if (['tool-reset-steps', 'tool-clear', 'tool-undo', 'tool-redo'].includes(btn.id)) {
                return;
            }

            btn.addEventListener('click', () => {
                const toolId = btn.id;

                let tool = ToolType.SELECT;

                switch (toolId) {
                    case 'tool-rectangle':
                        tool = ToolType.RECTANGLE;
                        break;
                    case 'tool-text':
                        tool = ToolType.TEXT;
                        break;
                    case 'tool-step':
                        tool = ToolType.STEP;
                        break;
                    case 'tool-divider':
                        tool = ToolType.DIVIDER;
                        break;
                    case 'tool-image-box':
                        tool = ToolType.IMAGE_BOX;
                        break;
                }

                this.setActiveTool(tool, btn);
            });
        });

        // 清除所有绘制按钮（不包括分割线）
        const clearBtn = document.getElementById('tool-clear');
        if (clearBtn) {
            clearBtn.addEventListener('click', async () => {
                const confirmed = await modalDialog.confirm('确定要清除所有绘制元素吗？（不包括分割线）此操作不可撤销。');
                if (confirmed) {
                    if (this.canvasManager) {
                        this.canvasManager.clearAllElements();
                        // 不再清除分割线
                        // this.canvasManager.clearAllDividerLines();
                    }
                    this.showSaveNotification('success', '已清除所有绘制元素');
                }
            });
        }

        // 撤销/重做按钮
        const undoBtn = document.getElementById('tool-undo');
        const redoBtn = document.getElementById('tool-redo');

        if (undoBtn) {
            undoBtn.addEventListener('click', () => {
                if (this.canvasManager && this.canvasManager.canUndo()) {
                    this.canvasManager.undo();
                }
            });
        }

        if (redoBtn) {
            redoBtn.addEventListener('click', () => {
                if (this.canvasManager && this.canvasManager.canRedo()) {
                    this.canvasManager.redo();
                }
            });
        }

        // 初始化全局热键处理
        this.initGlobalHotkeys();

        // 颜色选择器
        const colorPickers = document.querySelectorAll('.color-picker');
        colorPickers.forEach(picker => {
            picker.addEventListener('click', () => {
                const color = picker.dataset.color;
                this.setActiveColor(color, picker);
            });
        });

        // 自定义颜色选择器
        const elementColor = document.getElementById('element-color');
        if (elementColor) {
            elementColor.addEventListener('input', (e) => {
                const color = e.target.value;
                this.setActiveColor(color, null);
                // 更新自定义颜色按钮的背景色
                const customColorBtn = document.getElementById('custom-color-btn');
                if (customColorBtn) {
                    customColorBtn.style.backgroundColor = color;
                }
            });
        }

        // 字体大小选择器
        const fontSize = document.getElementById('font-size');
        if (fontSize) {
            // 设置默认值为24px
            fontSize.value = '24';
            if (this.canvasManager) {
                this.canvasManager.setFontSize(24);
            }
            fontSize.addEventListener('change', () => {
                if (this.canvasManager) {
                    const size = parseInt(fontSize.value);
                    this.canvasManager.setFontSize(size);
                }
            });
        }

        // 初始化项目名称编辑
        this.initProjectNameEdit();
    },

    /**
     * 加载本地浏览器字体列表
     * @param {HTMLSelectElement} selectElement - 字体选择器元素
     */
    async loadLocalFonts(selectElement) {
        // 默认字体列表
        const defaultFonts = [
            '系统默认',
            'Arial',
            'Helvetica',
            'Times New Roman',
            'Georgia',
            'Verdana',
            'Courier New',
            '微软雅黑',
            '宋体',
            '黑体',
            '楷体',
            '仿宋'
        ];

        // 清空现有选项
        selectElement.innerHTML = '';

        // 尝试使用 Local Font Access API
        if ('queryLocalFonts' in window) {
            try {
                const fonts = await window.queryLocalFonts();
                const fontFamilies = new Set();

                fonts.forEach(font => {
                    fontFamilies.add(font.family);
                });

                // 添加系统默认选项
                const defaultOption = document.createElement('option');
                defaultOption.value = '系统默认';
                defaultOption.textContent = '系统默认';
                selectElement.appendChild(defaultOption);

                // 按字母顺序排序并添加字体
                Array.from(fontFamilies).sort().forEach(family => {
                    const option = document.createElement('option');
                    option.value = family;
                    option.textContent = family;
                    selectElement.appendChild(option);
                });

                return;
            } catch (e) {
            }
        }

        // 回退到默认字体列表
        defaultFonts.forEach(font => {
            const option = document.createElement('option');
            option.value = font;
            option.textContent = font;
            selectElement.appendChild(option);
        });
    },

    /**
     * 初始化项目名称编辑功能
     */
    initProjectNameEdit() {
        const projectNameInput = document.getElementById('project-name');

        if (projectNameInput) {
            // 自动调整输入框宽度
            const adjustInputWidth = () => {
                // 创建临时span来测量文本宽度
                const span = document.createElement('span');
                span.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:inherit;';
                span.textContent = projectNameInput.value || projectNameInput.placeholder || '';
                document.body.appendChild(span);
                const width = Math.max(80, Math.min(span.offsetWidth + 24, 400)); // 加上padding，限制最大宽度
                document.body.removeChild(span);
                projectNameInput.style.width = width + 'px';
            };

            // 初始化宽度
            adjustInputWidth();

            // 输入时调整宽度
            projectNameInput.addEventListener('input', adjustInputWidth);

            // 输入框失去焦点时保存
            projectNameInput.addEventListener('blur', () => {
                this.saveProjectName(projectNameInput.value);
            });

            // 按回车键保存
            projectNameInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    projectNameInput.blur();
                }
            });
        }

    },

    /**
     * 保存项目名称
     * @param {string} newName - 新名称
     */
    saveProjectName(newName) {
        if (!this.currentProjectId || !this.projectManager || !newName.trim()) return;

        const project = this.projectManager.loadProject(this.currentProjectId);
        if (project && project.name !== newName.trim()) {
            project.name = newName.trim();
            this.projectManager.saveProject(project);

            // 更新侧边栏中的项目名称
            if (this.sidebar) {
                this.sidebar.updateProjectName(this.currentProjectId, newName.trim());
            }

        }
    },

    /**
     * 更新撤销/重做按钮状态
     */
    updateUndoRedoButtons() {
        if (!this.canvasManager) return;

        const undoBtn = document.getElementById('tool-undo');
        const redoBtn = document.getElementById('tool-redo');

        const canUndo = this.canvasManager.canUndo();
        const canRedo = this.canvasManager.canRedo();

        if (undoBtn) {
            undoBtn.disabled = !canUndo;
        }
        if (redoBtn) {
            redoBtn.disabled = !canRedo;
        }
    },

    /**
     * 设置活动工具
     * @param {string} tool - 工具类型
     * @param {HTMLElement} btn - 按钮元素
     */
    setActiveTool(tool, btn) {
        if (this.canvasManager) {
            this.canvasManager.setTool(tool);
        }

        // 更新按钮样式
        const toolButtons = document.querySelectorAll('.tool-btn');
        toolButtons.forEach(b => {
            b.classList.remove('bg-primary', 'text-white', 'shadow-sm');
            b.classList.add('text-[#9dabb9]');
        });

        if (btn) {
            btn.classList.remove('text-[#9dabb9]');
            btn.classList.add('bg-primary', 'text-white', 'shadow-sm');
        }

        // 控制重置序号按钮的显示/隐藏
        const resetStepsBtn = document.getElementById('tool-reset-steps');
        if (resetStepsBtn) {
            if (tool === ToolType.STEP) {
                resetStepsBtn.classList.remove('hidden');
            } else {
                resetStepsBtn.classList.add('hidden');
            }
        }
    },

    /**
     * 设置活动颜色
     * @param {string} color - 颜色值
     * @param {HTMLElement} picker - 颜色选择器元素
     */
    setActiveColor(color, picker) {
        if (this.canvasManager) {
            this.canvasManager.setColor(color);
        }

        // 更新颜色选择器样式
        const colorPickers = document.querySelectorAll('.color-picker');
        colorPickers.forEach(p => {
            p.classList.remove('ring-2', 'ring-white/20');
        });

        if (picker) {
            picker.classList.add('ring-2', 'ring-white/20');
        }
    },

    /**
     * 根据选择更新工具栏
     * @param {Object|null} element - 选中的元素
     */
    updateToolbarForSelection(element) {
        // 显示/隐藏文本元素工具（只对文本元素显示）
        const textElementTools = document.getElementById('text-element-tools');
        if (textElementTools) {
            if (element && element.type === 'text') {
                textElementTools.classList.remove('hidden');
            } else {
                textElementTools.classList.add('hidden');
            }
        }

        if (!element) return;

        // 更新颜色选择器
        const colorPickers = document.querySelectorAll('.color-picker');
        colorPickers.forEach(p => {
            p.classList.remove('ring-2', 'ring-white/20');
            if (p.dataset.color === element.style.color) {
                p.classList.add('ring-2', 'ring-white/20');
            }
        });

        // 只对文本元素更新字体设置
        if (element.type === 'text') {
            // 更新字体选择器
            if (element.style.fontFamily) {
                const fontFamily = document.getElementById('font-family');
                if (fontFamily) {
                    fontFamily.value = element.style.fontFamily;
                }
            }

            // 更新字体大小
            if (element.style.fontSize) {
                const fontSize = document.getElementById('font-size');
                if (fontSize) {
                    fontSize.value = element.style.fontSize;
                }
            }
        }
    },

    /**
     * 加载已保存的绘制元素和分割线
     */
    loadSavedDrawingElements() {
        if (!this.currentProjectId || !this.projectManager || !this.canvasManager) return;

        const project = this.projectManager.loadProject(this.currentProjectId);
        if (project) {
            // 加载绘制元素
            if (project.drawingElements) {
                this.canvasManager.loadElements(project.drawingElements);
            }
            // 加载分割线
            if (project.dividerLines) {
                this.canvasManager.loadDividerLines(project.dividerLines);
            }
        }
    }
};
