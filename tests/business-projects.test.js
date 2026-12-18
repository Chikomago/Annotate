const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function storage() {
    const values = new Map();
    return {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
}

function setup() {
    const localStorage = storage();
    const sessionStorage = storage();
    const context = { localStorage, sessionStorage, Date, console };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('js/business-projects.js', 'utf8') + '\nglobalThis.BusinessProjects = BusinessProjects;', context);
    vm.runInContext(fs.readFileSync('js/business-content.js', 'utf8') + '\nglobalThis.BusinessContent = BusinessContent;', context);
    const tasks = [
        { id: 'task-1', businessProjectId: 'biz-1', mode: 'pim' },
        { id: 'task-2', businessProjectId: 'biz-1', mode: 'deep', taskStatus: 'completed' },
        { id: 'old-task', mode: 'pim' }
    ];
    const app = { projectManager: { listProjects: () => tasks } };
    return { business: context.BusinessProjects, content: context.BusinessContent, app, localStorage, sessionStorage };
}

test('one business project renders both PIM and deep tasks without changing old tasks', () => {
    const { business, app } = setup();
    assert.equal(business.tasks(app, 'biz-1').length, 2);
    const saved = business.save([{
        id: 'biz-1', company: '测试公司', brand: '品牌A', brandCount: 2,
        progress: '制版中', startDate: '2026-11-01', endDate: '2026-12-01'
    }]);
    assert.equal(saved, true);
    const detail = business.detailView(app, 'biz-1');
    assert.match(detail, /task-1/);
    assert.match(detail, /task-2/);
    assert.doesNotMatch(detail, /old-task/);
    assert.match(detail, /已完成/);
});

test('project content is escaped before rendering', () => {
    const { business, app } = setup();
    business.save([{ id: 'biz-1', company: '<img src=x>', brand: 'A', progress: '待启动' }]);
    const html = business.listView(app);
    assert.match(html, /&lt;img src=x&gt;/);
    assert.doesNotMatch(html, /<img src=x>/);
});

test('project list links the company name to details and edits the other visible fields inline', () => {
    const { business, app } = setup();
    business.save([{ id: 'biz-1', company: '甲', brand: '乙', brandCount: 2, account: '账号', system: '系统', nature: '常规', progress: '制版中', startDate: '2026-11-01', endDate: '2026-12-01' }]);
    const html = business.listView(app);
    for (const field of ['brands', 'brandCount', 'accounts', 'system', 'nature', 'progress', 'startDate', 'endDate']) {
        assert.match(html, new RegExp(`data-project-field="${field}"`));
    }
    assert.match(html, /data-project-name[^>]+href="#business-detail\?id=biz-1"/);
    assert.doesNotMatch(html, /查看项目详情/);
    assert.match(html, /data-project-id="biz-1"/);
});

test('multiple brands and accounts retain legacy single-value compatibility', () => {
    const { business, content, app } = setup();
    const project = { id: 'biz-1', company: '甲', brand: '旧品牌', account: '旧账号', progress: '待启动' };
    assert.deepEqual(Array.from(business.brands(project)), ['旧品牌']);
    assert.deepEqual(Array.from(business.accounts(project)), ['旧账号']);
    business.setCollections(project, ['品牌 A', '品牌 B', '品牌 A'], ['账号 1', '账号 2']);
    assert.equal(project.brandCount, 2);
    assert.equal(project.brand, '品牌 A');
    assert.equal(project.account, '账号 1');
    business.save([project]);
    assert.match(business.listView(app), /data-project-field="brands"[^>]*>品牌 A\n品牌 B<\/textarea>/);
    assert.match(business.detailView(app, 'biz-1'), /品牌 A、品牌 B/);
    assert.match(business.boardView(app, '', 'projects'), /账号 1、账号 2/);
});

test('project detail omits retired tabs', () => {
    const { business, app, sessionStorage } = setup();
    business.save([{ id: 'biz-1', company: '甲', brand: '乙' }]);
    sessionStorage.setItem('businessDetailTab:biz-1', 'files');
    const html = business.detailView(app, 'biz-1');
    assert.doesNotMatch(html, /business-linked-files/);
    assert.doesNotMatch(html, /data-business-tab=/);
    assert.match(html, /制版任务/);
});

test('brand and account collections keep unique, trimmed entries', () => {
    const { business } = setup();
    const project = {};
    business.setCollections(project, [' 品牌 A ', '品牌 B', '品牌 A', ''], [' 账号 1 ', '账号 2', '账号 1']);
    assert.deepEqual(Array.from(business.brands(project)), ['品牌 A', '品牌 B']);
    assert.deepEqual(Array.from(business.accounts(project)), ['账号 1', '账号 2']);
    assert.equal(project.brandCount, 2);
});

test('custom progress labels are retired and projects fall back to pending', () => {
    const { business, app } = setup();
    business.saveLabels({nature: ['常规'], progress: ['按时']});
    business.save([{id: 'biz-1', company: '甲', brand: '乙', progress: '按时'}]);
    assert.equal(business.labels().progress.includes('按时'), false);
    assert.doesNotMatch(business.boardView(app, '', 'projects'), /按时/);
    assert.equal(business.find('biz-1').progress, '待启动');
});

