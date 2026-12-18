'use strict';

const AppAnnotationImages = {
    /**
     * 初始化图像上传
     * 需求: 4.1, 4.2, 4.3, 4.6, 4.7, 4.9
     */
    initImageUpload() {
        const uploadZone = document.getElementById('image-upload-zone');
        const imageInput = document.getElementById('image-input');
        const imageDisplay = document.getElementById('image-display');
        const annotationImage = document.getElementById('annotation-image');
        const progressContainer = document.getElementById('upload-progress-container');
        const progressBar = document.getElementById('upload-progress-bar');
        const progressText = document.getElementById('upload-progress-text');
        const statusText = document.getElementById('upload-status-text');
        const sizeText = document.getElementById('upload-size-text');
        const errorContainer = document.getElementById('upload-error-container');
        const errorText = document.getElementById('upload-error-text');
        const retryBtn = document.getElementById('upload-retry-btn');

        if (!uploadZone || !imageInput) return;

        // 保存当前文件引用（用于重试）
        let currentFile = null;

        // 销毁之前的上传器实例
        if (this.imageUploader) {
            this.imageUploader.destroy();
        }

        // 创建新的ImageUploader实例
        this.imageUploader = new ImageUploader(uploadZone, {
            fileInput: imageInput,
            projectId: this.currentProjectId
        });

        // 隐藏错误提示的辅助函数
        const hideError = () => {
            if (errorContainer) {
                errorContainer.classList.add('hidden');
            }
            if (retryBtn) {
                retryBtn.classList.add('hidden');
            }
        };

        // 显示错误提示的辅助函数
        const showError = (message, showRetry = false) => {
            if (errorContainer && errorText) {
                errorContainer.classList.remove('hidden');
                errorText.textContent = message;
            }
            if (retryBtn) {
                if (showRetry) {
                    retryBtn.classList.remove('hidden');
                } else {
                    retryBtn.classList.add('hidden');
                }
            }
        };

        // 格式化文件大小
        const formatFileSize = (bytes) => {
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
        };

        // 设置上传成功回调
        this.imageUploader.onImageUpload(async (result) => {
            currentFile = null;
            const uploadedProjectId = result.projectId;
            const uploadedImageData = result.imageStored
                ? `/api/projects/${encodeURIComponent(uploadedProjectId)}/image`
                : result.imageData || result.imageUrl;
            const project = uploadedProjectId && this.projectManager?.loadProject(uploadedProjectId);
            if (!project || !uploadedImageData) return;
            Object.assign(project, {
                imageData: uploadedImageData,
                imageWidth: result.width,
                sourceImageWidth: result.sourceWidth || result.width,
                imageHeight: result.height,
                originalFormat: result.originalFormat,
                imageOnServer: result.imageStored === true
            });
            if (!await this.projectManager.saveProjectWithImage(project)) {
                this.showUploadNotification('error', '图像已导入，但保存失败，请检查数据目录');
                return;
            }
            this.imageCache.set(uploadedProjectId, {
                imageData: uploadedImageData,
                width: result.width,
                height: result.height
            });
            if (this.currentProjectId !== uploadedProjectId) return;
            if (!annotationImage?.isConnected) {
                await this.loadSavedImage();
                return;
            }

            // 隐藏进度条和错误提示
            if (progressContainer) {
                progressContainer.classList.add('hidden');
            }
            hideError();

            // 隐藏上传区域，显示图像
            if (uploadZone && imageDisplay && annotationImage) {
                uploadZone.classList.add('hidden');
                imageDisplay.classList.remove('hidden');

                // 确保图像初始隐藏，避免闪烁
                annotationImage.classList.add('opacity-0');
                annotationImage.classList.remove('opacity-100');

                // 图像加载完成后自动缩放
                annotationImage.onload = () => {
                    this.autoScaleImage(annotationImage, result.width, result.height);

                    // 缩放完成后显示图像
                    annotationImage.classList.remove('opacity-0');
                    annotationImage.classList.add('opacity-100');

                    // 初始化画布管理器的图像包装器
                    if (annotationImage.isConnected && this.currentProjectId === uploadedProjectId && this.canvasManager) {
                        const imageWrapper = document.getElementById('image-wrapper');
                        if (imageWrapper) {
                            this.canvasManager.setImageWrapper(imageWrapper);
                            this.canvasManager.setDisplaySize(imageWrapper.clientWidth, imageWrapper.clientHeight);
                            // 加载已保存的绘制元素
                            this.loadSavedDrawingElements();
                        }
                    }
                };
                annotationImage.onerror = () => {
                    imageDisplay.classList.add('hidden');
                    uploadZone.classList.remove('hidden');
                    this.showUploadNotification('error', '无法显示图像，请重新打开任务后再试');
                };
                annotationImage.src = this._annotationPreviewSource(
                    uploadedImageData, uploadedProjectId, result.imageStored
                );


            }

            // 显示成功通知
            this.showUploadNotification('success', '图像上传成功');
        });

        const uploadProjectId = this.currentProjectId;
        const renderProgress = progress => {
            if (!progress) {
                progressContainer?.classList.add('hidden');
                return;
            }
            const {percent, loaded, total} = progress;

            // 隐藏错误提示
            hideError();

            // 显示进度条
            if (progressContainer) {
                progressContainer.classList.remove('hidden');
            }
            if (progressBar) {
                progressBar.style.width = percent + '%';
                // 根据进度改变颜色
                progressBar.classList.remove('bg-yellow-500');
                progressBar.classList.add('bg-primary');
            }
            if (progressText) {
                progressText.textContent = percent + '%';
            }
            if (statusText) {
                statusText.textContent = percent === 100 ? '正在处理图片…' : '上传中…';
            }
            if (sizeText && loaded && total) {
                sizeText.textContent = `${formatFileSize(loaded)} / ${formatFileSize(total)}`;
            }
        };
        this.imageUploadProgressListener?.abort();
        this.imageUploadProgressListener = new AbortController();
        document.addEventListener('anno-image-upload-progress', ({detail}) => {
            if (detail.projectId === uploadProjectId && progressContainer?.isConnected) renderProgress(detail.progress);
        }, {signal: this.imageUploadProgressListener.signal});
        renderProgress(ImageUploader.activeProjects.get(uploadProjectId));

        // 设置重试回调
        this.imageUploader.onRetry((retryCount, maxRetries, errorMessage) => {

            if (statusText) {
                statusText.textContent = `重试中 (${retryCount}/${maxRetries})...`;
            }
            if (progressBar) {
                progressBar.classList.remove('bg-primary');
                progressBar.classList.add('bg-yellow-500');
            }
        });

        // 设置错误回调
        this.imageUploader.onError((error, errorType) => {
            currentFile = imageInput.files[0] || currentFile;

            // 隐藏进度条
            if (progressContainer) {
                progressContainer.classList.add('hidden');
            }
            if (progressBar) {
                progressBar.style.width = '0%';
            }

            // 根据错误类型决定是否显示重试按钮
            const canRetry = errorType === ImageUploader.ERROR_TYPES.NETWORK ||
                errorType === ImageUploader.ERROR_TYPES.TIMEOUT ||
                errorType === ImageUploader.ERROR_TYPES.SERVER;

            // 显示错误提示
            showError(error, canRetry && currentFile);

            // 显示错误通知
            this.showUploadNotification('error', error);
        });

        // 重试按钮事件
        if (retryBtn) {
            retryBtn.addEventListener('click', () => {
                if (currentFile && this.imageUploader) {
                    hideError();
                    this.imageUploader._processFile(currentFile);
                }
            });
        }

        // 检查是否有已保存的图像数据
        this.loadSavedImage();
    },

    /**
     * 显示上传通知
     * @param {string} type - 通知类型 ('success', 'error')
     * @param {string} message - 通知消息
     */
    showUploadNotification(type, message) {
        // 创建通知元素
        const notification = document.createElement('div');
        notification.className = `fixed top-4 right-4 z-50 px-4 py-3 rounded-lg shadow-lg flex items-center gap-2 transition-all duration-300 transform translate-x-full`;

        if (type === 'success') {
            notification.classList.add('bg-green-500', 'text-white');
            notification.innerHTML = `
                <span class="material-symbols-outlined text-[20px]">check_circle</span>
                <span class="text-sm font-medium">${message}</span>
            `;
        } else {
            notification.classList.add('bg-red-500', 'text-white');
            notification.innerHTML = `
                <span class="material-symbols-outlined text-[20px]">error</span>
                <span class="text-sm font-medium">${message}</span>
            `;
        }

        document.body.appendChild(notification);

        // 动画显示
        requestAnimationFrame(() => {
            notification.classList.remove('translate-x-full');
        });

        // 3秒后自动消失
        setTimeout(() => {
            notification.classList.add('translate-x-full');
            setTimeout(() => {
                notification.remove();
            }, 300);
        }, 3000);
    },

    /**
     * 自动缩放图像以铺满容器
     * 需求: 4.6, 4.7
     * @param {HTMLImageElement} img - 图像元素
     * @param {number} originalWidth - 原始宽度
     * @param {number} originalHeight - 原始高度
     */
    autoScaleImage(img, originalWidth, originalHeight) {
        const container = document.getElementById('canvas-container');
        const imageWrapper = document.getElementById('image-wrapper');
        const imageDisplay = document.getElementById('image-display');

        if (!container || !imageWrapper || !imageDisplay) return;

        // 获取容器尺寸
        const containerWidth = container.clientWidth;
        const containerHeight = container.clientHeight;

        // 计算缩放比例，使图像铺满容器宽度
        const scale = containerWidth / originalWidth;
        const newWidth = containerWidth;
        const newHeight = Math.floor(originalHeight * scale);

        // 设置图像显示区域铺满容器
        imageDisplay.style.width = '100%';
        imageDisplay.style.height = newHeight > containerHeight ? 'auto' : '100%';

        // 设置图像包装器尺寸
        imageWrapper.style.width = newWidth + 'px';
        imageWrapper.style.height = newHeight + 'px';

        // 图像铺满wrapper
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'fill';

    },

    /**
     * 加载已保存的图像
     */
    async loadSavedImage() {
        if (!this.currentProjectId || !this.projectManager) return;

        // === 关键：在任何 await 之前捕获当前项目 ID ===
        // await 期间用户可能切换到另一个项目，此时 this.currentProjectId 已改变。
        // 捕获后续在 await 恢复时用来比对，防止把 A 项目的数据加载进 B 项目的 canvas。
        const intendedProjectId = this.currentProjectId;

        // 先检查缓存（同步，无竞态问题）
        if (this.imageCache.has(this.currentProjectId)) {
            const cached = this.imageCache.get(this.currentProjectId);

            // 仍然需要加载项目数据（分割线、文本框等），但不加载图像
            const project = this.projectManager.loadProject(this.currentProjectId);
            if (project) {
                project.imageData = cached.imageData;
                project.imageWidth = cached.width;
                project.imageHeight = cached.height;
                this._displayImage(cached.imageData, cached.width, cached.height, project);
            }
            return;
        }

        // 使用异步方法加载项目（包含图像数据）
        const stored = this.projectManager.loadProject(intendedProjectId);
        const project = stored?.imageOnServer
            ? {...stored, imageData: `/api/projects/${encodeURIComponent(intendedProjectId)}/image`}
            : await this.projectManager.loadProjectWithImage(intendedProjectId);

        // === await 恢复后：检查用户是否已切换到其他项目 ===
        // 若已切换，丢弃本次加载结果，避免把旧项目的数据串进新项目的 CanvasManager。
        if (this.currentProjectId !== intendedProjectId) {
            return;
        }

        if (!project) {
            this.isLoadingProject = false;
            return;
        }

        if (project.imageData) {
            // 缓存图像数据
            this.imageCache.set(this.currentProjectId, {
                imageData: project.imageData,
                width: project.imageWidth,
                height: project.imageHeight
            });

            this._displayImage(project.imageData, project.imageWidth, project.imageHeight, project);
        } else {
            this.isLoadingProject = false;
        }
    },

    /**
     * 显示图像
     * @private
     */
    _annotationPreviewSource(imageData, projectId, stored) {
        return stored && projectId ? `/api/projects/${encodeURIComponent(projectId)}/image` : imageData;
    },

    _displayImage(imageData, imageWidth, imageHeight, project = null) {
        const uploadZone = document.getElementById('image-upload-zone');
        const imageDisplay = document.getElementById('image-display');
        const annotationImage = document.getElementById('annotation-image');

        if (uploadZone && imageDisplay && annotationImage) {
            uploadZone.classList.add('hidden');
            imageDisplay.classList.remove('hidden');

            // 确保图像初始隐藏，避免闪烁
            annotationImage.classList.add('opacity-0');

            // 在注册回调前，捕获当前时刻对应的 projectId 和管理器实例。
            // 这样即使用户在图像加载期间切换了项目，回调也不会操作错误的项目。
            const capturedProjectId = this.currentProjectId;
            const capturedCanvasManager = this.canvasManager;
            const capturedRichTextManager = this.richTextManager;

            // 图像加载完成后自动缩放并加载绘制元素
            annotationImage.onload = () => {
                // 若用户在图像加载期间切换了项目，丢弃此次回调，避免数据串台。
                if (this.currentProjectId !== capturedProjectId) {
                    return;
                }

                this.autoScaleImage(
                    annotationImage,
                    imageWidth || annotationImage.naturalWidth,
                    imageHeight || annotationImage.naturalHeight
                );

                // 缩放完成后显示图像
                annotationImage.classList.remove('opacity-0');
                annotationImage.classList.add('opacity-100');

                // 只在首次加载时加载绘制数据
                if (project) {
                    // 初始化画布管理器的图像包装器
                    if (capturedCanvasManager) {
                        const imageWrapper = document.getElementById('image-wrapper');
                        if (imageWrapper) {
                            capturedCanvasManager.setImageWrapper(imageWrapper);

                            const currentW = imageWrapper.clientWidth;
                            const currentH = imageWrapper.clientHeight;

                            // 只有当 CanvasManager 是空的时候才从存储加载数据
                            if (capturedCanvasManager && capturedCanvasManager.elements.size === 0) {
                                if (project.drawingElements && project.drawingElements.length > 0) {
                                    capturedCanvasManager.loadElements(project.drawingElements);
                                }
                                if (project.dividerLines && project.dividerLines.length > 0) {
                                    capturedCanvasManager.loadDividerLines(project.dividerLines);
                                }

                                // 元素坐标是保存时相对于 project.displayWidth/Height 的像素值。
                                // 先把 lastDisplaySize 还原为保存时的显示尺寸，再用
                                // syncDisplaySize 缩放到当前显示尺寸（处理滚动条等引起的差异）。
                                if (project.displayWidth && project.displayHeight) {
                                    capturedCanvasManager.lastDisplaySize = {
                                        width: project.displayWidth,
                                        height: project.displayHeight
                                    };
                                }
                                capturedCanvasManager.syncDisplaySize(currentW, currentH);

                                // 先加载保存的文本框数据（包含内容）
                                if (capturedRichTextManager && project.textBoxes && project.textBoxes.length > 0) {

                                    debugLogger.step('开始加载文本框数据');
                                    debugLogger.logTextBox('文本框数量', { count: project.textBoxes.length });

                                    capturedRichTextManager.loadTextBoxes(project.textBoxes);
                                    debugLogger.checkpoint('文本框加载完成', {
                                        loadedCount: capturedRichTextManager.textBoxes.size
                                    });


                                    // 等待DOM渲染完成后再同步区域高度
                                    requestAnimationFrame(() => {

                                        debugLogger.step('DOM渲染完成，开始同步区域高度');
                                        const regions = capturedCanvasManager.getImageRegions();
                                        debugLogger.checkpoint('获取区域数据', {
                                            regionCount: regions.length,
                                            regions: regions.map(r => ({ id: r.id, height: r.height }))
                                        });


                                        // 加载时跳过保存，避免覆盖刚加载的数据
                                        capturedRichTextManager.syncWithRegions(regions, true);


                                        debugLogger.checkpoint('区域同步完成', {
                                            finalTextBoxCount: capturedRichTextManager.textBoxes.size
                                        });
                                    });
                                } else if (capturedRichTextManager) {
                                    // 如果没有保存的文本框，直接同步区域
                                    debugLogger.step('没有保存的文本框，直接同步区域');
                                    const regions = capturedCanvasManager.getImageRegions();
                                    debugLogger.branch('是否有区域数据', regions && regions.length > 0, { regionCount: regions?.length });
                                    capturedRichTextManager.syncWithRegions(regions);
                                }
                            } else {
                                // 元素已在内存中（rebindContainer 路径）。
                                // 调用 syncDisplaySize 确保若显示尺寸有变化（如滚动条宽度引起的差异），
                                // 坐标能被正确比例缩放。若尺寸未变则为无操作。
                                capturedCanvasManager.syncDisplaySize(currentW, currentH);

                                // 图像加载完成后，重新同步区域高度（因为图像高度现在才是正确的）
                                if (capturedRichTextManager) {
                                    debugLogger.step('页面切换，重新同步区域高度');
                                    const regions = capturedCanvasManager.getImageRegions();
                                    debugLogger.checkpoint('获取区域数据（页面切换）', {
                                        regionCount: regions.length,
                                        imageHeight: capturedCanvasManager.getImageHeight()
                                    });
                                    // 页面切换时跳过保存，避免触发不必要的保存
                                    capturedRichTextManager.syncWithRegions(regions, true);
                                }
                            }
                        }
                    }

                    // 数据加载完成后，重置脏标记并恢复保存状态显示
                    if (this.autoSaveManager) {
                        this.autoSaveManager.isDirty = false;
                    }
                    this.restoreSaveStatus();

                    // 数据加载完成，允许保存
                    if (capturedRichTextManager) {
                        capturedRichTextManager.isLoading = false;
                    }
                }

                // 清除加载标志，允许保存
                this.isLoadingProject = false;
            };

            // 添加错误处理
            annotationImage.onerror = () => {
                if (this.currentProjectId !== capturedProjectId) return;
                this.isLoadingProject = false;
                imageDisplay.classList.add('hidden');
                uploadZone.classList.remove('hidden');
                this.showUploadNotification('error', '无法显示图像，请重新打开任务后再试');
            };
            annotationImage.src = this._annotationPreviewSource(
                imageData, capturedProjectId, project?.imageOnServer
            );
        } else {
            this.isLoadingProject = false;
        }
    }
};
