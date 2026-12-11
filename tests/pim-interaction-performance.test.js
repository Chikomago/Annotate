const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../js/canvas-manager.js'), 'utf8');
const listeners = new Map();
const context = vm.createContext({
    document: {
        addEventListener(type, callback) { listeners.set(type, callback); },
        removeEventListener(type) { listeners.delete(type); }
    },
    debugLogger: new Proxy({}, { get: () => () => {} })
});
const CanvasManager = vm.runInContext(`${source}\nCanvasManager`, context);

test('dragging a divider commits region sync once on release', () => {
    const divider = { id: 'divider_1', yPosition: 100, isDragging: false };
    const manager = Object.create(CanvasManager.prototype);
    manager.dividerLines = new Map([[divider.id, divider]]);
    manager.getImageHeight = () => 1000;
    manager.renderDividerLine = () => {};
    let changes = 0;
    manager.notifyDividerChange = () => { changes++; };

    manager.startDividerDrag(divider, { clientY: 100 });
    for (const y of [110, 120, 130]) listeners.get('mousemove')({ clientY: y });
    assert.equal(divider.yPosition, 130);
    assert.equal(changes, 0);
    listeners.get('mouseup')();
    assert.equal(changes, 1);
    assert.equal(divider.isDragging, false);
});

test('scroll sync writes once per animation frame', () => {
    const frames = [];
    const makeScroller = () => {
        const handlers = new Map();
        let top = 0;
        let writes = 0;
        return {
            scrollHeight: 3000,
            clientHeight: 500,
            handlers,
            get scrollTop() { return top; },
            set scrollTop(value) { top = value; writes++; },
            get writes() { return writes; },
            addEventListener(type, callback) { handlers.set(type, callback); },
            removeEventListener(type) { handlers.delete(type); }
        };
    };
    const canvas = makeScroller();
    const text = makeScroller();
    const scripts = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
    const appSource = [...scripts.matchAll(/src="(js\/app(?:\/[\w-]+)?\.js)(?:\?[^"]*)?"/g)]
        .map(([, file]) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
    const appContext = vm.createContext({
        window: {},
        document: {
            addEventListener() {},
            getElementById(id) { return id === 'canvas-container' ? canvas : text; }
        },
        requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
        cancelAnimationFrame() {}
    });
    const App = vm.runInContext(`${appSource}\nApp`, appContext);
    const app = Object.create(App.prototype);
    app.initScrollSync();
    for (let i = 1; i <= 10; i++) {
        canvas.scrollTop = i * 20;
        canvas.handlers.get('scroll')();
    }
    assert.equal(text.writes, 0);
    frames.shift()();
    assert.equal(text.writes, 1);
    canvas.scrollTop = 400;
    frames.shift()();
    frames.shift()();
    assert.equal(text.writes, 2);
});
