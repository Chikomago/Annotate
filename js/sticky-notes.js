if (!globalThis.__annoSticky && typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function') {
    globalThis.__annoSticky = (action, payload) =>
        globalThis.__TAURI_INTERNALS__.invoke('anno_sticky', {action, ...payload});
}

const StickyNotes = {
    prefix: 'sticky_note_',
    desktopPadId: '00000000-0000-4000-8000-000000000001',
    read(id) {
        try { return JSON.parse(localStorage.getItem(this.prefix + id) || 'null'); }
        catch (_) { return null; }
    },
    all() {
        const order = this.read(this.desktopPadId)?.order;
        const positions = new Map((Array.isArray(order) ? order : []).map((id, index) => [id, index]));
        return Object.keys(localStorage).filter(key => key.startsWith(this.prefix))
            .map(key => this.read(key.slice(this.prefix.length))).filter(note => note?.id && !note.containerOnly)
            .sort((a, b) => (positions.get(a.id) ?? Infinity) - (positions.get(b.id) ?? Infinity)
                || (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id));
    },
    write(id, changes) {
        const record = this.read(id);
        if (!record) return false;
        (globalThis.AnnoRecords || localStorage).setItem(this.prefix + id, JSON.stringify({...record, ...changes}));
        return true;
    },
    body(note) {
        return [note.title, note.body].filter(Boolean).join('\n');
    },
    remove(id) {
        if (id === this.desktopPadId) {
            this.write(id, {containerOnly: true, title: '', body: '', updatedAt: ''});
        } else {
            (globalThis.AnnoRecords || localStorage).removeItem(this.prefix + id);
        }
    },
    async import(note) {
        const body = this.body(note).trim();
        const title = body.split('\n')[0].slice(0, 80);
        if (!title) return '先写一点内容再导入';
        const storage = globalThis.AnnoRecords || localStorage;
        const key = 'businessContentV1';
        const entries = JSON.parse(storage.getItem(key) || '[]');
        const id = `note_import_${note.id}`;
        if (entries.some(entry => entry.id === id)) return '这张便签已导入知识库';
        await KnowledgeDocuments.request(encodeURIComponent(id), 'POST', {body, initialize: true});
        const latest = JSON.parse(storage.getItem(key) || '[]');
        if (latest.some(entry => entry.id === id)) return '这张便签已导入知识库';
        const now = new Date().toISOString();
        storage.setItem(key, JSON.stringify([...latest, {id, type: 'knowledge', title,
            body, createdAt: now, updatedAt: now}]));
        return '已导入知识库';
    },
    desktopState() {
        const prior = this.read(this.desktopPadId);
        if (prior && (prior.containerOnly || prior.title || prior.body || prior.updatedAt)) return prior;
        const state = {...prior, id: this.desktopPadId, title: '', body: '', containerOnly: true};
        (globalThis.AnnoRecords || localStorage).setItem(this.prefix + state.id, JSON.stringify(state));
        return state;
    },
    desktopNotes() {
        return this.all();
    },
    bindSorting(list, onReorder, onError) {
        let dragged;
        const row = event => event.target.closest('[data-note-id]');
        const dropTarget = target => list.querySelectorAll('[data-note-id]').forEach(item =>
            item.classList.toggle('note-drop-target', item === target));
        const move = (id, targetId) => {
            if (!id || !targetId || id === targetId) return;
            try {
                const order = this.all().map(note => note.id);
                const from = order.indexOf(id), to = order.indexOf(targetId);
                if (from < 0 || to < 0) return;
                order.splice(to, 0, order.splice(from, 1)[0]);
                this.desktopState();
                this.write(this.desktopPadId, {order});
                onReorder(id);
            } catch (_) { onError('顺序未保存，请检查数据目录'); }
        };
        list.addEventListener('pointerdown', event => {
            const grip = event.target.closest('[data-note-grip]');
            if (!grip || event.button !== 0) return;
            dragged = row(event)?.dataset.noteId;
            grip.setPointerCapture(event.pointerId);
        });
        const targetAt = event => document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-note-id]');
        list.addEventListener('pointermove', event => {
            if (!dragged) return;
            const target = targetAt(event);
            dropTarget(target?.dataset.noteId === dragged ? null : target);
        });
        list.addEventListener('pointerup', event => {
            if (!dragged) return;
            move(dragged, targetAt(event)?.dataset.noteId);
            dragged = null;
            dropTarget(null);
        });
        list.addEventListener('lostpointercapture', () => { dragged = null; dropTarget(null); });
        list.addEventListener('keydown', event => {
            const current = row(event);
            if (!current || !event.altKey || !event.target.closest('[data-note-grip]')) return;
            const neighbor = event.key === 'ArrowUp' ? current.previousElementSibling
                : event.key === 'ArrowDown' ? current.nextElementSibling : null;
            if (!neighbor) return;
            event.preventDefault();
            move(current.dataset.noteId, neighbor.dataset.noteId);
            [...list.querySelectorAll('[data-note-id]')].find(item =>
                item.dataset.noteId === current.dataset.noteId)?.querySelector('[data-note-grip]').focus();
        });
    },
    createDesktopNote() {
        const id = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const note = {id, title: '', body: '', createdAt, updatedAt: createdAt, desktop: true};
        (globalThis.AnnoRecords || localStorage).setItem(this.prefix + id, JSON.stringify(note));
        return note;
    },
    async open(note, restore = false) {
        if (!globalThis.__annoSticky) throw new Error('请在 macOS 或 Windows 版 Anno 中打开桌面便签');
        const state = this.desktopState();
        if (note) this.write(state.id, {activeId: note.id});
        await globalThis.__annoSticky('open', {id: state.id, frame: state.frame || note?.frame || null, focus: !restore, pinned: !!state.pinned});
        if (!restore) this.write(state.id, {desktopVisible: true});
    },
    restore() {
        if (!globalThis.__annoSticky) return;
        try {
            const notes = this.desktopNotes();
            const state = this.read(this.desktopPadId);
            if (state?.desktopVisible === false) return;
            const desktop = notes.filter(note => note.id !== this.desktopPadId || note.title || note.body || note.updatedAt);
            const selected = desktop.find(note => note.id === state?.activeId) || desktop[0];
            const visible = state?.desktopVisible ?? !!selected;
            if (typeof state?.desktopVisible !== 'boolean') {
                this.desktopState();
                this.write(this.desktopPadId, {desktopVisible: visible});
            }
            if (visible) this.open(selected, true).catch(console.error);
        } catch (error) { console.error('无法恢复桌面便签', error); }
    },
    view() {
        const state = this.read(this.desktopPadId);
        const visible = state?.desktopVisible ?? this.all().length > 0;
        const native = typeof globalThis.__annoSticky === 'function';
        return BusinessProjects.shell('便签', `<div class="sticky-management-actions">
            <label class="sticky-desktop-switch" ${native ? '' : 'title="请在桌面版 Anno 中使用"'}><input type="checkbox" role="switch" data-desktop-visible
                ${visible && native ? 'checked' : ''} ${native ? '' : 'disabled'}><span>显示在桌面</span></label>
            ${BusinessProjects.button('新建便签', 'new-note')}</div>`,
            '<div data-note-list class="sticky-notes-list"></div><p role="status" data-note-status class="sticky-note-status"></p>')
            .replace('class="workspace-page ', 'class="workspace-page sticky-management ');
    },
    bind() {
        const root = document.getElementById('business-root');
        const list = root.querySelector('[data-note-list]');
        const status = root.querySelector('[data-note-status]');
        const desktopSwitch = root.querySelector('[data-desktop-visible]');
        desktopSwitch.addEventListener('change', async () => {
            const enabled = desktopSwitch.checked;
            desktopSwitch.disabled = true;
            status.textContent = '';
            try {
                if (enabled) {
                    await this.open();
                } else {
                    await globalThis.__annoSticky('hide', {id: this.desktopPadId});
                    this.desktopState();
                    this.write(this.desktopPadId, {desktopVisible: false});
                }
                await globalThis.AnnoRecords?.flush(this.prefix + this.desktopPadId);
            } catch (_) {
                const current = this.read(this.desktopPadId)?.desktopVisible;
                desktopSwitch.checked = current ?? !enabled;
                status.textContent = '桌面显示设置未保存，请重试';
            } finally { desktopSwitch.disabled = false; }
        });
        const render = () => {
            const notes = this.all();
            const existing = new Map([...list.querySelectorAll('[data-note-id]')].map(card => [card.dataset.noteId, card]));
            const empty = list.querySelector('.workspace-empty');
            if (notes.length) empty?.remove();
            for (const [index, note] of notes.entries()) {
                let card = existing.get(note.id);
                if (!card) {
                    card = document.createElement('article');
                    card.className = 'sticky-note-card';
                    card.dataset.noteId = note.id;
                    card.innerHTML = `<textarea aria-label="便签内容" placeholder="写点什么…"></textarea>
                        <footer><button type="button" data-note-grip aria-label="拖动排序" title="拖动排序">⠿</button>
                        <button type="button" data-note-action="import">导入知识库</button>
                        <button type="button" data-note-action="delete">删除</button></footer>`;
                }
                existing.delete(note.id);
                const body = card.querySelector('textarea');
                if (body.value !== this.body(note)) body.value = this.body(note);
                if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
            }
            for (const card of existing.values()) card.remove();
            if (!notes.length && !empty) list.innerHTML = '<p class="workspace-empty">还没有便签，点击「新建便签」开始记录。</p>';
        };
        const sync = event => {
            if (!root.isConnected) { window.removeEventListener('storage', sync); return; }
            if (event.key === this.prefix + this.desktopPadId && !desktopSwitch.disabled) {
                const visible = this.read(this.desktopPadId)?.desktopVisible;
                if (typeof visible === 'boolean') desktopSwitch.checked = visible;
            }
            if (event.key?.startsWith(this.prefix)) render();
        };
        render();
        this.bindSorting(list, render, message => { status.textContent = message; });
        window.addEventListener('storage', sync);
        list.addEventListener('input', event => {
            const editor = event.target.closest('textarea');
            if (!editor) return;
            try { this.write(editor.closest('[data-note-id]').dataset.noteId, {title: '', body: editor.value, updatedAt: new Date().toISOString()}); }
            catch (_) { status.textContent = '便签未保存，请检查数据目录'; }
        });
        root.addEventListener('click', async event => {
            try {
                if (event.target.closest('[data-business-action="new-note"]')) {
                    const note = this.createDesktopNote();
                    render();
                    list.querySelector(`[data-note-id="${note.id}"] textarea`).focus();
                    return;
                }
                const button = event.target.closest('[data-note-action]');
                const note = button && this.read(button.closest('[data-note-id]').dataset.noteId);
                if (!note) return;
                if (button.dataset.noteAction === 'import') status.textContent = await this.import(note);
                if (button.dataset.noteAction === 'delete'
                    && await modalDialog.confirm('删除这张便签？原内容无法恢复。')) {
                    this.remove(note.id);
                    render();
                }
            } catch (_) { status.textContent = '便签操作失败，请检查数据目录'; }
        });
    },

    async desktop() {
        if (new URLSearchParams(location.search).get('id') !== this.desktopPadId) return;
        await globalThis.AnnoRecords?.init({hydrate: false});
        const editor = document.querySelector('textarea');
        const status = document.querySelector('[role=status]');
        const pager = document.querySelector('[data-note-pager]');
        const previous = pager.querySelector('[data-note-prev]');
        const next = pager.querySelector('[data-note-next]');
        const counter = pager.querySelector('output');
        const add = document.querySelector('[data-note-new]');
        const importButton = document.querySelector('[data-note-import]');
        const pin = document.querySelector('[data-note-pin]');
        const remove = document.querySelector('[data-note-delete]');
        const confirmDelete = document.querySelector('[data-note-delete-dialog]');
        const updatePin = () => {
            const pinned = !!this.read(this.desktopPadId)?.pinned;
            pin.setAttribute('aria-pressed', String(pinned));
            pin.title = pinned ? '取消置顶' : '置顶';
            pin.setAttribute('aria-label', pinned ? '取消置顶' : '置顶便签');
        };
        updatePin();
        pin.hidden = !globalThis.__annoStickyPin;
        pin.onclick = async () => {
            const pinned = !this.read(this.desktopPadId)?.pinned;
            try {
                await globalThis.__annoSticky('pin', {id: this.desktopPadId, pinned});
                this.write(this.desktopPadId, {pinned});
                updatePin();
            } catch (_) { status.textContent = '置顶设置未保存'; }
        };
        let activeId;
        const sync = () => {
            const notes = this.desktopNotes();
            const requested = this.read(this.desktopPadId)?.activeId;
            const index = Math.max(0, notes.findIndex(note => note.id === requested));
            const note = notes[index];
            if (activeId !== note?.id) {
                status.textContent = '';
                editor.scrollTop = 0;
            }
            activeId = note?.id;
            editor.disabled = importButton.disabled = remove.disabled = !note;
            const body = note ? this.body(note) : '';
            if (editor.value !== body) editor.value = body;
            editor.placeholder = note ? '写点什么…' : '点右上角的加号新建便签';
            previous.disabled = index === 0;
            next.disabled = index + 1 >= notes.length;
            pager.hidden = notes.length < 2;
            counter.textContent = note ? `${index + 1} / ${notes.length}` : '';
        };
        sync();
        window.addEventListener('storage', event => { if (event.key?.startsWith(this.prefix)) sync(); });
        const select = id => { this.write(this.desktopPadId, {activeId: id}); sync(); };
        const step = direction => {
            const notes = this.desktopNotes();
            const index = notes.findIndex(note => note.id === activeId);
            const target = notes[index + direction];
            if (target) select(target.id);
        };
        let deleting;
        remove.onclick = () => {
            if (!activeId) return;
            deleting = activeId;
            confirmDelete.returnValue = '';
            confirmDelete.showModal();
        };
        confirmDelete.addEventListener('close', () => {
            if (confirmDelete.returnValue !== 'delete' || !this.read(deleting)) return;
            const notes = this.desktopNotes();
            const index = notes.findIndex(note => note.id === deleting);
            const nextId = notes[index + 1]?.id || notes[index - 1]?.id || null;
            try {
                this.remove(deleting);
                if (this.read(this.desktopPadId)?.activeId === deleting) select(nextId);
                else sync();
            } catch (_) { status.textContent = '便签未删除，请检查数据目录'; }
        });
        previous.onclick = () => step(-1);
        next.onclick = () => step(1);
        add.onclick = () => {
            try {
                select(this.createDesktopNote().id);
                editor.focus();
            } catch (_) { status.textContent = '无法新建便签，请检查数据目录'; }
        };
        const save = () => {
            if (!activeId) return;
            try { this.write(activeId, {title: '', body: editor.value, updatedAt: new Date().toISOString()}); }
            catch (_) { status.textContent = '便签未保存，请检查数据目录'; }
        };
        editor.addEventListener('input', save);
        document.querySelector('[data-note-drag]').addEventListener('pointerdown', event => {
            if (event.button === 0) globalThis.__annoSticky?.('drag', {id: this.desktopPadId}).catch(console.error);
        });
        let gesture;
        document.body.addEventListener('touchstart', event => {
            gesture = event.touches.length === 1 ? event.touches[0] : null;
        }, {passive: true});
        document.body.addEventListener('touchend', event => {
            if (!gesture) return;
            const touch = event.changedTouches[0];
            const dx = touch.clientX - gesture.clientX;
            const dy = touch.clientY - gesture.clientY;
            gesture = null;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
        }, {passive: true});
        document.body.addEventListener('touchcancel', () => { gesture = null; });
        let wheelDistance = 0;
        let lastWheel = -Infinity;
        let wheelSwitched = false;
        document.body.addEventListener('wheel', event => {
            if (event.ctrlKey || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
            event.preventDefault();
            const now = performance.now();
            if (now - lastWheel > 200) { wheelDistance = 0; wheelSwitched = false; }
            lastWheel = now;
            if (wheelSwitched) return;
            wheelDistance += event.deltaX * (event.deltaMode === 1 ? 16 : 1);
            if (Math.abs(wheelDistance) < 45) return;
            step(wheelDistance > 0 ? 1 : -1);
            wheelSwitched = true;
        }, {passive: false});
        importButton.onclick = async () => {
            const note = this.read(activeId);
            if (!note) return;
            try {
                status.textContent = await this.import(note);
                await globalThis.AnnoRecords?.flush('businessContentV1');
            } catch (_) { status.textContent = '未导入，请检查数据目录'; }
        };
        const grip = document.querySelector('[data-note-expand]');
        const collapseButton = document.querySelector('[data-note-collapse]');
        collapseButton.hidden = !globalThis.__annoStickyEdge;
        const dockKey = 'annoStickyDock';
        const bridge = (action, frame) => globalThis.__annoSticky(action, {
            id: this.desktopPadId, frame, pinned: !!this.read(this.desktopPadId)?.pinned
        });
        let dock;
        let busy = false;
        let frameTimer;
        let peekTimer;
        let peekEdge;
        let ignoreUntil = 0;
        const showDock = value => {
            dock = value;
            document.body.dataset.noteDock = dock?.edge || '';
            if (dock) sessionStorage.setItem(dockKey, JSON.stringify(dock));
            else sessionStorage.removeItem(dockKey);
        };
        if (globalThis.__annoStickyEdge && innerWidth < 100) {
            try { showDock(JSON.parse(sessionStorage.getItem(dockKey) || 'null')); } catch (_) { /* A full note opens next run. */ }
        }
        const surfaces = [...document.querySelectorAll('body > header, body > textarea, body > footer')];
        const animate = (elements, opening) => {
            if (matchMedia('(prefers-reduced-motion: reduce)').matches) return [];
            const quiet = {opacity: 0, transform: 'scale(0.97)'};
            const shown = {opacity: 1, transform: 'scale(1)'};
            return elements.map(element => element.animate(opening ? [quiet, shown] : [shown, quiet],
                {duration: opening ? 180 : 110, easing: 'ease-out', fill: 'both'}));
        };
        const collapse = async edge => {
            busy = true;
            const outgoing = edge ? animate(surfaces, false) : [];
            try {
                if (outgoing.length) await Promise.allSettled(outgoing.map(animation => animation.finished));
                if (edge && edge !== 'auto' && document.documentElement.matches(':hover')) return;
                const parked = globalThis.__annoStickyEdge ? await bridge('dock', edge ? {edge} : null) : null;
                if (parked) {
                    showDock(parked);
                    for (const animation of animate([grip], true)) animation.finished.then(() => animation.cancel()).catch(() => {});
                    this.write(this.desktopPadId, {frame: parked.frame});
                }
                return parked;
            } catch (_) { status.textContent = '便签位置未保存'; }
            finally { outgoing.forEach(animation => animation.cancel()); busy = false; }
        };
        const queuePeekClose = (delay = 380) => {
            clearTimeout(peekTimer);
            if (!peekEdge) return;
            peekTimer = setTimeout(() => {
                if (!peekEdge || dock || busy || confirmDelete.open || document.documentElement.matches(':hover')) return;
                collapse(peekEdge);
            }, delay);
        };
        collapseButton.addEventListener('click', () => {
            if (dock || busy) return;
            clearTimeout(peekTimer);
            clearTimeout(frameTimer);
            collapse('auto');
        });
        document.documentElement.addEventListener('pointerenter', () => clearTimeout(peekTimer));
        document.documentElement.addEventListener('pointerleave', () => queuePeekClose());
        confirmDelete.addEventListener('close', () => queuePeekClose());
        const expand = async () => {
            if (!dock || busy) return;
            busy = true;
            try {
                const edge = dock.edge;
                await bridge('expand', dock.frame);
                showDock(null);
                for (const animation of animate(surfaces, true)) animation.finished.then(() => animation.cancel()).catch(() => {});
                peekEdge = edge;
                queuePeekClose(900);
                editor.focus();
            } catch (_) { grip.title = '无法展开，点击重试'; }
            finally { busy = false; ignoreUntil = performance.now() + 550; }
        };
        document.querySelector('[data-note-drag]').addEventListener('pointerdown', () => {
            peekEdge = null;
            clearTimeout(peekTimer);
        });
        let drag;
        let queuedMove = 0;
        let moving = false;
        let ignoreClickUntil = 0;
        const moveTab = async () => {
            if (moving || !dock || !queuedMove) return;
            moving = true;
            try {
                while (queuedMove && dock) {
                    const dy = queuedMove;
                    queuedMove = 0;
                    const position = await bridge('move-tab', {dy, height: dock.frame.height});
                    if (!Number.isFinite(position?.y)) continue;
                    dock.frame.y = position.y;
                    sessionStorage.setItem(dockKey, JSON.stringify(dock));
                    this.write(this.desktopPadId, {frame: dock.frame});
                }
            } catch (_) {
                queuedMove = 0;
                grip.title = '把手位置未保存';
            } finally { moving = false; }
        };
        grip.addEventListener('pointerdown', event => {
            if (!dock || busy || event.button !== 0) return;
            drag = {pointer: event.pointerId, startY: event.screenY, lastY: event.screenY, moved: false};
            grip.setPointerCapture(event.pointerId);
        });
        grip.addEventListener('pointermove', event => {
            if (drag?.pointer !== event.pointerId) return;
            if (!drag.moved && Math.abs(event.screenY - drag.startY) < 4) return;
            drag.moved = true;
            queuedMove += event.screenY - drag.lastY;
            drag.lastY = event.screenY;
            moveTab();
        });
        const endTabDrag = event => {
            if (drag?.pointer !== event.pointerId) return;
            if (drag.moved) ignoreClickUntil = performance.now() + 400;
            drag = null;
        };
        grip.addEventListener('pointerup', endTabDrag);
        grip.addEventListener('lostpointercapture', endTabDrag);
        grip.addEventListener('click', event => {
            if (moving || (event.detail !== 0 && performance.now() < ignoreClickUntil)) return;
            expand();
        });
        window.addEventListener('anno-sticky-reveal', expand);
        window.addEventListener('anno-sticky-frame', event => {
            clearTimeout(frameTimer);
            const {moved, ...frame} = event.detail;
            if (busy || dock || performance.now() < ignoreUntil || frame.width < 180) return;
            frameTimer = setTimeout(async () => {
                if (peekEdge) return;
                try {
                    if (moved === false || !await collapse()) this.write(this.desktopPadId, {frame});
                } catch (_) { status.textContent = '便签位置未保存'; }
            }, 460);
        });
    }
};
