let profileTiming = false;

export function setBridgeTiming(enabled) {
    profileTiming = Boolean(enabled);
}

async function invoke(name, args) {
    if (name === 'choose_path' && typeof window.parent.__annoNativePickPath === 'function') {
        try {
            return { ok: true, value: await window.parent.__annoNativePickPath(args[0]) };
        } catch (error) {
            return { ok: false, message: error?.message || String(error) };
        }
    }
    const response = await fetch('/api/ddas-plus/call/' + encodeURIComponent(name), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Anno-DDAS': '1' },
        body: JSON.stringify(args),
    });
    return response.json();
}

const bridge = new Proxy({}, {
    get: (_, name) => (...args) => invoke(name, args),
});

export function watchBridge(onConnect) {
    onConnect(bridge);
    return () => {};
}

export async function call(api, name, ...args) {
    const started = performance.now();
    const result = await api[name](...args);
    if (profileTiming && name !== 'poll' && name !== 'report_ui_timing') {
        const elapsed = performance.now() - started;
        if (elapsed >= 300) api.report_ui_timing('bridge', elapsed).catch(() => {});
    }
    if (!result?.ok) throw new Error(result?.message || '操作失败');
    return result.value;
}
