// Optional real-browser regression with isolated loopback fixture and profile.
// Set PLAYWRIGHT_MODULE to a trusted local Playwright module, if not installed
// here, and BROWSER_EXECUTABLE to a local Chrome/Chromium binary if necessary.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const files = {
    '/index.html': 'text/html; charset=utf-8',
    '/api.js': 'application/javascript',
    '/app.js': 'application/javascript',
    '/service-worker.js': 'application/javascript',
    '/style.css': 'text/css',
    '/minimal-ui.css': 'text/css',
    '/icon.png': 'image/png',
    '/manifest.json': 'application/json',
};
const baseline = Object.fromEntries(Object.keys(files).map(file => [file,
    execFileSync('git', ['show', `3a6f0001f18d52432f8f70e0e06b98bbbf9562a9:${file.slice(1)}`], { cwd: root })
]));
let oldVersion = true;
let mode = 'ok';
let navigationMarker = '';
let calls = 0;
let sameStopSearches = 0;
let releaseOlderFavorite;
let releaseTimer;
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/api/bus-stops') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ value: [] }));
    }
    if (url.pathname === '/api/bus-arrival') {
        calls++;
        res.setHeader('Content-Type', 'application/json');
        const future = new Date(Date.now() + 210000).toISOString();
        const expired = new Date(Date.now() - 5000).toISOString();
        const buses = { ServiceNo: '10', NextBus: { EstimatedArrival: expired },
            NextBus2: { EstimatedArrival: 'garbage' },
            NextBus3: { EstimatedArrival: future, Load: 'SEA', Type: 'SD' } };
        if (mode === 'race') {
            const stop = url.searchParams.get('BusStopCode');
            if (stop === '11111') return setTimeout(() => res.end(JSON.stringify({ Services: [{ ...buses, ServiceNo: '11' }] })), 500);
            if (stop === '22222') return res.end(JSON.stringify({ Services: [{ ...buses, ServiceNo: '22' }] }));
        }
        if (mode === 'same-stop-favorite' && url.searchParams.get('BusStopCode') === '83139') {
            const payload = JSON.stringify({ Services: [buses, { ...buses, ServiceNo: '20' }] });
            if (!url.searchParams.get('ServiceNo') && ++sameStopSearches === 1) {
                releaseOlderFavorite = () => { clearTimeout(releaseTimer); if (!res.writableEnded) res.end(payload); };
                releaseTimer = setTimeout(releaseOlderFavorite, 5000);
                return;
            }
            res.end(payload);
            if (url.searchParams.get('ServiceNo') === '20' && releaseOlderFavorite) {
                setTimeout(releaseOlderFavorite, 150);
            }
            return;
        }
        if (mode === 'failure') { res.statusCode = 503; return res.end('{"error":"fixture outage"}'); }
        if (mode === 'malformed') return res.end('{"unexpected":true}');
        return res.end(JSON.stringify({ Services: mode === 'empty' ? [] : [buses] }));
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname;
    if (!Object.hasOwn(files, file)) { res.statusCode = 404; return res.end(); }
    res.setHeader('Content-Type', files[file]);
    let data = oldVersion ? baseline[file] : fs.readFileSync(path.join(root, file.slice(1)));
    if (file === '/index.html' && navigationMarker && !oldVersion) {
        data = data.toString().replace('</body>', `<div id="fixture-network-marker">${navigationMarker}</div></body>`);
    }
    res.end(data);
});

