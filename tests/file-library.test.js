const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function createLibrary() {
    const context = {
        BusinessProjects: {
            escape: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
            shell: (title, action, body) => `${title}${action}${body}`,
            projects: () => [{ id: 'business-1', company: '公司', brands: ['品牌'] }],
            projectName: project => `${project.company} · ${project.brands.join('、')}`
        },
        Date
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('js/file-library.js', 'utf8') + '\nglobalThis.FileLibrary = FileLibrary;', context);
    return context.FileLibrary;
}

test('file library shows workspace chooser before any folder is selected', () => {
    const library = createLibrary();
    library.panel = { innerHTML: '' };
    library.root = '';
    library.render();
    assert.match(library.panel.innerHTML, /选择工作区/);
    assert.doesNotMatch(library.panel.innerHTML, /手动填写路径/);
});

test('file library renders disk files with standalone actions and escaped names', () => {
    const library = createLibrary();
    library.panel = { innerHTML: '' };
    library.root = '/tmp/library';
    library.current = '';
    library.items = [{ name: '<report>.xyz', path: '<report>.xyz', folder: false, size: 42, modified: 1, projectId: 'business-1' }];
    library.render();
    assert.match(library.panel.innerHTML, /&lt;report&gt;\.xyz/);
    assert.doesNotMatch(library.panel.innerHTML, /<report>/);
    for (const action of ['rename', 'move', 'delete']) assert.match(library.panel.innerHTML, new RegExp(`data-file-action="${action}"`));
    assert.doesNotMatch(library.panel.innerHTML, /关联项目|data-file-action="associate"/);
    assert.match(library.panel.innerHTML, /\/api\/files\/download/);
});
