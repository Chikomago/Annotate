const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
    const saved = new Map();
    const context = {
        sessionStorage: { getItem: key => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) },
        BusinessProjects: {
            escape: value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])),
            shell: (title, action, content) => `${title}${action}${content}`,
            button: label => `<button>${label}</button>`,
            projects: () => [{ id: 'project-1', company: '甲', brand: '乙' }],
            projectName: project => `${project.company} · ${project.brand}`
        },
        BusinessContent: {
            entries: () => [
                { id: 'script-1', type: 'scripts', title: '常用话术', body: '内容' },
                { id: 'kb-1', type: 'knowledge', title: '流程', body: '知识', knowledgeType: '规范' }
            ],
            entryCard: entry => `<article data-content-card="${entry.id}">${entry.title}</article>`
        }
    };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync('js/resource-hub.js', 'utf8') + '\nglobalThis.ResourceHub = ResourceHub;', context);
    return { hub: context.ResourceHub, saved };
}

test('one resource entry has two tabs and one shared search and time filter', () => {
    const { hub } = setup();
    for (const tab of ['scripts', 'knowledge']) {
        const html = hub.view(tab);
        assert.match(html, /资料库/);
        assert.match(html, /话术/);
        assert.match(html, /知识库/);
        assert.doesNotMatch(html, /文件库/);
        assert.equal((html.match(/data-resource-search/g) || []).length, 1);
        assert.equal((html.match(/data-resource-time/g) || []).length, 1);
        assert.equal((html.match(/data-resource-filter/g) || []).length, 0);
    }
    assert.doesNotMatch(hub.view('knowledge'), /规范|全部类型/);
    assert.doesNotMatch(hub.view('files'), /甲 · 乙|全部项目/);
    assert.doesNotMatch(hub.view('files'), /file-library-panel/);
});

test('search text remains available after switching tabs', () => {
    const { hub, saved } = setup();
    saved.set(hub.searchKey, '流程');
    assert.match(hub.view('scripts'), /value="流程"/);
    assert.match(hub.view('knowledge'), /value="流程"/);
    assert.match(hub.view('files'), /value="流程"/);
});