// Use a fresh page with a stopped clock. Keep the real date parser, DOM,
// selection handlers and refresh intervals, substituting only API responses.
async function checkDisplayTimers(browser, origin) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const start = Date.parse('2026-12-29T09:00:00+08:00');
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start + 60000);
    await page.goto(origin);
    const original = await page.evaluate(async () => {
        window.requests = { stops: 0, selected: 0 };
        LTA_API.request = async (url, params) => {
            if (url !== '/api/bus-arrival') return { value: [] };
            if (params.ServiceNo) requests.selected++;
            else requests.stops++;
            const slow = params.BusStopCode.startsWith('2');
            if (slow) await new Promise(resolve => setTimeout(resolve, 11000));
            const bus = (ms, Load) => ({ EstimatedArrival: new Date(Date.now() + ms).toISOString(), Load });
            return { Services: [{ ServiceNo: '10', NextBus: bus(slow ? 180000 : 2000, 'SEA'),
                NextBus2: bus(slow ? 240000 : 3000, 'LSD') }, { ServiceNo: '20' }] };
        };
        app.state.favorites = [{ stopCode: '83139', serviceNo: '10' }];
        await app.refreshFavoriteTimings();
        await app.openFavorite('83139', '10');
        window.removeButton = document.querySelector('.remove-fav-btn');
        removeButton.focus();
        return { requests, updated: app.state.updatedAt, stamp: document.querySelector('#lastUpdated').textContent };
    });
    const selected = page.locator('#arrivalsList .arrival-time');
    const favorites = page.locator('.fav-minutes');
    await page.clock.runFor(2000);
    assert.deepEqual(await selected.allTextContents(), ['Arr', 'Arr']);
    assert.deepEqual(await favorites.allTextContents(), ['Arr', 'Arr']);
    await page.clock.runFor(1);
    assert.deepEqual(await selected.allTextContents(), ['Arr']);
    assert.deepEqual(await favorites.allTextContents(), ['Arr']);
    assert.equal(await page.locator('.arrival-label').textContent(), 'Next Bus');
    assert.equal(await page.locator('.fav-crowd-dot.crowd-red').count(), 1);
    await page.clock.runFor(1000);
    assert.equal(await page.locator('.arrival-label').textContent(), 'No arrivals');
    assert.equal(await page.locator('.fav-empty').textContent(), 'No arrivals');
    assert.equal(await page.locator('.fav-status').textContent(), 'Live');
    assert.equal(await page.locator('.eta-time, .fav-clock, .fav-crowd-dot').count(), 0);
    assert.ok(await page.evaluate(() => document.activeElement === removeButton && removeButton.isConnected));
    assert.deepEqual(await page.evaluate(() => ({ requests, updated: app.state.updatedAt,
        stamp: document.querySelector('#lastUpdated').textContent })), original);
    assert.equal(await page.locator('.service-btn').count(), 2);
    assert.equal(await page.locator('.service-btn.active').getAttribute('data-service'), '10');

    // The first auto-refresh falls during the third 11-second chunk.
    await page.evaluate(() => {
        requests.stops = requests.selected = 0;
        app.state.favorites = Array.from({ length: 11 }, (_, i) => ({ stopCode: String(20000 + i), serviceNo: '10' }));
        app.refreshFavoriteTimings();
    });
    await page.clock.runFor(33000);
    assert.deepEqual(await page.locator('.fav-status').allTextContents(), Array(11).fill('Live'));
    assert.deepEqual(await page.evaluate(() => requests), { stops: 11, selected: 1 });
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS: fake clock, ETA and ETA+1 ms, next bus and crowd promotion, no extra arrival requests, stable timestamp and focus, 11 slow stops plus independent selected-service poll.');
}

async function checkForeground(browser, origin) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const start = Date.parse('2026-12-29T08:00:00+08:00');
    await page.clock.install({ time: start - 60000 });
    await page.clock.pauseAt(start);
    await page.addInitScript(() => {
        window.favorites = n => Array.from({ length: n }, (_, i) => ({ stopCode: String(30000 + i), serviceNo: '10' }));
        localStorage.setItem('favorites', JSON.stringify(favorites(3)));
        window.fixture = { requests: 0, delay: 8500, outage: false };
        window.fetch = async (path, options) => {
            const url = new URL(path, location.href);
            if (url.pathname === '/api/bus-stops') return { ok: true, json: async () => ({ value: [] }) };
            if (url.pathname !== '/api/bus-arrival') throw Error('unexpected fixture request');
            fixture.requests++;
            const { delay, outage } = fixture;
            await new Promise((resolve, reject) => {
                const timer = setTimeout(resolve, delay);
                options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(Error('timeout')); }, { once: true });
            });
            if (outage) return { ok: false, status: 503, json: async () => ({ error: 'fixture outage' }) };
            const bus = { EstimatedArrival: new Date(Date.now() + 180000).toISOString() };
            return { ok: true, json: async () => ({ Services: [{ ServiceNo: '10', NextBus: bus }] }) };
        };
        window.switchApp = visible => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, value: visible ? 'visible' : 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            if (visible) window.dispatchEvent(new Event('focus'));
        };
    });
    await page.goto(origin);
    const statuses = () => page.locator('.fav-status').allTextContents();
    assert.equal(await page.evaluate(() => fixture.requests), 3, 'initial pageshow reuses the startup requests');
    await page.clock.runFor(3100);
    await page.evaluate(() => switchApp(false));
    await page.clock.runFor(3500);
    await page.evaluate(() => switchApp(true));
    await page.clock.runFor(1900);
    assert.equal(await page.evaluate(() => fixture.requests), 3);
    assert.deepEqual(await statuses(), Array(3).fill('Live'));

    // Five stops finished before suspension. Keep timers paused across a 90 s
    // wall-clock jump and let the old sixth stop succeed during the new outage.
    await page.evaluate(() => {
        fixture.requests = 0;
        fixture.delay = 5500;
        app.state.favorites = favorites(6);
        app.refreshFavoriteTimings();
    });
    await page.clock.runFor(6000);
    assert.equal(await page.evaluate(() => fixture.requests), 6);
    await page.evaluate(() => { switchApp(false); fixture.outage = true; });
    await page.clock.setSystemTime(start + 104500);
    await page.evaluate(() => switchApp(true));
    assert.equal(await page.evaluate(() => fixture.requests), 11);
    await page.clock.runFor(5000);
    assert.deepEqual(await statuses(), Array(6).fill('Checking'));
    await page.clock.runFor(6000);
    assert.deepEqual(await statuses(), Array(6).fill('Unavailable'));
    assert.equal(await page.locator('.fav-minutes').count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('PASS: initial pageshow, brief foreground return and 90 s suspension with late success during outage.');
}

