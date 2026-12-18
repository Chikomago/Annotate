/**
 * 图像标注系统 - 主应用入口
 * 需求: 3.1, 3.2, 3.3, 3.4
 */

// 检查必需的类是否已加载
(function checkDependencies() {
    const requiredClasses = [
        'DebugLogger',
        'Router',
        'Sidebar',
        'ProjectManager',
        'ImageUploader',
        'CanvasManager',
        'RichTextManager',
        'AutoSaveManager',
        'DataSerializer',
        'ModalDialog'
    ];

    const missing = requiredClasses.filter(className => typeof window[className] === 'undefined');

    if (missing.length > 0) {
    } else {
    }
})();

// 全局应用实例
let app = null;

class App {
    constructor() {
        this.router = null;
        this.sidebar = null;
        this.projectManager = null;
        this.imageUploader = null;
        this.autoSaveManager = null;
        this.currentProjectId = null;
        this.deepCanvasManager = null;
        this.initialized = false;

        // 图像缓存，避免切换页面时重复加载
        this.imageCache = new Map(); // projectId -> { imageData, width, height }

        // 每个项目有自己的 CanvasManager 和 RichTextManager 实例
        this.projectManagers = new Map(); // projectId -> { canvasManager, richTextManager }
    }

    /**
     * 获取当前项目的 CanvasManager
     */
    get canvasManager() {
        const managers = this.getCurrentProjectManagers();
        return managers ? managers.canvasManager : null;
    }

    /**
     * 设置当前项目的 CanvasManager
     */
    set canvasManager(value) {
        const managers = this.getOrCreateProjectManagers(this.currentProjectId);
        if (managers) {
            managers.canvasManager = value;
        }
    }

    /**
     * 获取当前项目的 RichTextManager
     */
    get richTextManager() {
        const managers = this.getCurrentProjectManagers();
        return managers ? managers.richTextManager : null;
    }

    /**
     * 设置当前项目的 RichTextManager
     */
    set richTextManager(value) {
        const managers = this.getOrCreateProjectManagers(this.currentProjectId);
        if (managers) {
            managers.richTextManager = value;
        }
    }

    /**
     * 初始化应用
     */
    init() {
        if (this.initialized) return;

        // 初始化项目管理器
        this.initProjectManager();
        this.projectManager?.migrateWorkspaceAssets?.().catch(console.error);
        BusinessContent.migrateProjectNotes();

        // 初始化自动保存管理器
        this.initAutoSaveManager();

        // 初始化侧边栏
        this.initSidebar();

        // 初始化路由
        this.initRouter();

        // 初始化全局事件监听器
        this.initGlobalEventListeners();

        this.initialized = true;
        StickyNotes.restore();
    }

    /**
     * 初始化全局事件监听器
     */
    initGlobalEventListeners() {
        // 使用事件委托处理重置序号按钮点击
        document.body.addEventListener('click', (e) => {
            const resetBtn = e.target.closest('#tool-reset-steps');
            if (resetBtn) {
                e.stopPropagation();
                e.preventDefault();

                if (this.canvasManager) {
                    try {
                        const count = this.canvasManager.resetStepCounter();
                        this.showSaveNotification('success', count > 0 ? `已重置 ${count} 个步骤的序号` : '步骤计数器已重置为 1');
                    } catch (error) {
                        console.error('Reset failed:', error);
                        this.showSaveNotification('error', '重置失败，请查看控制台日志');
                    }
                } else {
                    console.error('CanvasManager not found');
                    this.showSaveNotification('error', '未找到画布管理器');
                }
            }
        });
    }

