const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fixture(t) {
    t.mock.timers.enable({
        apis: ['Date', 'setTimeout', 'setInterval'],
        now: Date.parse('2026-12-29T09:00:00+08:00'),
    });
    const context = vm.createContext({
        Date, setTimeout, clearTimeout, setInterval, clearInterval,
        document: { addEventListener() {} },
        window: { addEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
    });
    const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
    vm.runInContext(read('api.js'), context);
    vm.runInContext(read('app.js') + '\nglobalThis.TestApp = BusTimingApp;', context);
    const app = Object.create(context.TestApp.prototype);
    app.state = {
        favorites: [{ stopCode: '83139', serviceNo: '10' }],
        favoritesRequest: 0, favStatus: {}, favTimings: {},
        currentBusStop: '83139', currentService: '10', arrivalsRequest: 0,
        services: [{ ServiceNo: '10' }, { ServiceNo: '20' }], serviceUpdatedAt: {},
    };
    const element = () => ({
        style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {},
        querySelector: () => element(), querySelectorAll: () => [],
    });
    app.elements = Object.fromEntries(['favoritesSection', 'favoritesGrid', 'refreshBtn', 'favoriteBtn',
        'lastUpdated', 'arrivalsSection', 'arrivalsList', 'selectedBus', 'servicesGrid', 'autoRefreshStatus',
        'stopInfo', 'servicesSection'].map(name => [name, element()]));
    app.elements.favoritesGrid.querySelectorAll = () => app.state.favorites.map(element);
    const advance = async ms => {
        t.mock.timers.tick(ms);
        // Drain the API and per-chunk promise continuations before the next clock step.
        await new Promise(resolve => setImmediate(resolve));
    };
    return { app, api: context.window.LTA_API, advance };
}

function payload(ms, service = '10') {
    return { Services: [{ ServiceNo: service, NextBus: { EstimatedArrival: new Date(Date.now() + ms).toISOString() } }] };
}

test('11 stops in three 11s chunks finish across repeated 30s ticks while selected service polls', async t => {
    const { app, api, advance } = fixture(t);
    app.state.favorites = Array.from({ length: 11 }, (_, i) => ({ stopCode: String(20000 + i), serviceNo: '10' }));
    let stops = 0;
    let selected = 0;
    api.request = async (_, { ServiceNo }) => {
        if (ServiceNo) {
            selected++;
            return payload(180000);
        }
        stops++;
        await new Promise(resolve => setTimeout(resolve, 11000));
        return payload(180000);
    };
    app.startGlobalRefresh();
    app.startAutoRefresh();
    app.refreshFavoriteTimings();
    for (let round = 1; round <= 2; round++) {
        if (round === 2) await advance(27000); // Next idle tick starts a new batch at 60s.
        await advance(11000);
        await advance(11000);
        await advance(8000);
        assert.equal(selected, round * 2 - 1);
        await advance(3000);
        assert.equal(Object.values(app.state.favStatus).filter(value => value === 'Live').length, 11);
        assert.equal(stops, 11 * round);
    }
});

test('manual refresh supersedes a busy batch and its stale completion cannot unlock a scheduled tick', async t => {
    const { app, api, advance } = fixture(t);
    const pending = [];
    api.request = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
    app.startGlobalRefresh();
    const older = app.refreshFavoriteTimings();
    const manual = app.refreshFavoriteTimings();
    assert.equal(pending.length, 2);
    pending[0].resolve(payload(180000));
    await older;
    await advance(30000);
    assert.equal(pending.length, 2);
    pending[1].reject(new Error('fixture outage'));
    await manual;
    assert.equal(app.state.favStatus['83139_10'], 'Unavailable');
    assert.equal(app.state.favTimings['83139_10'].length, 0);
    await advance(30000);
    assert.equal(pending.length, 3);
    pending[2].resolve(payload(180000));
    await advance(0);
    assert.equal(app.state.favStatus['83139_10'], 'Live');
});

test('countdown and Arr change after exact boundaries without requests or a newer success time', async t => {
    const { app, api, advance } = fixture(t);
    let calls = 0;
    api.request = async () => { calls++; return payload(62000); };
    await app.refreshArrivals();
    const updated = app.state.updatedAt;
    const stamp = app.elements.lastUpdated.textContent;
    const list = app.elements.arrivalsList;
    await advance(2000);
    assert.match(list.innerHTML, />1 min</);
    await advance(1);
    assert.match(list.innerHTML, />Arr</);
    await advance(59999);
    assert.match(list.innerHTML, />Arr</);
    await advance(1);
    assert.match(list.innerHTML, /No arrivals/);
    assert.doesNotMatch(list.innerHTML, /eta-time|>Arr</);
    assert.equal(calls, 1);
    assert.equal(app.state.updatedAt, updated);
    assert.equal(app.state.serviceUpdatedAt['10'], updated);
    assert.equal(app.elements.lastUpdated.textContent, stamp);
});

test('replaced selection and outage stay authoritative across old expiry callbacks', async t => {
    const { app, api, advance } = fixture(t);
    let release;
    api.request = () => new Promise(resolve => { release = resolve; });
    const old = app.selectService('10');
    await advance(0);
    api.request = async () => payload(2000, '20');
    await app.selectService('20');
    release(payload(500));
    await old;
    const updated = app.state.updatedAt;
    await advance(501);
    assert.equal(app.state.currentService, '20');
    assert.match(app.elements.arrivalsList.innerHTML, />Arr</);
    api.request = async () => { throw new Error('fixture outage'); };
    await app.refreshArrivals();
    await advance(1500);
    assert.match(app.elements.arrivalsList.innerHTML, /Live arrivals unavailable/);
    assert.equal(app.state.updatedAt, updated);
    assert.equal(app.state.services.length, 2);
});
