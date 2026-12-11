const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
    const values = new Map();
    const storage = {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
    const context = { localStorage: storage, sessionStorage: storage, Date, console };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('js/business-projects.js', 'utf8') + '\nglobalThis.BusinessProjects = BusinessProjects;', context);
    vm.runInContext(fs.readFileSync('js/todos.js', 'utf8') + '\nglobalThis.TodoManager = TodoManager;', context);
    return { todos: context.TodoManager, business: context.BusinessProjects };
}

test('today summary shows actionable items due today in time order', () => {
    const { todos } = setup();
    const today = todos.today();
    todos.save([
        {id: 'late', title: '较晚事项', dueDate: today, dueTime: '18:00', done: false},
        {id: 'early', title: '较早事项', dueDate: today, dueTime: '09:00', done: false},
        {id: 'other', title: '其他日期事项', dueDate: '2099-01-01', done: false},
        {id: 'done', title: '已办', dueDate: today, done: true},
    ]);
    const summary = todos.summaryPanel();
    assert.match(summary, /今日待办/);
    assert.match(summary, /2 项未完成/);
    assert.match(summary, /data-today-todo="early"/);
    assert.ok(summary.indexOf('较早事项') < summary.indexOf('较晚事项'));
    assert.doesNotMatch(summary, /已办|其他日期事项/);
});

test('marking a todo complete persists and removes it from overview', () => {
    const { todos } = setup();
    todos.save([{ id: 'one', title: '制版复核', dueDate: todos.today(), done: false }]);
    assert.equal(todos.update('one', { done: true }), true);
    assert.equal(todos.read()[0].done, true);
    assert.equal(todos.pending().length, 0);
    assert.match(todos.view(), /制版复核/);
});

test('quick add saves a pending todo without opening a dialog', () => {
    const { todos } = setup();
    const html = todos.view();
    assert.match(html, /id="todo-quick-form"/);
    assert.match(html, /首行写事项，回车换行写备注/);
    assert.doesNotMatch(html, /data-business-action="new-todo"/);
    assert.equal(todos.addQuick({ title: '  核对模板  ', dueDate: '2026-11-12', projectId: 'biz-1' }), true);
    assert.equal(todos.read()[0].title, '核对模板');
    assert.equal(todos.read()[0].dueDate, '2026-11-12');
    assert.equal(todos.read()[0].done, false);
});

test('todo text and project labels are escaped', () => {
    const { todos, business } = setup();
    business.save([{ id: 'biz-1', company: '<公司>', brand: '品牌' }]);
    todos.save([{ id: 'one', title: '<script>', note: '<img>', projectId: 'biz-1', dueDate: todos.today(), done: false }]);
    const html = todos.view();
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;img&gt;/);
    assert.match(html, /&lt;公司&gt;/);
    assert.doesNotMatch(html, /<script>/);
});

test('calendar shows unfinished counts and a mark for fully completed days', () => {
    const { todos } = setup();
    todos.month = new Date(2026, 11, 1);
    todos.selected = '2026-12-07';
    const html = todos.calendar([
        {dueDate: '2026-12-07', done: false},
        {dueDate: '2026-12-07', done: false},
        {dueDate: '2026-12-07', done: true},
        {dueDate: '2026-12-08', done: true},
    ]);
    assert.match(html, /data-todo-day="2026-11-30"/);
    assert.match(html, /data-todo-day="2026-12-07"[^>]*2 项未完成，1 项已完成[^>]*aria-pressed="true"/);
    assert.match(html, /data-todo-day="2026-12-08"[^>]*>[^<]*<span>8<\/span><span class="todo-day-done"/);
});

test('relative dates roll into the next day, month and year', () => {
    const { todos } = setup();
    const endOfYear = new Date(2026, 11, 31, 23, 59);
    assert.equal(todos.relativeDate('today', endOfYear), '2026-12-31');
    assert.equal(todos.relativeDate('tomorrow', endOfYear), '2027-01-01');
    assert.equal(todos.relativeDate('nextWeek', endOfYear), '2027-01-04');
    const sunday = new Date(2027, 0, 3, 12);
    assert.equal(todos.relativeDate('weekend', sunday), '2027-01-03');
    assert.equal(todos.relativeDate('nextWeek', sunday), '2027-01-04');
});

test('a task is overdue only after its due date unless it is complete', () => {
    const { todos } = setup();
    const item = { dueDate: '2026-12-10', done: false };
    assert.equal(todos.statusOf(item, '2026-12-10'), 'pending');
    assert.equal(todos.statusOf(item, '2026-12-11'), 'overdue');
    assert.equal(todos.statusOf({...item, done: true}, '2026-12-11'), 'done');
    assert.equal(todos.statusOf({dueDate: '', done: false}, '2026-12-11'), 'pending');
});

test('timed tasks become overdue on their due day after the selected minute', () => {
    const { todos } = setup();
    const item = {dueDate: '2026-12-10', dueTime: '09:30', done: false};
    assert.equal(todos.statusOf(item, '2026-12-10', '09:29'), 'pending');
    assert.equal(todos.statusOf(item, '2026-12-10', '09:30'), 'pending');
    assert.equal(todos.statusOf(item, '2026-12-10', '09:31'), 'overdue');
    assert.equal(todos.scheduleTimestamp(item), new Date(2026, 11, 10, 9, 30).getTime());
});

test('weekend selects both days and next week selects Monday through Sunday', () => {
    const { todos } = setup();
    const sunday = new Date(2026, 11, 13, 12);
    assert.deepEqual(Array.from(todos.shortcutDates('weekend', sunday)), ['2026-12-12', '2026-12-13']);
    assert.deepEqual(Array.from(todos.shortcutDates('nextWeek', sunday)),
        ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    assert.match(todos.list([{id:'sun', title:'周日事项', dueDate:'2026-12-13'}, {id:'mon', title:'周一事项', dueDate:'2026-12-14'}], 'all', '', todos.shortcutDates('weekend', sunday)), /周日事项/);
});
