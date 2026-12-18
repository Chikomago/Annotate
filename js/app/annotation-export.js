'use strict';

const AppAnnotationExport = {
    /**
     * 初始化导出按钮
     */
    initExportButton() {
        const exportBtn = document.getElementById('export-btn');
        if (!exportBtn) return;

        exportBtn.addEventListener('click', () => {
            this.handleExport();
        });
    },

    /**
     * 处理导出
     * 需求: 9.1
     */
    async handleExport() {
        debugLogger.call('handleExport', { projectId: this.currentProjectId });
        debugLogger.step('开始导出项目');

        if (!this.currentProjectId) {
            debugLogger.logError('导出失败：未选择项目');
            await modalDialog.alert('请先选择一个项目');
            debugLogger.return('handleExport', false);
            return;
        }

        try {
            const templateResponse = await fetch('/api/export/template');
            if (!templateResponse.ok) throw new Error('无法读取模板状态');
            const template = await templateResponse.json();
            if (!template.uploaded) {
                document.querySelector('.export-notification')?.remove();
                const goToSettings = await modalDialog.confirm('请先在设置中上传 Word 模板。现在前往设置？', '缺少模板');
                if (goToSettings) this.router.navigate('settings');
                debugLogger.return('handleExport', false);
                return;
            }
        } catch (error) {
            this.showExportNotification('error', '无法检查模板，请确认服务已启动');
            debugLogger.return('handleExport', false);
            return;
        }

        // 浏览器数据库异常时不能让导出按钮无限等待。
        debugLogger.step('加载项目数据');
        const storedProject = this.projectManager.loadProject(this.currentProjectId);
        if (!storedProject) {
            await modalDialog.alert('项目数据无法读取');
            debugLogger.return('handleExport', false);
            return;
        }
        let imageLoadTimer;
        let project;
        try {
            project = await Promise.race([
                this.projectManager.loadProjectWithImage(this.currentProjectId),
                new Promise(resolve => {
                    imageLoadTimer = setTimeout(() => resolve(null), 5000);
                })
            ]);
        } catch (error) {
            debugLogger.logError('图像读取失败', { error: error.message });
        } finally {
            clearTimeout(imageLoadTimer);
        }
        project ||= storedProject;

        let exportData;
        try {
            exportData = this.collectExportData(project);
        } catch (error) {
            this.showExportNotification('error', '读取标注内容失败: ' + error.message);
            debugLogger.return('handleExport', false);
            return;
        }
        if (!project.imageData) {
            const hasText = exportData.textBoxes.some(box => box.content?.trim());
            if (!hasText) {
                await modalDialog.alert('没有可导出的图像或文字');
                debugLogger.return('handleExport', false);
                return;
            }
            if (project.imageInIndexedDB) {
                const confirmed = await modalDialog.confirm('图像暂时无法从浏览器存储读取。是否仅导出文字说明？');
                if (!confirmed) {
                    debugLogger.return('handleExport', false);
                    return;
                }
            }
        }

        debugLogger.checkpoint('项目数据加载成功', {
            projectId: project.id,
            projectName: project.name,
            hasImage: !!project.imageData
        });

        // 显示导出中提示
        this.showExportNotification('loading', '正在导出...');

        try {
            // 收集导出数据
            debugLogger.step('收集导出数据');
            // 添加图片质量参数
            const imageQuality = parseInt((globalThis.AnnoRecords || localStorage).getItem('imageQuality') || '85');
            exportData.imageQuality = imageQuality;
            exportData.templateDetails = {
                name: project.name,
                account: project.account,
                industry: project.industry,
                width: project.templateWidth ?? (project.sourceImageWidth || project.imageWidth),
                platforms: project.platforms
            };
            await this.restoreRichImagesForExport(exportData.textBoxes);

            debugLogger.checkpoint('导出数据收集完成', {
                projectName: exportData.projectName,
                dividerLineCount: exportData.dividerLines?.length || 0,
                textBoxCount: exportData.textBoxes?.length || 0,
                drawingElementCount: exportData.drawingElements?.length || 0,
                imageRegionCount: exportData.imageRegions?.length || 0,
                imageQuality: imageQuality,
                displaySize: {
                    width: exportData.displayWidth,
                    height: exportData.displayHeight
                }
            });

            // 调用后端API - 直接返回文件流
            debugLogger.step('调用后端导出API');
            exportData.desktopExport = Boolean(globalThis.window?.__TAURI_INTERNALS__);
            const response = await fetch('/api/export', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(exportData)
            });

            debugLogger.checkpoint('API响应', {
                status: response.status,
                ok: response.ok,
                statusText: response.statusText
            });

            if (response.ok && exportData.desktopExport) {
                const exported = await response.json();
                this.showExportNotification('success', '导出成功', exported.id);
                debugLogger.return('handleExport', true);
                return;
            }

            if (response.ok) {
                // 从响应头获取文件名
                const contentDisposition = response.headers.get('Content-Disposition');
                let filename = `${project.name || '未命名项目'}_模板说明.docx`;
                if (contentDisposition) {
                    const filenameMatch = contentDisposition.match(/filename\*?=['"]?(?:UTF-8'')?([^;\n"']+)/i);
                    if (filenameMatch && filenameMatch[1]) {
                        filename = decodeURIComponent(filenameMatch[1]);
                    }
                }

                debugLogger.step('下载文件', { filename });

                // 获取blob并触发下载
                const blob = await response.blob();
                const url = window.URL.createObjectURL(blob);
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                link.click();
                setTimeout(() => window.URL.revokeObjectURL(url), 1000);
                this.showExportNotification('success', '导出成功');
                debugLogger.logAction('导出项目成功', {
                    projectId: project.id,
                    projectName: project.name,
                    filename,
                    fileSize: blob.size
                });
                debugLogger.return('handleExport', true);
            } else {
                // 尝试解析错误信息
                const result = await response.json();
                if (result.code === 'TEMPLATE_MISSING') {
                    document.querySelector('.export-notification')?.remove();
                    const goToSettings = await modalDialog.confirm('请先在设置中上传 Word 模板。现在前往设置？', '缺少模板');
                    if (goToSettings) this.router.navigate('settings');
                    debugLogger.return('handleExport', false);
                    return;
                }
                debugLogger.logError('导出失败：API返回错误', {
                    status: response.status,
                    message: result.message
                });
                this.showExportNotification('error', result.message || '导出失败');
                debugLogger.return('handleExport', false);
            }
        } catch (error) {
            debugLogger.logError('导出失败：异常', {
                error: error.message,
                stack: error.stack
            });
            this.showExportNotification('error', '导出失败: ' + error.message);
            debugLogger.return('handleExport', false);
        }
    },

    /**
     * 收集导出数据
     * @param {Object} project - 项目数据
     * @returns {Object} 导出数据
     */
    async restoreRichImagesForExport(textBoxes) {
        for (const box of textBoxes) {
            if (!box.content?.includes('data-annotate-image-id')) continue;
            const container = document.createElement('div');
            container.innerHTML = box.content;
            for (const img of container.querySelectorAll('img[data-annotate-image-id]')) {
                const blob = await this.projectManager.loadRichImage(img.dataset.annotateImageId);
                if (!blob) throw new Error('富文本贴图无法读取，请检查浏览器数据');
                img.src = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(reader.error);
                    reader.readAsDataURL(blob);
                });
                img.removeAttribute('data-annotate-image-id');
            }
            box.content = container.innerHTML;
        }
    },

    collectExportData(project) {
        const exportData = {
            projectId: project.id,
            projectName: project.name || '未命名项目',
            imageData: project.imageData,
            imageRegions: [],
            textBoxes: [],
            dividerLines: [],
            drawingElements: [],
            displayWidth: null,
            displayHeight: null
        };

        // 获取当前显示的图像尺寸（用于坐标转换）
        const imageWrapper = document.getElementById('image-wrapper');
        if (imageWrapper) {
            exportData.displayWidth = imageWrapper.clientWidth;
            exportData.displayHeight = imageWrapper.clientHeight;
        }

        // 收集分割线数据和绘制元素
        if (this.canvasManager) {
            exportData.dividerLines = this.canvasManager.exportDividerLines();
            exportData.imageRegions = this.canvasManager.getImageRegions();
            exportData.drawingElements = this.canvasManager.exportElements();
        } else {
            if (project.dividerLines) {
                exportData.dividerLines = project.dividerLines;
            }
            if (project.drawingElements) {
                exportData.drawingElements = project.drawingElements;
            }
            if (project.imageRegions) {
                exportData.imageRegions = project.imageRegions;
            }
        }

        // 收集富文本数据
        if (this.richTextManager) {
            exportData.textBoxes = this.richTextManager.exportTextBoxes().map(box => ({ ...box }));
        } else if (project.textBoxes) {
            exportData.textBoxes = project.textBoxes.map(box => ({ ...box }));
        }

        return exportData;
    },

    /**
     * 显示导出通知
     * @param {string} type - 通知类型 ('loading', 'success', 'error')
     * @param {string} message - 通知消息
     */
    showExportNotification(type, message, exportId, {folderOnly = false, channel = 'export'} = {}) {
        let stack = document.querySelector('.workbench-notifications');
        if (!stack) {
            stack = document.createElement('div');
            stack.className = 'workbench-notifications';
            document.body.append(stack);
        }
        stack.querySelector(`[data-notification="${channel}"]`)?.remove();

        const notification = document.createElement('div');
        notification.className = 'workbench-notification';
        notification.dataset.notification = channel;
        notification.dataset.state = type;
        notification.setAttribute('role', type === 'error' ? 'alert' : 'status');

        const icon = document.createElement('span');
        icon.className = 'material-symbols-outlined notification-icon';
        icon.setAttribute('aria-hidden', 'true');
        icon.textContent = {loading:'progress_activity', success:'check_circle', error:'error'}[type] || 'info';
        const content = document.createElement('div');
        content.className = 'notification-content';
        const text = document.createElement('p');
        text.textContent = message;
        content.append(text);
        notification.append(icon, content);

        let timer;
        const dismiss = () => {
            clearTimeout(timer);
            notification.classList.add('is-leaving');
            setTimeout(() => notification.remove(), 180);
        };
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'notification-close';
        close.setAttribute('aria-label', '关闭通知');
        close.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">close</span>';
        close.onclick = dismiss;
        if (type !== 'loading') notification.append(close);
        if (exportId) {
            const actions = document.createElement('div');
            actions.className = 'notification-actions';
            const exportActions = [['folder', 'folder_open', '打开文件夹']];
            if (!folderOnly) exportActions.push(['file', 'open_in_new', '打开文件']);
            for (const [action, symbol, label] of exportActions) {
                const control = document.createElement('button');
                control.type = 'button';
                const glyph = document.createElement('span');
                glyph.className = 'material-symbols-outlined';
                glyph.setAttribute('aria-hidden', 'true');
                glyph.textContent = symbol;
                control.append(glyph, document.createTextNode(label));
                control.onclick = async () => {
                    try {
                        const response = await fetch(`/api/runtime/exports/${exportId}/${action}`, {method:'POST'});
                        if (!response.ok) throw new Error((await response.json()).error);
                    } catch (error) {
                        this.showSaveNotification('error', error.message);
                    }
                };
                actions.append(control);
            }
            content.append(actions);
        }
        stack.append(notification);
        if (type !== 'loading') {
            const startTimer = () => { timer = setTimeout(dismiss, exportId ? 5000 : 3000); };
            notification.addEventListener('mouseenter', () => clearTimeout(timer));
            notification.addEventListener('mouseleave', startTimer);
            startTimer();
        }
    },

    /**
     * 加载已保存的文本框数据
     */
    loadSavedTextBoxes() {
        if (!this.currentProjectId || !this.projectManager || !this.richTextManager) return;

        const project = this.projectManager.loadProject(this.currentProjectId);

        if (project && project.textBoxes) {
            this.richTextManager.loadTextBoxes(project.textBoxes);
        }
    }
};