test('old project notes migrate into independent entries without deleting source data', () => {
    const { business, content, app, sessionStorage } = setup();
    business.save([
        { id: 'biz-1', company: '甲', brand: '乙', content: { requirements: '尺码要求', scripts: '沟通话术' } },
        { id: 'biz-2', company: '丙', brand: '丁', content: { requirements: '另一项目' } }
    ]);
    assert.equal(content.migrateProjectNotes(), true);
    assert.equal(content.migrateProjectNotes(), true);
    assert.equal(content.entries().length, 3);
    assert.equal(content.entries().filter(entry => entry.type === 'requirements' && entry.projectId === 'biz-1').length, 1);
    assert.equal(content.entries().find(entry => entry.type === 'scripts').projectId, null);
    assert.equal(business.find('biz-1').content.scripts, '沟通话术');
    sessionStorage.setItem('businessDetailTab:biz-1', 'requirements');
    const requirements = business.detailView(app, 'biz-1');
    assert.match(requirements, /甲 · 乙/);
    assert.doesNotMatch(requirements, /沟通话术/);
    assert.doesNotMatch(requirements, /另一项目/);
    assert.match(content.entryCard(content.entries().find(entry => entry.type === 'scripts')), /沟通话术/);
});

test('retired requirement records remain saved and are hidden in project detail', () => {
    const { business, content, app } = setup();
    business.save([{ id: 'biz-1', company: '甲', brand: '乙' }]);
    const entry = { id: 'req-1', type: 'requirements', title: '关联需求', body: '规格', projectId: 'biz-1' };
    content.save([entry]);
    assert.equal(content.entries()[0].title, entry.title);
    assert.doesNotMatch(business.detailView(app, 'biz-1'), /关联需求/);
});

test('board has one lane per configured progress stage', () => {
    const { business, app } = setup();
    assert.equal((business.boardView(app, '', 'projects').match(/data-drop-progress=/g) || []).length, business.labels().progress.length);
});

test('knowledge cards keep existing image references without a type badge', () => {
    const { content } = setup();
    const html = content.entryCard({ id: 'kb-1', type: 'knowledge', title: '规则', body: '内容',
        knowledgeType: '流程', images: [{id: 'rich_sample', name: '示意图'}] });
    assert.doesNotMatch(html, /流程/);
    assert.match(html, /data-knowledge-image="rich_sample"/);
});

test('production board preserves legacy active tasks and renders the acceptance stage', () => {
    const { business, app } = setup();
    app.projectManager.listProjects = () => [
        {id: 'legacy', name: '旧任务'},
        {id: 'review', name: '对版样例', taskStatus: 'review'},
        {id: 'acceptance', name: '验收样例', taskStatus: 'acceptance'},
        {id: 'done', name: '已完成样例', taskStatus: 'completed'}
    ];
    const html = business.boardView(app);
    for (const [stage, id] of [['review', 'review'], ['active', 'legacy'], ['acceptance', 'acceptance'], ['completed', 'done']]) {
        assert.match(html, new RegExp('data-task-lane="' + stage + '"[^]*?data-task-card="' + id + '"'));
    }
});

test('task-only stages are absent from the project board and older projects appear under blueprint', () => {
    const { business, app } = setup();
    business.save([
        {id: 'legacy-acceptance', company: '甲', progress: '待验收'},
        {id: 'legacy-production', company: '乙', progress: '制版中'}
    ]);
    business.saveLabels({progress: ['待验收', '制版中']});
    const board = business.boardView(app, '', 'projects');
    assert.doesNotMatch(board, /data-drop-progress="(?:待验收|制版中)"/);
    for (const id of ['legacy-acceptance', 'legacy-production']) {
        assert.equal(business.find(id).progress, '蓝图');
        assert.match(board, new RegExp(`data-drop-progress="蓝图"[^]*?data-drag-project="${id}"`));
    }
    assert.match(business.boardView(app, '', 'tasks'), /data-task-lane="active"[^]*?制版中/);
});

test('trend switches between project and production task timestamps', () => {
    const { business } = setup();
    const projects = [{startDate: '2026-01-01', completedAt: '2026-02-01', progress: '已结项'}];
    const tasks = [
        {createdAt: '2026-03-01', completedAt: '2026-04-01', taskStatus: 'completed'},
        {createdAt: '2025-03-01', completedAt: '2026-04-01', taskStatus: 'acceptance'}
    ];
    const projectMonths = business.trendMonths(2026, projects, tasks, false);
    const taskMonths = business.trendMonths(2026, projects, tasks, true);
    assert.equal(projectMonths[0].starts, 1);
    assert.equal(projectMonths[1].ends, 1);
    assert.equal(taskMonths[0].starts, 0);
    assert.equal(taskMonths[2].starts, 1);
    assert.equal(taskMonths[3].ends, 1);
});