    /**
     * 初始化路由系统
     */
    initRouter() {
        this.router = new Router();

        // 设置页面容器
        const pageContainer = document.getElementById('page-container');
        if (pageContainer) {
            this.router.setContainer(pageContainer);
        }

        // 注册路由
        this.router.registerRoutes({
            'home': () => BusinessProjects.view('home', this),
            'business-projects': () => BusinessProjects.view('list', this),
            'business-board': params => BusinessProjects.view('board', this, params),
            'business-detail': (params) => BusinessProjects.view('detail', this, params),
            'resources': (params) => ResourceHub.view(params.tab, this),
            'scripts': () => ResourceHub.view('scripts'),
            'knowledge': () => ResourceHub.view('knowledge'),
            'sticky-notes': () => StickyNotes.view(),
            'todos': () => TodoManager.view(),
            'settings': () => Pages.settings(),
            'annotation': (params) => {
                const task = this.projectManager?.loadProject(params.id);
                return task?.mode === 'deep' ? Pages.deepCanvas(params) : Pages.annotation(params);
            }
        });

        PluginHub.install(this.router, pageContainer);

        // 监听路由变化，更新导航高亮
        this.router.onNavigate((pageName, _previousPage, params) => {
            // 更新侧边栏高亮
            if (this.sidebar) {
                this.sidebar.highlightActive(pageName, params);
            }
            this.onPageChange(pageName, params);
        });

        // 手动触发初始路由
        this.router.reload();
    }

    /**
     * 初始化侧边栏
     */
    initSidebar() {
        const sidebarElement = document.getElementById('sidebar');
        if (!sidebarElement) return;

        this.sidebar = new Sidebar(sidebarElement);

        // 设置新建入口
        this.sidebar.onNewProject(() => {
            BusinessProjects.showCreateDialog(this);
        });

        // 设置导航回调
        this.sidebar.onNavigate((pageName, params) => {
            if (this.router) {
                this.router.navigate(pageName, params);
            }
        });

        // 加载已保存的项目列表
        this.loadProjectList();
    }

    /**
     * 加载项目列表
     * 需求: 3.3
     */
    loadProjectList() {
        if (!this.sidebar) return;

        let projects = [];

        // 优先使用ProjectManager
        if (this.projectManager) {
            const allProjects = this.projectManager.listProjects();
            projects = allProjects.filter(p => !p.annotationRemoved).map(p => ({
                id: p.id,
                name: p.name,
                mode: p.mode || 'pim',
                updatedAt: p.updatedAt
            }));
        } else {
            // 回退到直接读取LocalStorage
            const projectsData = (globalThis.AnnoRecords || localStorage).getItem('projects');
            if (projectsData) {
                try {
                    const projectsObj = JSON.parse(projectsData);
                    projects = Object.values(projectsObj).map(p => ({
                        id: p.id,
                        name: p.name,
                        mode: p.mode || 'pim',
                        updatedAt: p.updatedAt
                    }));
                    // 按更新时间排序
                    projects.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
                } catch (e) {
                }
            }
        }

        this.sidebar.updateProjectList(projects);
    }

