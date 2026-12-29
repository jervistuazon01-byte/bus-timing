const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadApi(overrides = {}) {
    const context = vm.createContext({
        window: { addEventListener() {} },
        document: { addEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        localStorage: { getItem() { return null; } },
        URLSearchParams,
        AbortController,
        setTimeout,
        clearTimeout,
        ...overrides,
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../api.js'), 'utf8'), context);
    return context.window.LTA_API;
}

test('arrival formatting discards invalid and expired values before minute rounding', () => {
    const api = loadApi();
    const now = Date.parse('2026-12-29T09:00:00+08:00');
    const iso = delta => new Date(now + delta).toISOString();
    for (const value of [null, '', ' ', 'not a date', 0, '2099-02-31T09:00:00+08:00', '2099-01-01T09:00:00', iso(-1), iso(-60000)]) {
        assert.equal(api.parseArrivalTime(value, now), null);
    }
    for (const delta of [0, 1, 59000, 59999]) assert.equal(api.parseArrivalTime(iso(delta), now), 'Arr');
    assert.equal(api.parseArrivalTime(iso(60000), now), '1 min');
    assert.equal(api.parseArrivalTime(iso(119999), now), '1 min');
    assert.equal(api.parseArrivalTime(iso(120000), now), '2 min');
    assert.equal(api.formatTime('bad timestamp'), '--:--');
});

test('live response with empty services stays empty and never generates demo ETAs', async () => {
    const api = loadApi();
    api.request = async () => ({ Services: [] });
    const data = await api.getBusArrival('83139');
    assert.equal(data.Services.length, 0);
    assert.equal(data._isDemo, false);
    assert.ok(Number.isFinite(data._updatedAt));
});

test('rejected or malformed live requests remain explicit failures', async () => {
    const api = loadApi();
    api.request = async () => { throw new Error('fixture outage'); };
    await assert.rejects(api.getBusArrival('83139'), /fixture outage/);
    for (const payload of [null, {}, { Services: {} }, { Services: [null] }, { Services: [{}] }, { Services: [{ ServiceNo: '<img>' }] }]) {
        api.request = async () => payload;
        await assert.rejects(api.getBusArrival('83139'), /Invalid live arrival response/);
    }
});

test('arrival network request disables caching and terminates a hung request', async () => {
    let timeoutMs;
    let cleared = false;
    let requestOptions;
    const api = loadApi({
        setTimeout(fn, ms) { timeoutMs = ms; fn(); return 42; },
        clearTimeout(id) { cleared = id === 42; },
        fetch: async (url, options) => {
            requestOptions = options;
            assert.match(url, /^\/api\/bus-arrival\?/);
            assert.equal(options.signal.aborted, true);
            throw new Error('fixture aborted');
        },
    });
    await assert.rejects(api.getBusArrival('83139'), /fixture aborted/);
    assert.equal(timeoutMs, 12000);
    assert.equal(requestOptions.cache, 'no-store');
    assert.equal(cleared, true);
});

test('demo endpoint helper requires an explicit opt-in and marks data simulated', async () => {
    const api = loadApi();
    let requests = 0;
    api.request = async () => { requests++; throw new Error('fixture outage'); };
    const data = await api.getBusArrival('83139', '', { demo: true });
    assert.equal(data._isDemo, true);
    assert.ok(data.Services.length > 0);
    assert.equal(requests, 0);
});
