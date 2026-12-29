const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function deferred() {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
}

function fixture(requests) {
    const context = vm.createContext({
        document: { addEventListener() {} },
        console: { log() {}, warn() {}, error() {} },
        LTA_API: { getBusArrival: () => requests.shift().promise },
    });
    const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
    vm.runInContext(source + '\nglobalThis.TestApp = BusTimingApp;', context);
    const app = Object.create(context.TestApp.prototype);
    app.state = { searchRequest: 0, arrivalsRequest: 0, services: [] };
    app.elements = { busStopInput: { value: '' }, autoRefreshStatus: {} };
    for (const method of ['showLoading', 'hideError', 'hideSections', 'saveRecentSearch',
        'hideLoading', 'showStopInfo', 'showServices', 'showError']) app[method] = () => {};
    const selected = [];
    app.selectService = async serviceNo => selected.push(serviceNo);
    return { app, selected };
}

const response = () => ({ Services: [{ ServiceNo: '10' }, { ServiceNo: '20' }], _updatedAt: Date.now() });

test('late first favorite search cannot select its service after a newer favorite at the same stop', async () => {
    const first = deferred();
    const second = deferred();
    const { app, selected } = fixture([first, second]);
    const oldSelection = app.openFavorite('83139', '10');
    const newSelection = app.openFavorite('83139', '20');
    second.resolve(response());
    await newSelection;
    assert.deepEqual(selected, ['20']);
    first.resolve(response());
    await oldSelection;
    assert.deepEqual(selected, ['20']);
    assert.equal(app.state.currentBusStop, '83139');
});

test('an invalid newer search cancels a pending favorite search rather than showing obsolete results', async () => {
    const first = deferred();
    const { app, selected } = fixture([first]);
    const oldSelection = app.openFavorite('83139', '10');
    app.elements.busStopInput.value = 'invalid';
    await app.searchBusStop();
    first.resolve(response());
    await oldSelection;
    assert.deepEqual(selected, []);
    assert.equal(app.state.currentBusStop, null);
});
