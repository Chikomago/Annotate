const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/deep-canvas-manager.js'), 'utf8');
const context = vm.createContext({});
const DeepCanvasManager = vm.runInContext(`${source}\nDeepCanvasManager`, context);

function managerFor(tool) {
    const manager = Object.create(DeepCanvasManager.prototype);
    manager.tool = tool;
    manager.objects = [];
    manager.view = { x: 0, y: 0, zoom: 1 };
    manager.canvas = {};
    manager.viewport = {
        focus() {}, setPointerCapture() {}, releasePointerCapture() {},
        hasPointerCapture() { return true; },
        getBoundingClientRect() { return { left: 0, top: 0 }; }
    };
    manager.defaultColor = '#287db4';
    manager.defaultStrokeWidth = 5;
    manager.defaultFontSize = 50;
    manager.finishTextEdit = () => {};
    manager.snapshot = () => {};
    manager.changed = () => {};
    manager.render = () => {};
    manager.startTextEdit = () => {};
    manager.updateStyleControls = () => {};
    manager.hitTest = () => null;
    manager.newId = () => `object_${manager.objects.length + 1}`;
    manager.setTool = value => { manager.tool = value; };
    return manager;
}

function pointer(manager, x, y) {
    return { target: manager.canvas, button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {} };
}

test('rectangle tool draws twice without being selected again', () => {
    const manager = managerFor('rectangle');
    for (const x of [10, 100]) {
        manager.pointerDown(pointer(manager, x, 10));
        manager.pointerMove(pointer(manager, x + 40, 50));
        manager.pointerUp(pointer(manager, x + 40, 50));
    }
    assert.equal(manager.tool, 'rectangle');
    assert.deepEqual(Array.from(manager.objects, object => object.type), ['rect', 'rect']);
});

test('text tool creates a second text object without being selected again', () => {
    const manager = managerFor('text');
    manager.pointerDown(pointer(manager, 10, 10));
    manager.pointerDown(pointer(manager, 100, 100));
    assert.equal(manager.tool, 'text');
    assert.deepEqual(Array.from(manager.objects, object => object.type), ['text', 'text']);
});

test('matching tools edit an existing object without creating a duplicate', () => {
    for (const [tool, type] of [['text', 'text'], ['rectangle', 'rect']]) {
        const manager = managerFor(tool);
        const object = {id: 'existing', type, x: 10, y: 10, w: 40, h: 30};
        manager.objects.push(object);
        manager.hitTest = DeepCanvasManager.prototype.hitTest;
        let edited;
        manager.startTextEdit = target => { edited = target; };
        manager.pointerDown(pointer(manager, 20, 20));
        assert.equal(manager.selectedId, object.id);
        assert.equal(manager.objects.length, 1);
        assert.equal(manager.draft, undefined);
        assert.equal(type === 'text' ? edited : manager.drag.object, object);
    }
});

test('automatic text layout uses the first text position and preserves heights', () => {
    const manager = managerFor('select');
    manager.objects = [
        {type: 'text', x: 80, y: 70},
        {type: 'image', x: 40, y: 20},
        {type: 'text', x: 100, y: 30},
    ];
    let snapshots = 0;
    manager.snapshot = () => { snapshots++; };
    manager.alignText();
    manager.alignText();
    assert.deepEqual(manager.objects.map(({x, y}) => [x, y]), [[80, 70], [40, 20], [80, 30]]);
    assert.equal(snapshots, 1);
});

test('manual and automatic saves create distinct history versions', async () => {
    const manager = managerFor('select');
    const calls = [];
    manager.viewReady = true;
    manager.project = {id: 'project_test'};
    manager.objects = [{type: 'text', text: '示例', x: 10, y: 20}];
    manager.writeQueue = Promise.resolve();
    manager.notify = () => {};
    manager.app = {
        showSaveNotification() {},
        projectManager: {
            async saveDeepScene() { return true; },
            saveProject() { return true; },
            async saveDeepSnapshot(id, scene, type) {
                calls.push([id, scene.objects[0].text, type]);
                return true;
            },
        },
    };
    assert.equal(await manager.saveNow('auto'), true);
    assert.equal(await manager.saveNow('manual'), true);
    assert.deepEqual(calls, [
        ['project_test', '示例', 'auto'],
        ['project_test', '示例', 'manual'],
    ]);
});

test('deleting canvas objects consumes navigation keys even after selection is cleared', () => {
    for (const type of ['rect', 'text', 'image']) {
        const manager = managerFor('select');
        manager.contextMenu = {hidden: true};
        manager.objects = [{id: 'selected', type}, {id: 'other', type: 'rect'}];
        manager.selectedId = 'selected';
        for (const key of ['Backspace', 'Delete']) {
            let prevented = false;
            let stopped = false;
            manager.keyDown({
                key, target: {matches: () => false},
                preventDefault() { prevented = true; },
                stopPropagation() { stopped = true; }
            });
            assert.equal(prevented, true);
            assert.equal(stopped, true);
            assert.deepEqual(Array.from(manager.objects, object => object.id), ['other']);
        }
    }
});

test('text editing survives a property click without a WebKit focus target', () => {
    const manager = managerFor('text');
    const control = {};
    manager.objectProperties = {contains: target => target === control};
    manager.pointerInProperties = true;
    assert.equal(manager.isPropertyFocus(null), true);
    assert.equal(manager.isPropertyFocus(control), true);
    assert.equal(manager.isPropertyFocus({}), false);
    manager.pointerInProperties = false;
    assert.equal(manager.isPropertyFocus(null), false);

    const object = {id: 'text', type: 'text', color: '#287db4'};
    manager.objects = [object];
    manager.selectedId = object.id;
    manager.editing = object;
    manager.editor = {focus() {}};
    manager.applyColor('#ff0000');
    assert.equal(object.color, '#ff0000');
});
