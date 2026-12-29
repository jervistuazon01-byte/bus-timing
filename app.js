/**
 * SG Bus Timing App
 * Main Application Logic
 */

class BusTimingApp {
    constructor() {
        // DOM Elements
        this.elements = {
            // Modal
            apiKeyModal: document.getElementById('apiKeyModal'),
            apiKeyInput: document.getElementById('apiKeyInput'),
            saveApiKeyBtn: document.getElementById('saveApiKey'),
            closeApiModalBtn: document.getElementById('closeApiModal'),
            clearApiKeyBtn: document.getElementById('clearApiKey'),
            settingsBtn: document.getElementById('settingsBtn'),

            // Theme
            themeToggle: document.getElementById('themeToggle'),
            themeIcon: document.querySelector('.theme-icon'),

            // Favorites
            favoritesSection: document.getElementById('favoritesSection'),
            favoritesGrid: document.getElementById('favoritesGrid'),
            refreshFavBtn: document.getElementById('refreshFavBtn'),
            favoriteBtn: document.getElementById('favoriteBtn'),

            // Search
            busStopInput: document.getElementById('busStopInput'),
            searchBtn: document.getElementById('searchBtn'),
            nearbyBtn: document.getElementById('nearbyBtn'),
            searchResults: document.getElementById('searchResults'),
            recentSearches: document.getElementById('recentSearches'),

            // Stop Info
            stopInfo: document.getElementById('stopInfo'),
            stopName: document.getElementById('stopName'),
            stopCode: document.getElementById('stopCode'),

            // Services
            servicesSection: document.getElementById('servicesSection'),
            servicesGrid: document.getElementById('servicesGrid'),

            // Arrivals
            arrivalsSection: document.getElementById('arrivalsSection'),
            selectedBus: document.getElementById('selectedBus'),
            refreshBtn: document.getElementById('refreshBtn'),
            lastUpdated: document.getElementById('lastUpdated'),
            arrivalsList: document.getElementById('arrivalsList'),

            // States
            loading: document.getElementById('loading'),
            error: document.getElementById('error'),
            errorMessage: document.getElementById('errorMessage'),
            retryBtn: document.getElementById('retryBtn'),
            autoRefreshStatus: document.getElementById('autoRefreshStatus')
        };

        // State
        this.state = {
            currentBusStop: null,
            currentService: null,
            services: [],
            updatedAt: null,
            stale: false,
            refreshing: false,
            searchRequest: 0,
            arrivalsRequest: 0,
            favoritesRequest: 0,
            favoritesRefreshing: false,
            favoriteChunkDeadline: 0,
            favTimings: {},
            favStatus: {},
            serviceUpdatedAt: {},
            autoRefreshInterval: null,
            favorites: [], // Array of { stopCode, serviceNo }
            theme: localStorage.getItem('theme') || 'dark',
            searchDebounce: null
        };

        // Initialize
        this.init();
    }

    init() {
        // Apply saved theme
        this.applyTheme(this.state.theme);

        // Pre-fetch bus stops (background)
        setTimeout(() => {
            LTA_API.getAllStops().catch((error) => {
                console.warn('Failed to prefetch bus stops:', error);
            });
        }, 1000);

        // Load recent searches
        this.loadRecentSearches();

        // Load favorites
        this.loadFavorites();

        // Start global auto-refresh for favorites
        this.startGlobalRefresh();

        // Event Listeners
        this.setupEventListeners();
    }