    /**
     * 页面切换回调
     */
    onPageChange(pageName, params) {
        TodoManager.stopClock();
        ResourceHub.closeAccountPicker?.();
        this.disposePasswordVault?.();
        this.disposePasswordVault = null;
        this.disposeDeliveryLibrary?.();
        this.disposeDeliveryLibrary = null;
        this.imageUploadProgressListener?.abort();
        this.homeAbortController?.abort();
        this.homeAbortController = pageName === 'home' ? new AbortController() : null;
        if (this.deepCanvasManager) {
            this.pendingDeepSave = this.deepCanvasManager.destroy();
            this.deepCanvasManager = null;
        }
        const isDeep = pageName === 'annotation' && this.projectManager?.loadProject(params?.id)?.mode === 'deep';
        if (isDeep && this._globalHotkeyHandler) {
            document.removeEventListener('keydown', this._globalHotkeyHandler);
            this._globalHotkeyHandler = null;
        }
        // 更新当前项目ID
        if (pageName === 'annotation' && params && params.id) {
            this.currentProjectId = params.id;
            // 设置自动保存的项目ID并启动
            if (this.autoSaveManager && !isDeep) {
                this.autoSaveManager.setProjectId(params.id);
                this.autoSaveManager.start();
            } else if (this.autoSaveManager) {
                this.autoSaveManager.setProjectId(null);
                this.autoSaveManager.stop();
            }
        } else {
            this.currentProjectId = null;
            // 停止自动保存
            if (this.autoSaveManager) {
                this.autoSaveManager.setProjectId(null);
                this.autoSaveManager.stop();
            }
        }

        // 根据页面类型执行特定初始化
        switch (pageName) {
            case 'home':
                BusinessProjects.bind('home', this);
                break;
            case 'business-projects':
                BusinessProjects.bind('list', this);
                break;
            case 'business-board':
                BusinessProjects.bind('board', this);
                break;
            case 'business-detail':
                BusinessProjects.bind('detail', this, params);
                break;
            case 'resources':
                ResourceHub.bind(params.tab, this);
                break;
            case 'scripts':
                ResourceHub.bind('scripts', this);
                break;
            case 'knowledge':
                ResourceHub.bind('knowledge', this);
                break;
            case 'sticky-notes':
                StickyNotes.bind(this);
                break;
            case 'todos':
                TodoManager.bind(this);
                break;
            case 'annotation':
                if (this.projectManager?.loadProject(params?.id)?.annotationRemoved) {
                    this.router.navigate('business-board', {tab: 'tasks'});
                    break;
                }
                if (isDeep) this.initDeepCanvasPage(params);
                else this.initAnnotationPage(params);
                break;
            case 'settings':
                this.initSettingsPage();
                break;
        }
    }

    /**
     * HTML转义
     * @param {string} text - 原始文本
     * @returns {string} 转义后的文本
     * @private
     */
    _escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * 获取当前项目
     */
    getCurrentProject() {
        if (!this.currentProjectId || !this.projectManager) return null;
        return this.projectManager.loadProject(this.currentProjectId);
    }

    /**
     * 获取路由实例
     */
    getRouter() {
        return this.router;
    }

    /**
     * 获取侧边栏实例
     */
    getSidebar() {
        return this.sidebar;
    }

    /**
     * 获取项目管理器实例
     */
    getProjectManager() {
        return this.projectManager;
    }

    /**
     * 获取富文本管理器实例
     */
    getRichTextManager() {
        return this.richTextManager;
    }

    /**
     * 获取画布管理器实例
     */
    getCanvasManager() {
        return this.canvasManager;
    }

    /**
     * 获取自动保存管理器实例
     */
    getAutoSaveManager() {
        return this.autoSaveManager;
    }
}

for (const methods of [
    AppProjectPersistence,
    AppStatistics,
    AppAnnotation,
    AppAnnotationText,
    AppAnnotationExport,
    AppAnnotationImages,
    AppSettings,
    AppHotkeys,
]) {
    for (const [name, method] of Object.entries(methods)) {
        Object.defineProperty(App.prototype, name, {value: method, writable: true, configurable: true});
    }
}

// 应用初始化
document.addEventListener('DOMContentLoaded', async () => {
    await globalThis.AnnoRecords?.init();
    await ResourceHub.initVaultStorage();
    app = new App();
    app.init();
    ResourceHub.publishVaultCatalog();
    ResourceHub.initVaultSession();

    const reloadButton = document.getElementById('window-reload');
    reloadButton?.addEventListener('click', async () => {
        reloadButton.disabled = true;
        try {
            if (app.currentProjectId) {
                if (app.isLoadingProject) {
                    app.showSaveNotification('error', '任务正在加载，加载完后再刷新');
                    return;
                }
                const saved = app.deepCanvasManager
                    ? await app.deepCanvasManager.saveNow()
                    : await app.performSave(app.currentProjectId);
                if (!saved) throw new Error('Task save failed');
                await globalThis.AnnoRecords?.flush('projects');
            }
            window.location.reload();
        } catch (error) {
            console.error(error);
            app.showSaveNotification('error', '任务保存失败，请检查数据目录后再刷新');
        } finally {
            reloadButton.disabled = false;
        }
    });
});

// 导出App类
if (typeof module !== 'undefined' && module.exports) {
    module.exports = App;
}