async function main() {
    let browser;
    try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        const origin = `http://127.0.0.1:${server.address().port}`;
        browser = await chromium.launch({ headless: true,
            ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
            args: ['--disable-background-networking'] });
        const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
        await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
        const page = await context.newPage();
        const exceptions = [];
        page.on('pageerror', error => exceptions.push(error.message));
        await page.goto(origin);
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        assert.ok(await page.evaluate(async () => (await caches.keys()).includes('sg-bus-v8')));
        await page.evaluate(async () => {
            await caches.open('fixture-unrelated-cache');
            localStorage.setItem('favorites', JSON.stringify([{ stopCode: '83139', serviceNo: '10' }]));
        });
        oldVersion = false;
        await page.evaluate(async () => {
            const changed = new Promise(resolve => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
            await (await navigator.serviceWorker.ready).update();
            await changed;
        });
        await page.waitForFunction(async () => {
            const keys = await caches.keys();
            return keys.includes('sg-bus-v9') && !keys.includes('sg-bus-v8');
        });
        assert.ok(await page.evaluate(async () => (await caches.keys()).includes('fixture-unrelated-cache')));
        navigationMarker = 'new shell reached network';
        await page.reload();
        await page.locator('#fixture-network-marker').waitFor({ state: 'attached' });
        for (const src of ['api.js?v=6', 'app.js?v=8']) {
            const installed = await page.evaluate(async src => {
                const url = document.querySelector(`script[src="${src}"]`)?.src;
                if (!url) return null;
                const cached = await (await caches.open('sg-bus-v9')).match(url);
                return cached?.text();
            }, src);
            const actual = fs.readFileSync(path.join(root, src.split('?')[0]), 'utf8');
            assert.ok(installed === actual, `v9 caches the exact ${src} loaded by the new shell`);
        }
        await page.waitForFunction(() => !!window.app && document.querySelector('.fav-minutes')?.textContent === '3');
        assert.equal(await page.locator('.fav-minutes').count(), 1);
        assert.equal(await page.locator('.fav-status').textContent(), 'Live');
        await page.locator('#busStopInput').fill('83139');
        await page.locator('#searchBtn').click();
        await page.locator('.service-btn[data-service="10"]').click();
        await page.waitForFunction(() => document.querySelector('#arrivalsList .arrival-time')?.textContent === '3 min');
        assert.equal(await page.locator('#arrivalsList .arrival-card').count(), 1);
        assert.equal(await page.locator('#arrivalsList .arrival-label').textContent(), 'Next Bus');
        const successful = await page.locator('#lastUpdated').textContent();
        assert.match(successful, /^Last updated: /);
        const beforeFailure = await page.evaluate(() => app.state.updatedAt);
        mode = 'failure';
        await page.locator('#refreshBtn').click();
        await page.locator('#arrivalsList').getByText('Live arrivals unavailable').waitFor();
        assert.equal(await page.evaluate(() => app.state.updatedAt), beforeFailure);
        assert.match(await page.locator('#lastUpdated').textContent(), /^Unavailable \| Last successful update:/);
        assert.equal(await page.locator('#autoRefreshStatus').textContent(), 'Live data unavailable');
        await page.locator('#refreshFavBtn').click();
        await page.waitForFunction(() => document.querySelector('.fav-status')?.textContent === 'Unavailable');
        assert.equal(await page.locator('.fav-minutes').count(), 0);
        mode = 'empty';
        await page.locator('#refreshBtn').click();
        await page.locator('#arrivalsList').getByText('No arrivals').waitFor();
        assert.equal(await page.locator('#arrivalsList .eta-time').count(), 0);
        assert.ok(await page.evaluate(() => app.state.updatedAt) >= beforeFailure);
        await page.locator('#refreshFavBtn').click();
        await page.waitForFunction(() => document.querySelector('.fav-empty')?.textContent === 'No arrivals');
        assert.equal(await page.locator('.fav-minutes').count(), 0);
        await page.locator('#searchBtn').click();
        await page.getByText('No services currently available at this stop.').waitFor();
        mode = 'malformed';
        await page.locator('#retryBtn').click();
        await page.getByText('Live bus data unavailable. Please try again.').waitFor();
        mode = 'ok';
        await page.locator('#retryBtn').click();
        await page.locator('.service-btn[data-service="10"]').click();
        await page.waitForFunction(() => document.querySelector('#arrivalsList .arrival-time')?.textContent === '3 min');
        await page.waitForTimeout(1600); // existing resume event throttle
        const beforeResume = calls;
        await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
        await page.waitForFunction(() => !app.state.refreshing && document.querySelector('#arrivalsList .arrival-time')?.textContent === '3 min');
        assert.ok(calls > beforeResume, 'resume obtains a fresh API response');
        mode = 'race';
        await page.locator('#busStopInput').fill('11111');
        const slow = page.waitForResponse(response => response.url().includes('BusStopCode=11111'));
        await page.locator('#searchBtn').click();
        await page.locator('#busStopInput').fill('22222');
        await page.locator('#searchBtn').click();
        await page.locator('.service-btn[data-service="22"]').waitFor();
        await (await slow).finished();
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => app.state.currentBusStop), '22222');
        assert.equal(await page.locator('.service-btn[data-service="11"]').count(), 0);
        // Two different favorite services share one stop. A late response
        // from the first click must not select its service after the second.
        await page.evaluate(() => {
            app.state.favorites.push({ stopCode: '83139', serviceNo: '20' });
            app.saveFavorites();
        });
        mode = 'same-stop-favorite';
        const firstFavoriteRequest = page.waitForRequest(req => req.url().includes('BusStopCode=83139') && !req.url().includes('ServiceNo='));
        await page.locator('.favorite-card').getByText('10', { exact: true }).click();
        const olderRequest = await firstFavoriteRequest;
        await page.locator('.favorite-card').getByText('20', { exact: true }).click();
        await page.waitForFunction(() => app.state.currentService === '20' && !app.state.refreshing);
        await (await olderRequest.response()).finished();
        await page.waitForTimeout(100);
        assert.equal(await page.evaluate(() => app.state.currentService), '20');
        assert.equal(await page.locator('#selectedBus .bus-number').textContent(), 'Bus 20');
        assert.equal(await page.locator('.service-btn.active').getAttribute('data-service'), '20');
        await page.evaluate(() => {
            app.state.favorites = app.state.favorites.filter(f => f.serviceNo !== '20');
            app.saveFavorites();
        });
        await context.setOffline(true);
        await page.reload();
        await page.waitForFunction(() => !!window.app);
        assert.equal(await page.locator('#fixture-network-marker').count(), 0, 'offline uses pre-cached shell');
        await page.waitForFunction(() => document.querySelector('.fav-status')?.textContent === 'Unavailable');
        assert.equal(await page.locator('.fav-minutes').count(), 0);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('favorites')).length), 1);
        assert.deepEqual(exceptions, []);
        console.log('PASS: real Chrome mobile viewport: v8 -> v9 SW upgrade, network-first navigation, offline shell, invalid/expired filtering, live/empty/outage states, favorite and timestamp recovery, resume refresh, late-response isolation including same-stop favorite switching; no external API or user profile.');
        await checkDisplayTimers(browser, origin);
        await checkForeground(browser, origin);
    } finally {
        if (browser) await browser.close();
        await new Promise(resolve => server.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