    setupEventListeners() {
        // API Key Modal listeners
        this.elements.settingsBtn.addEventListener('click', () => this.showApiKeyModal());
        this.elements.closeApiModalBtn.addEventListener('click', () => this.hideApiKeyModal());
        this.elements.saveApiKeyBtn.addEventListener('click', () => this.saveApiKey());
        this.elements.clearApiKeyBtn.addEventListener('click', () => this.clearApiKey());

        // Close modal on click outside
        this.elements.apiKeyModal.addEventListener('click', (e) => {
            if (e.target === this.elements.apiKeyModal) this.hideApiKeyModal();
        });

        // Theme Toggle
        this.elements.themeToggle.addEventListener('click', () => this.toggleTheme());

        // Search
        this.elements.searchBtn.addEventListener('click', () => this.searchBusStop());

        this.elements.busStopInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.searchBusStop();
        });

        // Live Search Input
        this.elements.busStopInput.addEventListener('input', (e) => this.handleSearchInput(e.target.value));

        // Location Search
        this.elements.nearbyBtn.addEventListener('click', () => this.handleLocationSearch());

        // Close search results on click outside
        document.addEventListener('click', (e) => {
            if (!this.elements.searchContainer?.contains(e.target)) { // note: need to add searchContainer to elements if used, or just check input/results
                if (!this.elements.busStopInput.contains(e.target) && !this.elements.searchResults.contains(e.target)) {
                    this.elements.searchResults.classList.add('hidden');
                }
            }
        });

        // Refresh
        this.elements.refreshBtn.addEventListener('click', () => this.refreshArrivals());

        // Retry
        this.elements.retryBtn.addEventListener('click', () => this.retryLastAction());

        // Favorite Toggle
        this.elements.favoriteBtn.addEventListener('click', () => this.toggleFavorite());

        // Refresh Favorites
        this.elements.refreshFavBtn.addEventListener('click', () => {
            this.elements.refreshFavBtn.textContent = 'Refreshing...';
            this.refreshFavoriteTimings().then(() => {
                this.elements.refreshFavBtn.textContent = 'Refresh All';
            });
        });
    }

    // ========================================
    // API Key Management
    // ========================================

    showApiKeyModal() {
        this.elements.apiKeyInput.value = LTA_API.getApiKey() || '';
        this.elements.apiKeyModal.classList.remove('hidden');
    }

    hideApiKeyModal() {
        this.elements.apiKeyModal.classList.add('hidden');
    }

    async saveApiKey() {
        const key = this.elements.apiKeyInput.value.trim();
        if (!key) {
            alert('Please enter an API key');
            return;
        }

        // Basic format check (UUID is 36 chars)
        if (key.length !== 36) {
            if (!confirm(`The key length is ${key.length} characters. LTA DataMall keys are usually 36 characters (UUID format). Are you sure you want to save?`)) {
                return;
            }
        }

        const originalText = this.elements.saveApiKeyBtn.textContent;
        this.elements.saveApiKeyBtn.textContent = 'Verifying...';
        this.elements.saveApiKeyBtn.disabled = true;

        // Temporarily set key to test
        const oldKey = LTA_API.getApiKey();
        LTA_API.setApiKey(key);

        try {
            // Test with a common bus stop (e.g., VivoCity: 14141 or similar, using 83139 from placeholder)
            await LTA_API.getBusArrival('83139', '', { demo: false });

            // Success
            this.hideApiKeyModal();
            alert('Success! API key verified and saved.');

            // Refresh if we have a current search
            if (this.state.currentBusStop) {
                this.searchBusStop();
            }
            // Also refresh favorites
            this.refreshFavoriteTimings();
        } catch (err) {
            console.error(err);
            LTA_API.setApiKey(oldKey); // Revert

            if (err.message.includes('404')) {
                alert('Server Not Found: You are likely running on GitHub Pages or the API path is incorrect.\n\nLive data requires a backend server (Node.js).');
            } else {
                // Show the actual error message from the server/network
                alert(`Verification Failed: ${err.message}`);
            }
        } finally {
            this.elements.saveApiKeyBtn.textContent = originalText;
            this.elements.saveApiKeyBtn.disabled = false;
        }
    }

    clearApiKey() {
        if (confirm('Clear your API key? Live data will use the server key if configured.')) {
            LTA_API.setApiKey(null);
            this.elements.apiKeyInput.value = '';
            this.hideApiKeyModal();

            // Retry live data with the server key if configured.
            if (this.state.currentBusStop) {
                this.searchBusStop();
            }
            this.refreshFavoriteTimings();
        }
    }


    // ========================================
    // Enhanced Search & Geolocation
    // ========================================

    async handleSearchInput(query) {
        // Clear previous debounce
        if (this.state.searchDebounce) {
            clearTimeout(this.state.searchDebounce);
        }

        // Hide results if empty
        if (!query || query.length < 2) {
            this.elements.searchResults.classList.add('hidden');
            return;
        }

        // Debounce search (300ms)
        this.state.searchDebounce = setTimeout(async () => {
            try {
                const results = await LTA_API.searchStops(query);
                this.renderSearchResults(results);
            } catch (error) {
                console.error('Search error:', error);
                this.renderSearchError(error.message || 'Unable to load bus stops');
            }
        }, 300);
    }

    async handleLocationSearch() {
        if (!navigator.geolocation) {
            alert('Geolocation is not supported by your browser');
            return;
        }

        this.elements.nearbyBtn.innerHTML = '<svg class="spin" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>';

        navigator.geolocation.getCurrentPosition(
            async (position) => {
                try {
                    const { latitude, longitude } = position.coords;
                    const results = await LTA_API.getNearbyStops(latitude, longitude);
                    this.renderSearchResults(results);

                    // Restore icon
                    this.elements.nearbyBtn.innerHTML = `
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
                        </svg>`;
                } catch (err) {
                    console.error(err);
                    alert(err.message || 'Failed to find nearby stops');
                }
            },
            (err) => {
                console.error(err);
                alert('Location permission denied or unavailable');
                this.elements.nearbyBtn.innerHTML = `
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                         <polygon points="3 11 22 2 13 21 11 13 3 11"></polygon>
                    </svg>`;
            }
        );
    }

    renderSearchResults(results) {
        if (results.length === 0) {
            this.elements.searchResults.innerHTML = '<div class="search-result-item"><span class="result-name">No stops found</span></div>';
        } else {
            this.elements.searchResults.innerHTML = results.map((stop, index) => `
                <div class="search-result-item animate-in" data-code="${stop.BusStopCode}" style="animation-delay: ${index * 0.05}s">
                    <span class="result-name">${stop.Description}</span>
                    <div class="result-meta">
                        <span class="result-code">${stop.BusStopCode}</span>
                        <span class="result-road">${stop.RoadName}</span>
                        ${stop.distance ? `<span class="result-dist">${stop.distance < 1000 ? stop.distance + 'm' : (stop.distance / 1000).toFixed(1) + 'km'}</span>` : ''}
                    </div>
                </div>
            `).join('');

            // Add click handlers
            this.elements.searchResults.querySelectorAll('.search-result-item').forEach(item => {
                item.addEventListener('click', (e) => {
                    const code = item.dataset.code;
                    if (code) {
                        this.elements.busStopInput.value = code;
                        this.elements.searchResults.classList.add('hidden');
                        this.searchBusStop();
                    }
                });
            });
        }

        this.elements.searchResults.classList.remove('hidden');
    }

    renderSearchError(message) {
        this.elements.searchResults.innerHTML = `
            <div class="search-result-item">
                <span class="result-name">${message}</span>
            </div>
        `;
        this.elements.searchResults.classList.remove('hidden');
    }

    // ========================================
    // Theme Management
    // ========================================

    toggleTheme() {
        const newTheme = this.state.theme === 'dark' ? 'light' : 'dark';
        this.applyTheme(newTheme);
    }

    applyTheme(theme) {
        this.state.theme = theme;
        document.documentElement.setAttribute('data-theme', theme);
        localStorage.setItem('theme', theme);

        // Toggle SVG icons
        const darkIcon = document.querySelector('.theme-icon-dark');
        const lightIcon = document.querySelector('.theme-icon-light');
        if (darkIcon && lightIcon) {
            if (theme === 'dark') {
                darkIcon.classList.remove('hidden');
                lightIcon.classList.add('hidden');
            } else {
                darkIcon.classList.add('hidden');
                lightIcon.classList.remove('hidden');
            }
        }
    }

    // ========================================
    // Favorites Management
    // ========================================

    loadFavorites() {
        this.state.favorites = JSON.parse(localStorage.getItem('favorites') || '[]');
        this.renderFavorites();
        this.refreshFavoriteTimings();
    }

    saveFavorites() {
        localStorage.setItem('favorites', JSON.stringify(this.state.favorites));
        this.renderFavorites();
    }

    toggleFavorite() {
        const { currentBusStop, currentService } = this.state;
        if (!currentBusStop || !currentService) return;

        const index = this.state.favorites.findIndex(
            f => f.stopCode === currentBusStop && f.serviceNo === currentService
        );

        if (index === -1) {
            // Add
            this.state.favorites.push({
                stopCode: currentBusStop,
                serviceNo: currentService,
                timestamp: Date.now()
            });
        } else {
            // Remove
            this.state.favorites.splice(index, 1);
        }

        this.saveFavorites();
        this.updateFavoriteBtn();
        if (index === -1) this.refreshFavoriteTimings();
    }

    removeFavorite(stopCode, serviceNo, event) {
        if (event) event.stopPropagation();

        if (confirm(`Remove Favorite: Bus ${serviceNo} at Stop ${stopCode}?`)) {
            this.state.favorites = this.state.favorites.filter(
                f => !(f.stopCode === stopCode && f.serviceNo === serviceNo)
            );
            this.saveFavorites();

            // If currently viewing this bus, update the heart button
            if (this.state.currentBusStop === stopCode && this.state.currentService === serviceNo) {
                this.updateFavoriteBtn();
            }
        }
    }

    checkFavoriteStatus(stopCode, serviceNo) {
        return this.state.favorites.some(
            f => f.stopCode === stopCode && f.serviceNo === serviceNo
        );
    }

    updateFavoriteBtn() {
        const isFav = this.checkFavoriteStatus(this.state.currentBusStop, this.state.currentService);
        this.elements.favoriteBtn.classList.toggle('active', isFav);

        // Update icon fill
        const path = this.elements.favoriteBtn.querySelector('path');
        if (isFav) {
            path.setAttribute('fill', 'currentColor');
        } else {
            path.setAttribute('fill', 'none');
        }
    }

    renderFavorites() {
        clearTimeout(this.favoriteDisplayTimer);
        const { favorites } = this.state;

        if (favorites.length === 0) {
            this.elements.favoritesGrid.innerHTML = '';
            this.elements.favoritesSection.classList.add('hidden');
            return;
        }

        this.elements.favoritesGrid.innerHTML = favorites.map((fav, index) => `
            <div class="favorite-card animate-in" onclick="app.openFavorite('${fav.stopCode}', '${fav.serviceNo}')" style="animation-delay: ${index * 0.05}s">
                <button class="remove-fav-btn" onclick="app.removeFavorite('${fav.stopCode}', '${fav.serviceNo}', event)">✕</button>
                <div class="fav-main"></div>
            </div>
        `).join('');
        this.renderFavoriteTimes();
        this.elements.favoritesSection.classList.remove('hidden');
    }

    // A local time change must leave the card and its remove button in place.
    renderFavoriteTimes() {
        const now = Date.now();
        const displayed = [];
        const rows = this.elements.favoritesGrid.querySelectorAll('.fav-main');
        this.state.favorites.forEach((fav, index) => {
            const key = `${fav.stopCode}_${fav.serviceNo}`;
            const status = this.state.favStatus[key] || 'Checking';
            const buses = (this.state.favTimings[key] || [])
                .map(bus => ({ bus, arrival: LTA_API.parseArrivalTime(bus.EstimatedArrival, now) }))
                .filter(entry => entry.arrival !== null);

            let timingsHtml = `<span class="fav-empty">${status === 'Live' ? 'No arrivals' : '--'}</span>`;
            let crowdClass = '';

            if (buses.length > 0) {
                timingsHtml = buses.slice(0, 3).map(({ bus, arrival }) => {
                    displayed.push(bus);
                    const minutes = arrival.replace(' min', '');
                    const clockTime = LTA_API.formatTime(bus.EstimatedArrival);
                    const isArriving = arrival === 'Arr';

                    return `
                        <span class="fav-timing-item">
                            <span class="fav-minutes ${isArriving ? 'arriving' : ''}">${minutes}</span>
                            <span class="fav-clock">${clockTime}</span>
                        </span>
                    `;
                }).join('');

                // Use the crowd info of the first bus for the indicator
                if (buses[0].bus.Load) {
                    const crowd = LTA_API.getCrowdInfo(buses[0].bus.Load);
                    crowdClass = crowd.cssClass;
                }
            }

            rows[index].innerHTML = `
                <div class="fav-info-group">
                    <div class="fav-service">${fav.serviceNo}</div>
                    <div class="fav-stop">Stop ${fav.stopCode}</div>
                    <small class="fav-status">${status}</small>
                </div>
                <div class="fav-timings-group">${timingsHtml}</div>
                ${crowdClass ? `<span class="crowd-dot-sm fav-crowd-dot ${crowdClass}" aria-label="Crowd level"></span>` : ''}
            `;
        });
        this.favoriteDisplayTimer = this.nextDisplayTimer(displayed, now, () => this.renderFavoriteTimes());
    }

    async refreshFavoriteTimings() {
        if (this.state.favorites.length === 0) return;
        const request = ++this.state.favoritesRequest;
        this.state.favoritesRefreshing = true;
        try {
            await this.fetchFavoriteTimings(request);
        } finally {
            if (request === this.state.favoritesRequest) this.state.favoritesRefreshing = false;
        }
    }

    async fetchFavoriteTimings(request) {
        // Fetch each favorite's timing
        // We do it stop by stop to be efficient if multiple services are at same stop
        const stopGroups = {};
        this.state.favorites.forEach(f => {
            if (!stopGroups[f.stopCode]) stopGroups[f.stopCode] = [];
            stopGroups[f.stopCode].push(f.serviceNo);
            const key = `${f.stopCode}_${f.serviceNo}`;
            this.state.favTimings[key] = [];
            this.state.favStatus[key] = 'Checking';
        });
        this.renderFavorites();

        const newTimings = {};
        const newStatus = {};
        const stopCodes = Object.keys(stopGroups);
        const chunkSize = 5;

        for (let i = 0; i < stopCodes.length; i += chunkSize) {
            if (request !== this.state.favoritesRequest) return;
            const chunk = stopCodes.slice(i, i + chunkSize);
            // Extend the deadline as each timely group finishes. A late response
            // after suspension must not make older partial results fresh again.
            const now = Date.now();
            if (i === 0 || now < this.state.favoriteChunkDeadline) {
                this.state.favoriteChunkDeadline = now + LTA_API.arrivalTimeoutMs;
            }

            await Promise.all(chunk.map(async (stopCode) => {
                try {
                    const data = await LTA_API.getBusArrival(stopCode);
                    for (const serviceNo of stopGroups[stopCode]) {
                        const key = `${stopCode}_${serviceNo}`;
                        newTimings[key] = [];
                        newStatus[key] = 'Live';
                    }
                    if (data && data.Services) {
                        data.Services.forEach(s => {
                            if (stopGroups[stopCode].includes(s.ServiceNo)) {
                                // Store array of valid next buses
                                const nextBuses = [];
                                for (const bus of [s.NextBus, s.NextBus2, s.NextBus3]) {
                                    if (bus && LTA_API.parseArrivalTime(bus.EstimatedArrival) !== null) nextBuses.push(bus);
                                }

                                newTimings[`${stopCode}_${s.ServiceNo}`] = nextBuses;
                            }
                        });
                    }
                } catch (err) {
                    for (const serviceNo of stopGroups[stopCode]) {
                        const key = `${stopCode}_${serviceNo}`;
                        newTimings[key] = [];
                        newStatus[key] = 'Unavailable';
                    }
                    console.warn(`Failed to refresh fav timings for stop ${stopCode}:`, err);
                }
            }));
        }

        if (request !== this.state.favoritesRequest) return;
        this.state.favTimings = newTimings;
        this.state.favStatus = newStatus;
        this.renderFavorites();
    }

    async openFavorite(stopCode, serviceNo) {
        this.elements.busStopInput.value = stopCode;
        const acceptedRequest = await this.searchBusStop();

        // A search superseded by a later click cannot select its old favorite,
        // even if both favorites share a stop code.
        if (acceptedRequest !== undefined && acceptedRequest === this.state.searchRequest &&
            this.state.currentBusStop === stopCode && this.state.services.some(s => s.ServiceNo === serviceNo)) {
            await this.selectService(serviceNo);
        }
    }

    // ========================================
    // Recent Searches
    // ========================================

    loadRecentSearches() {
        const recent = JSON.parse(localStorage.getItem('recent_searches') || '[]');
        this.renderRecentSearches(recent);
    }

    saveRecentSearch(busStopCode) {
        let recent = JSON.parse(localStorage.getItem('recent_searches') || '[]');

        // Remove if exists (to move to front)
        recent = recent.filter(code => code !== busStopCode);

        // Add to front
        recent.unshift(busStopCode);

        // Keep only last 5
        recent = recent.slice(0, 5);

        localStorage.setItem('recent_searches', JSON.stringify(recent));
        this.renderRecentSearches(recent);
    }

    renderRecentSearches(searches) {
        if (searches.length === 0) {
            this.elements.recentSearches.innerHTML = '';
            return;
        }

        this.elements.recentSearches.innerHTML = searches.map(code => `
            <button class="recent-chip" data-code="${code}">${code}</button>
        `).join('');

        // Add click handlers
        this.elements.recentSearches.querySelectorAll('.recent-chip').forEach(chip => {
            chip.addEventListener('click', () => {
                this.elements.busStopInput.value = chip.dataset.code;
                this.searchBusStop();
            });
        });
    }

    // ========================================
    // Bus Stop Search
    // ========================================

    async searchBusStop() {
        const request = ++this.state.searchRequest;
        const busStopCode = this.elements.busStopInput.value.trim();

        if (!busStopCode) {
            this.showError('Please enter a bus stop code');
            return;
        }

        if (!/^\d{5}$/.test(busStopCode)) {
            this.showError('Bus stop code must be 5 digits');
            return;
        }
        ++this.state.arrivalsRequest;
        this.state.currentBusStop = null;
        this.state.currentService = null;
        this.state.services = [];
        this.state.serviceUpdatedAt = {};
        this.state.updatedAt = null;
        this.state.stale = false;
        this.state.refreshing = false;
        this.elements.autoRefreshStatus.textContent = 'Checking live data';

        this.showLoading();
        this.hideError();
        this.hideSections();

        try {
            const data = await LTA_API.getBusArrival(busStopCode);
            if (request !== this.state.searchRequest) return;

            if (!data.Services || data.Services.length === 0) {
                this.elements.autoRefreshStatus.textContent = 'Live response: no services';
                this.showError('No services currently available at this stop.');
                return;
            }

            // Save to recent searches
            this.saveRecentSearch(busStopCode);

            // Update state
            this.state.currentBusStop = busStopCode;
            this.state.services = data.Services;
            this.state.isDemo = data._isDemo || false;
            this.state.updatedAt = data._updatedAt;
            this.state.serviceUpdatedAt = Object.fromEntries(data.Services.map(s => [s.ServiceNo, data._updatedAt]));

            // Show results
            this.hideLoading();
            this.showStopInfo(busStopCode, data._isDemo);
            this.showServices(data.Services);
            return request;

        } catch (error) {
            console.error('Search error:', error);
            if (request !== this.state.searchRequest) return;
            this.elements.autoRefreshStatus.textContent = 'Live data unavailable';
            this.showError('Live bus data unavailable. Please try again.');
        }
    }

    showStopInfo(busStopCode, isDemo = false) {
        this.elements.stopName.textContent = isDemo ? '⚠️ DEMO MODE' : 'Bus Stop';
        this.elements.stopCode.textContent = isDemo
            ? `Stop Code: ${busStopCode} (API not active yet)`
            : `Stop Code: ${busStopCode}`;
        this.elements.stopInfo.classList.remove('hidden');

        // Update footer to show demo status
        if (isDemo) {
            this.elements.autoRefreshStatus.textContent = '⚠️ Demo Mode - API key not yet activated';
            this.elements.autoRefreshStatus.style.color = 'var(--warning)';
        } else {
            this.elements.autoRefreshStatus.style.color = '';
            this.elements.autoRefreshStatus.textContent = 'Live data';
        }
    }

    // ========================================
    // Bus Services
    // ========================================

    showServices(services) {
        // Sort services numerically (handling letters like 961M)
        services.sort((a, b) => {
            const numA = parseInt(a.ServiceNo);
            const numB = parseInt(b.ServiceNo);
            if (numA !== numB) return numA - numB;
            return a.ServiceNo.localeCompare(b.ServiceNo);
        });

        this.elements.servicesGrid.innerHTML = services.map(service => `
            <button class="service-btn" data-service="${service.ServiceNo}">
                ${service.ServiceNo}
            </button>
        `).join('');

        // Add click handlers
        this.elements.servicesGrid.querySelectorAll('.service-btn').forEach(btn => {
            btn.addEventListener('click', () => this.selectService(btn.dataset.service));
        });

        this.elements.servicesSection.classList.remove('hidden');
    }

    async selectService(serviceNo) {
        if (!this.state.currentBusStop || !this.state.services.some(s => s.ServiceNo === serviceNo)) return;
        const stopCode = this.state.currentBusStop;
        // Update UI
        this.elements.servicesGrid.querySelectorAll('.service-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.service === serviceNo);
        });

        // Update state
        ++this.state.arrivalsRequest;
        this.state.currentService = serviceNo;
        this.state.updatedAt = this.state.serviceUpdatedAt[serviceNo] ?? null;
        this.state.refreshing = false;
        this.state.stale = false;

        this.updateFavoriteBtn();
        // Show arrivals
        await this.refreshArrivals();
        if (this.state.currentBusStop !== stopCode || this.state.currentService !== serviceNo) return;

        // Update favorite button state
        this.updateFavoriteBtn();

        // Start auto-refresh
        this.startAutoRefresh();
    }

    // ========================================
    // Arrivals Display
    // ========================================

    // parseArrivalTime floors minutes and includes the exact ETA in "Arr".
    // Wake once for the first change among the visible buses, even after a slow render.
    nextDisplayTimer(buses, now, render) {
        if (!buses.length) return null;
        let next = Infinity;
        for (const bus of buses) {
            const remaining = LTA_API.parseArrivalTimestamp(bus.EstimatedArrival) - now;
            next = Math.min(next, now + (remaining % 60000) + 1);
        }
        return setTimeout(render, Math.max(0, next - Date.now()));
    }

    async showArrivals(serviceNo) {
        this.elements.selectedBus.querySelector('.bus-number').textContent = `Bus ${serviceNo}`;
        this.renderArrivalTimes(serviceNo);
        this.updateTimestamp();
        this.elements.arrivalsSection.classList.remove('hidden');
    }

    renderArrivalTimes(serviceNo) {
        clearTimeout(this.arrivalDisplayTimer);
        const service = this.state.services.find(s => s.ServiceNo === serviceNo);
        const now = Date.now();
        const arrivals = this.state.stale || this.state.refreshing ? [] :
            [service?.NextBus, service?.NextBus2, service?.NextBus3]
                .filter(Boolean)
                .map(data => ({ data, arrivalTime: LTA_API.parseArrivalTime(data.EstimatedArrival, now) }))
                .filter(a => a.arrivalTime !== null)
                .map((entry, i) => ({ ...entry, label: ['Next Bus', '2nd Bus', '3rd Bus'][i] }));

        if (arrivals.length === 0) {
            this.elements.arrivalsList.innerHTML = `
                <div class="arrival-card">
                    <div class="arrival-info">
                        <span class="arrival-label">${this.state.stale ? 'Live arrivals unavailable' : this.state.refreshing ? 'Checking live arrivals' : 'No arrivals'}</span>
                        <span class="arrival-time">--</span>
                    </div>
                </div>
            `;
        } else {
            this.elements.arrivalsList.innerHTML = arrivals.map(({ data, label, arrivalTime }, index) => {
                const formattedTime = LTA_API.formatTime(data.EstimatedArrival);
                const crowd = LTA_API.getCrowdInfo(data.Load);
                const busType = LTA_API.getBusType(data.Type);
                const isArriving = arrivalTime === 'Arr';

                return `
                    <div class="arrival-card animate-in" style="animation-delay: ${index * 0.1}s">
                        <div class="arrival-info">
                            <span class="arrival-label">${label}</span>
                            <div class="arrival-timing-group">
                                <div class="arrival-eta">
                                    <span class="eta-label">ETA</span>
                                    <span class="eta-time">${formattedTime}</span>
                                </div>
                                <span class="arrival-time ${isArriving ? 'arriving' : ''}">${arrivalTime}</span>
                            </div>
                            <div class="arrival-meta">
                                <span class="bus-type">${busType}</span>
                            </div>
                        </div>
                        <div class="crowd-indicator">
                            <span class="crowd-dot ${crowd.cssClass}"></span>
                            <span class="crowd-label">${crowd.label}</span>
                        </div>
                    </div>
                `;
            }).join('');
        }

        this.arrivalDisplayTimer = this.nextDisplayTimer(arrivals.map(a => a.data), now, () => {
            if (serviceNo === this.state.currentService) this.renderArrivalTimes(serviceNo);
        });
    }

    updateTimestamp() {
        const time = this.state.updatedAt;
        const previous = Number.isFinite(time) ? new Date(time).toLocaleTimeString('en-SG', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        }) : null;
        const suffix = previous ? ` | Last successful update: ${previous}` : '';
        this.elements.lastUpdated.textContent = this.state.stale
            ? `Unavailable${suffix}` : this.state.refreshing
                ? `Refreshing${suffix}` : previous ? `Last updated: ${previous}` : 'No successful update';
        this.elements.autoRefreshStatus.textContent = this.state.stale
            ? 'Live data unavailable' : this.state.refreshing
                ? 'Checking live data' : 'Live data - auto-refresh every 30s';
    }

    async refreshArrivals() {
        const { currentBusStop, currentService } = this.state;
        if (!currentBusStop || !currentService || this.state.refreshing) return;
        const request = ++this.state.arrivalsRequest;
        this.state.refreshing = true;
        this.state.stale = false;
        const icon = this.elements.refreshBtn.querySelector('svg');
        icon.style.animation = 'spin 0.5s linear';
        await this.showArrivals(currentService);

        try {
            const data = await LTA_API.getBusArrival(currentBusStop, currentService);
            if (request !== this.state.arrivalsRequest) return;
            // Keep the other service choices when the endpoint returns just one.
            const service = data.Services.find(s => s.ServiceNo === currentService) || { ServiceNo: currentService };
            this.state.services = this.state.services.map(s => s.ServiceNo === currentService ? service : s);
            this.state.updatedAt = data._updatedAt;
            this.state.serviceUpdatedAt[currentService] = data._updatedAt;

        } catch (error) {
            if (request !== this.state.arrivalsRequest) return;
            this.state.stale = true;
            console.error('Refresh error:', error);
        } finally {
            if (request === this.state.arrivalsRequest) {
                this.state.refreshing = false;
                icon.style.animation = '';
                await this.showArrivals(currentService);
            }
        }
    }

    // ========================================
    // Auto Refresh
    // ========================================

    startAutoRefresh() {
        // Clear existing interval
        this.stopAutoRefresh();

        // Refresh every 30 seconds
        this.state.autoRefreshInterval = setInterval(() => {
            this.refreshArrivals();
        }, 30000);

        this.updateTimestamp();
        this.elements.autoRefreshStatus.style.color = '';
    }

    stopAutoRefresh() {
        if (this.state.autoRefreshInterval) {
            clearInterval(this.state.autoRefreshInterval);
            this.state.autoRefreshInterval = null;
        }
    }

    startGlobalRefresh() {
        // Let slow batches finish. Only explicit refreshes can supersede them.
        setInterval(() => {
            if (this.state.favorites.length > 0 && !this.state.favoritesRefreshing) {
                this.refreshFavoriteTimings();
            }
        }, 30000);
    }

    // ========================================
    // UI States
    // ========================================

    showLoading() {
        // Skeleton loader
        this.elements.loading.classList.remove('hidden');
        this.elements.loading.innerHTML = `
            <div class="skeleton skeleton-circle" style="margin-bottom: 20px"></div>
            <div class="skeleton skeleton-text" style="width: 200px"></div>
            <div class="skeleton skeleton-text" style="width: 150px"></div>
        `;
    }

    hideLoading() {
        this.elements.loading.classList.add('hidden');
    }

    showError(message) {
        this.hideLoading();
        this.elements.errorMessage.textContent = message;
        this.elements.error.classList.remove('hidden');
    }

    hideError() {
        this.elements.error.classList.add('hidden');
    }

    hideSections() {
        clearTimeout(this.arrivalDisplayTimer);
        this.elements.stopInfo.classList.add('hidden');
        this.elements.servicesSection.classList.add('hidden');
        this.elements.arrivalsSection.classList.add('hidden');
        this.stopAutoRefresh();
    }

    retryLastAction() {
        this.hideError();
        this.searchBusStop();
    }
}

// Initialize app when DOM is ready
// Initialize app when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    console.log('SG Bus App v3.1 Loaded'); // Version Check
    window.app = new BusTimingApp();


    // Register Service Worker
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./service-worker.js')
            .then(reg => console.log('Service Worker Registered', reg))
            .catch(err => console.log('Service Worker Failed', err));
    }
});
