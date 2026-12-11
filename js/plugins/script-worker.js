/* Each run gets a disposable worker and a single input/output pair of raw bytes. */
const toBytes = value => {
    if (typeof value === 'string') {
        const encoder = new TextEncoder();
        return encoder.encode(value);
    }
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw new TypeError('output() 需要接收字符串、ArrayBuffer 或 Uint8Array');
};
const toBase64 = bytes => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
};
const fromBase64 = encoded => {
    const binary = atob(encoded || '');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
};

self.onmessage = async ({data: {code, input}}) => {
    const logs = [];
    const log = (...values) => {
        if (logs.length < 100) logs.push(values.map(value => String(value).slice(0, 2000)).join(' '));
    };
    let result;
    const output = value => { result = toBytes(value); };
    try {
        const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
        const inputBytes = fromBase64(typeof input === 'string' ? input : '');
        await new AsyncFunction('input', 'output', 'console', code)(inputBytes, output, {log, error: log, warn: log});
        if (result === undefined) throw new Error('请调用 output() 写出结果');
        self.postMessage({data: toBase64(result), log: logs.join('\n')});
    } catch (error) {
        self.postMessage({error: error.message || String(error), log: logs.join('\n')});
    }
};
