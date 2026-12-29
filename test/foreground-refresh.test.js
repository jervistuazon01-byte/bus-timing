const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Advance wall time independently of request completion to model suspended timers.
function fixture(t, count) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-29T08:00:00+08:00') });
    const listeners = {};
    const addEventListener = (type, fn) => { listeners[type] = fn; };
    const context = vm.createContext({
        Date, window: { addEventListener }, document: { addEventListener, visibilityState: 'visible' },
        console: { log() {}, warn() {}, error() {} },
    });
    const load = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
    vm.runInContext(load('api.js'), context);
    vm.runInContext(load('app.js') + '\nglobalThis.TestApp = BusTimingApp;', context);
    const app = context.window.app = Object.create(context.TestApp.prototype);
    app.state = {
        favorites: Array.from({ length: count }, (_, i) => ({ stopCode: String(20000 + i), serviceNo: '10' })),
        favoritesRequest: 0, favTimings: {}, favStatus: {},
        currentBusStop: '30000', currentService: '20',
    };
    app.renderFavorites = () => {};
    let selected = 0;
    app.refreshArrivals = async () => { selected++; };
    const requests = [];
    context.window.LTA_API.request = () => new Promise((resolve, reject) => {
        requests.push({
            succeed: () => resolve({ Services: [{ ServiceNo: '10', NextBus: {
                EstimatedArrival: new Date(Date.now() + 240000).toISOString(),
            } }] }),
            fail: () => reject(new Error('fixture outage')),
        });
    });
    return {
        app, requests, selected: () => selected,
        tick: ms => t.mock.timers.tick(ms),
        emit: type => listeners[type]({ type }),
        visible(value) {
            context.document.visibilityState = value ? 'visible' : 'hidden';
            listeners.visibilitychange();
        },
        statuses: () => Object.values(app.state.favStatus),
        flush: () => new Promise(resolve => setImmediate(resolve)),
    };
}

test('pageshow and repeated visible/focus pairs let all three 11 s groups finish while service refreshes', async t => {
    const f = fixture(t, 11);
    const pending = f.app.refreshFavoriteTimings();
    f.emit('pageshow');
    for (const end of [5, 10, 11]) {
        f.tick(8000);
        f.emit('visibilitychange');
        f.emit('focus');
        assert.equal(f.requests.length, end);
        f.tick(3000);
        f.requests.slice(end === 11 ? 10 : end - 5).forEach(r => r.succeed());
        await f.flush();
    }
    await pending;
    assert.deepEqual(f.statuses(), Array(11).fill('Live'));
    assert.equal(f.selected(), 4); // pageshow plus one selected-service call per return
    assert.equal(f.requests.length, 11);
});

test('an overdue last group is replaced on resume and cannot publish earlier successes', async t => {
    const f = fixture(t, 6);
    const old = f.app.refreshFavoriteTimings();
    f.tick(5500);
    f.requests.forEach(r => r.succeed());
    await f.flush();
    assert.equal(f.requests.length, 6);
    f.tick(90500);
    f.emit('visibilitychange');
    assert.equal(f.requests.length, 11);
    f.requests[5].succeed();
    await old;
    assert.deepEqual(f.statuses(), Array(6).fill('Checking'));
    f.requests.slice(6).forEach(r => r.fail());
    await f.flush();
    f.requests[11].fail();
    await f.flush();
    assert.deepEqual(f.statuses(), Array(6).fill('Unavailable'));
    assert.ok(Object.values(f.app.state.favTimings).every(times => times.length === 0));
});

test('a delayed first group settling before focus cannot extend an expired request deadline', async t => {
    const f = fixture(t, 6);
    f.app.refreshFavoriteTimings();
    f.tick(12000);
    f.requests.forEach(r => r.succeed());
    await f.flush();
    assert.equal(f.requests.length, 6);
    f.emit('focus');
    assert.equal(f.requests.length, 11);
    f.requests.slice(5).forEach(r => r.fail());
    await f.flush();
    f.requests[11].fail();
    await f.flush();
    assert.deepEqual(f.statuses(), Array(6).fill('Unavailable'));
});

test('online replaces pending offline work and its successful result survives the older failure', async t => {
    const f = fixture(t, 1);
    const offline = f.app.refreshFavoriteTimings();
    f.emit('pageshow');
    f.tick(2000);
    f.emit('online');
    f.emit('focus');
    assert.equal(f.requests.length, 2);
    f.requests[1].succeed();
    await f.flush();
    f.requests[0].fail();
    await offline;
    assert.deepEqual(f.statuses(), ['Live']);
});

test('hidden reconnect waits for visibility before replacing a partially failed batch', async t => {
    const f = fixture(t, 6);
    const old = f.app.refreshFavoriteTimings();
    f.tick(1400);
    f.visible(false);
    f.tick(4100);
    f.requests.forEach(r => r.fail());
    await f.flush();
    f.tick(400);
    f.emit('online');
    assert.equal(f.requests.length, 6);
    assert.equal(f.selected(), 0);
    f.tick(300);
    f.visible(true);
    f.emit('focus');
    assert.equal(f.requests.length, 11);
    assert.equal(f.selected(), 1);
    f.requests.slice(5).forEach(r => r.succeed());
    await old;
    await f.flush();
    f.requests[11].succeed();
    await f.flush();
    assert.deepEqual(f.statuses(), Array(6).fill('Live'));
});

test('an offline interruption forces one retry even when online follows focus by 100 ms', async t => {
    const f = fixture(t, 6);
    const old = f.app.refreshFavoriteTimings();
    f.tick(1400);
    f.visible(false);
    f.tick(700);
    f.emit('offline');
    assert.equal(f.requests.length, 5);
    f.tick(3400);
    f.requests.forEach(r => r.fail());
    await f.flush();
    assert.equal(f.requests.length, 6);
    f.tick(700);
    f.visible(true);
    f.emit('focus');
    assert.equal(f.requests.length, 11);
    f.tick(100);
    f.emit('online');
    assert.equal(f.requests.length, 11);
    assert.equal(f.selected(), 1);
    f.requests.slice(5).forEach(r => r.succeed());
    await old;
    await f.flush();
    f.requests[11].succeed();
    await f.flush();
    assert.deepEqual(f.statuses(), Array(6).fill('Live'));
});
