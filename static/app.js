/**
 * Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
 * Copyright (C) 2026 Kolej Live Contributors
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program; if not, write to the Free Software
 * Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301, USA.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// Cookie & Storage Helpers for Favorites (Device Persistence)
function setCookie(name, value, days = 365) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function getCookie(name) {
  const prefix = encodeURIComponent(name) + '=';
  const cookies = document.cookie ? document.cookie.split(';') : [];
  for (let c of cookies) {
    c = c.trim();
    if (c.indexOf(prefix) === 0) {
      try {
        return decodeURIComponent(c.substring(prefix.length));
      } catch (e) {
        return c.substring(prefix.length);
      }
    }
  }
  return null;
}


// NTP & Poland Server Time Synchronization
async function syncServerTime() {
  try {
    const res = await fetch('/api/time');
    if (res.ok) {
      const data = await res.json();
      state.serverTimeData = data;
      if (typeof data.timestamp === 'number') {
        const serverMs = data.timestamp * 1000;
        state.serverTimeOffset = Date.now() - serverMs;
      }
      if (data.time_str && elements.homeStatsTime) {
        elements.homeStatsTime.textContent = data.time_str;
      }
    }
  } catch (e) {
    console.warn('syncServerTime note:', e);
  }
}

function getPolandNow() {
  if (typeof state.serverTimeOffset === 'number' && state.serverTimeOffset !== 0) {
    return new Date(Date.now() - state.serverTimeOffset);
  }
  return new Date();
}

function loadInitialFavorites() {
  try {
    const p = new URLSearchParams(window.location.search);
    if (p.has('mock_fav_stations')) {
      const names = p.get('mock_fav_stations').split(',');
      return {
        stations: names.map(n => ({ name: n.trim(), id: n.trim() })),
        routes: p.has('mock_fav_routes') ? [{ from: 'Warszawa Zachodnia', to: 'Pruszków' }] : []
      };
    }
  } catch (e) {}
  let favs = null;
  // 1. Check cookies on device
  const cookieData = getCookie('kolej_favs');
  if (cookieData) {
    try {
      favs = JSON.parse(cookieData);
    } catch (e) {}
  }
  // 2. Fall back to localStorage
  if (!favs) {
    const localData = localStorage.getItem('kolej_favs');
    if (localData) {
      try {
        favs = JSON.parse(localData);
      } catch (e) {}
    }
  }
  if (!favs || typeof favs !== 'object') {
    favs = { stations: [], routes: [] };
  }
  if (!Array.isArray(favs.stations)) favs.stations = [];
  if (!Array.isArray(favs.routes)) favs.routes = [];
  return favs;
}

// State
const savedInterval = localStorage.getItem('kolej_refresh_interval');
const initialInterval = savedInterval !== null ? parseInt(savedInterval, 10) : 60;

// =========================================
// HALLOWEEN SPECIAL EVENT THEME (do 2 listopada 23:59:59)
// =========================================
function isHalloweenActive() {
  try {
    if (typeof window !== 'undefined' && window.location) {
      const p = new URLSearchParams(window.location.search);
      if (p.get('halloween') === '1') return true;
      if (p.get('halloween') === '0') return false;
    }
  } catch (e) {}
  const now = new Date();
  const m = now.getMonth(); // 9 = Październik, 10 = Listopad
  const d = now.getDate();
  // Aktywny corocznie w okresie 24 października - 2 listopada
  return (m === 9 && d >= 24) || (m === 10 && d <= 2);
}

const state = {
  activeView: localStorage.getItem('kolej_active_view') || 'home',
  theme: (function () {
    if (isHalloweenActive()) {
      const prev = localStorage.getItem('kolej_theme');
      if (prev && prev !== 'halloween' && !localStorage.getItem('kolej_theme_saved_pre_halloween')) {
        localStorage.setItem('kolej_theme_saved_pre_halloween', prev);
      }
      return 'halloween';
    }
    const t = localStorage.getItem('kolej_theme_saved_pre_halloween') || localStorage.getItem('kolej_theme') || getCookie('kolej_theme') || 'cyber-dark';
    if (t === 'glass' || t === 'ios-glass' || t === 'halloween') {
      return 'cyber-dark';
    }
    return t;
  })(),
  mapProvider: 'osm',
  currentStation: {
    name: localStorage.getItem('kolej_station_name') || 'Warszawa Śródmieście',
    id: localStorage.getItem('kolej_station_id') || 'A=1@O=Warszawa Śródmieście@X=21006509@Y=52229981@U=51@L=5100065@B=1@p=1792585480@'
  },
  routeFrom: {
    name: '',
    id: ''
  },
  routeTo: {
    name: '',
    id: ''
  },
  operatorFilter: (localStorage.getItem('kolej_operator_filter') === 'skm_km' || !localStorage.getItem('kolej_operator_filter')) ? 'all' : localStorage.getItem('kolej_operator_filter'),
  autoRefreshInterval: isNaN(initialInterval) ? 60 : initialInterval,
  timerRemaining: isNaN(initialInterval) ? 60 : initialInterval,
  refreshTimer: null,
  countdownInterval: null,
  disruptions: [],
  delaysData: null,
  delayedLines: [],
  disruptionsActiveTab: 'notices',
  delaysSubView: 'lines',
  delaysLineFilterQuery: '',
  delaysSelectedStation: 'all',
  delaysStationData: null,
  departures: [],
  connections: [],
  popularStationsList: [],
  deferredPrompt: null,
  vapidPublicKey: null,
  pushSubscription: null,
  observedLines: JSON.parse(localStorage.getItem('kolej_observed_lines') || getCookie('kolej_observed_lines') || '[]'),
  favorites: loadInitialFavorites(),
  scheduleFilter: {
    mode: 'now',
    date: null,
    time: null
  },
  linesList: [],
  linesOperatorFilter: 'all',
  selectedLine: null,
  selectedDirection: null,
  lineContextStation: null,
  statsTrainsData: null,
  statsTrainsOperator: 'all',
  serverTimeOffset: 0
};

// DOM Elements Reference
const elements = {
  brandBtn: document.getElementById('brandBtn'),
  versionBadge: document.getElementById('versionBadge'),
  settingsBtn: document.getElementById('settingsBtn'),
  settingsModal: document.getElementById('settingsModal'),
  closeSettingsModalBtn: document.getElementById('closeSettingsModalBtn'),
  changelogModal: document.getElementById('changelogModal'),
  closeChangelogModalBtn: document.getElementById('closeChangelogModalBtn'),
  changelogModalBody: document.getElementById('changelogModalBody'),
  footerVersionBtn: document.getElementById('footerVersionBtn'),
  openChangelogBtn: document.getElementById('openChangelogBtn'),
  footerMapInfo: document.getElementById('footerMapInfo'),
  themeCards: document.querySelectorAll('.theme-card'),
  mapOptionOsm: document.getElementById('mapOptionOsm'),
  mapOptionGoogle: document.getElementById('mapOptionGoogle'),
  openNotifyFromSettingsBtn: document.getElementById('openNotifyFromSettingsBtn'),
  openChangelogFromSettingsBtn: document.getElementById('openChangelogFromSettingsBtn'),
  openTechSpecFromSettingsBtn: document.getElementById('openTechSpecFromSettingsBtn'),
  techSpecModal: document.getElementById('techSpecModal'),
  closeTechSpecModalBtn: document.getElementById('closeTechSpecModalBtn'),
  homeChoiceView: document.getElementById('homeChoiceView'),
  stationView: document.getElementById('stationView'),
  routeView: document.getElementById('routeView'),
  linesView: document.getElementById('linesView'),
  btnChooseLine: document.getElementById('btnChooseLine'),
  btnChooseStation: document.getElementById('btnChooseStation'),
  btnChooseRoute: document.getElementById('btnChooseRoute'),
  btnChooseRouteWatch: document.getElementById('btnChooseRouteWatch'),
  routeWatchHomeMeta: document.getElementById('routeWatchHomeMeta'),
  routeWatchFromPlannerBtn: document.getElementById('routeWatchFromPlannerBtn'),
  routeWatchModal: document.getElementById('routeWatchModal'),
  closeRouteWatchModalBtn: document.getElementById('closeRouteWatchModalBtn'),
  radarPromoModal: document.getElementById('radarPromoModal'),
  closeRadarPromoBtn: document.getElementById('closeRadarPromoBtn'),
  radarPromoTryBtn: document.getElementById('radarPromoTryBtn'),
  radarPromoDismissBtn: document.getElementById('radarPromoDismissBtn'),
  homeFavoritesSection: document.getElementById('homeFavoritesSection'),
  homeFavoritesList: document.getElementById('homeFavoritesList'),
  homeFavManageBtn: document.getElementById('homeFavManageBtn'),
  favHeaderBtn: document.getElementById('favHeaderBtn'),
  favHeaderDot: document.getElementById('favHeaderDot'),
  favoritesModal: document.getElementById('favoritesModal'),
  closeFavoritesModalBtn: document.getElementById('closeFavoritesModalBtn'),
  favModalStationsList: document.getElementById('favModalStationsList'),
  favModalRoutesList: document.getElementById('favModalRoutesList'),
  favModalStationCount: document.getElementById('favModalStationCount'),
  favModalRouteCount: document.getElementById('favModalRouteCount'),
  favModalEmptyState: document.getElementById('favModalEmptyState'),
  favModalStationSearch: document.getElementById('favModalStationSearch'),
  favModalClearSearch: document.getElementById('favModalClearSearch'),
  favModalSearchResults: document.getElementById('favModalSearchResults'),
  stationDateTimeBar: document.getElementById('stationDateTimeBar'),
  dtBtnNow: document.getElementById('dtBtnNow'),
  dtBtnToday: document.getElementById('dtBtnToday'),
  dtBtnTomorrow: document.getElementById('dtBtnTomorrow'),
  dtBtnCustom: document.getElementById('dtBtnCustom'),
  dtInputsPanel: document.getElementById('dtInputsPanel'),
  dtDateInput: document.getElementById('dtDateInput'),
  dtTimeInput: document.getElementById('dtTimeInput'),
  dtHourSelect: document.getElementById('dtHourSelect'),
  dtMinuteSelect: document.getElementById('dtMinuteSelect'),
  dtApplyBtn: document.getElementById('dtApplyBtn'),
  dtCancelBtn: document.getElementById('dtCancelBtn'),
  dtActiveBanner: document.getElementById('dtActiveBanner'),
  dtBannerText: document.getElementById('dtBannerText'),
  dtBannerResetBtn: document.getElementById('dtBannerResetBtn'),
  routeFavBtn: document.getElementById('routeFavBtn'),
  routeMapAllBtn: document.getElementById('routeMapAllBtn'),
  homeDisruptionsNotice: document.getElementById('homeDisruptionsNotice'),
  homeDelaysRow: document.getElementById('homeDelaysRow'),
  homeDisruptionsText: document.getElementById('homeDisruptionsText'),
  homeDisruptionsIcon: document.getElementById('homeDisruptionsIcon'),
  homeDisruptionsBtnLabel: document.getElementById('homeDisruptionsBtnLabel'),
  homeDelaysCard: document.getElementById('homeDelaysCard'),
  homeDelaysCardIcon: document.getElementById('homeDelaysCardIcon'),
  homeDelaysCardTitle: document.getElementById('homeDelaysCardTitle'),
  homeDelaysCardBadge: document.getElementById('homeDelaysCardBadge'),
  homeDelaysCardBtnLabel: document.getElementById('homeDelaysCardBtnLabel'),
  homeDelaysCardBody: document.getElementById('homeDelaysCardBody'),
  stationBackHomeBtn: document.getElementById('stationBackHomeBtn'),
  stationSwitchToRouteBtn: document.getElementById('stationSwitchToRouteBtn'),
  stationSwitchToLinesBtn: document.getElementById('stationSwitchToLinesBtn'),
  stationLineContextBanner: document.getElementById('stationLineContextBanner'),
  stationBackToLineBtn: document.getElementById('stationBackToLineBtn'),
  stationBackToLineText: document.getElementById('stationBackToLineText'),
  routeBackHomeBtn: document.getElementById('routeBackHomeBtn'),
  routeSwitchToStationBtn: document.getElementById('routeSwitchToStationBtn'),
  routeSwitchToLinesBtn: document.getElementById('routeSwitchToLinesBtn'),
  linesBackHomeBtn: document.getElementById('linesBackHomeBtn'),
  linesSwitchToStationBtn: document.getElementById('linesSwitchToStationBtn'),
  linesSwitchToRouteBtn: document.getElementById('linesSwitchToRouteBtn'),
  linesListStep: document.getElementById('linesListStep'),
  linesCardsGrid: document.getElementById('linesCardsGrid'),
  lineFilterInput: document.getElementById('lineFilterInput'),
  linesOpPills: document.querySelectorAll('.lines-op-pill'),
  lineDirectionsStep: document.getElementById('lineDirectionsStep'),
  lineBackToListBtn: document.getElementById('lineBackToListBtn'),
  lineHeroCard: document.getElementById('lineHeroCard'),
  lineDirectionsGrid: document.getElementById('lineDirectionsGrid'),
  lineStationsStep: document.getElementById('lineStationsStep'),
  lineBackToDirsBtn: document.getElementById('lineBackToDirsBtn'),
  lineDirectionSummaryCard: document.getElementById('lineDirectionSummaryCard'),
  lineStationsTimeline: document.getElementById('lineStationsTimeline'),
  routeFromInput: document.getElementById('routeFromInput'),
  autocompleteFromDropdown: document.getElementById('autocompleteFromDropdown'),
  routeSwapBtn: document.getElementById('routeSwapBtn'),
  routeToInput: document.getElementById('routeToInput'),
  autocompleteToDropdown: document.getElementById('autocompleteToDropdown'),
  routeSamplePills: document.querySelectorAll('.route-sample-pill'),
  routeSearchBtn: document.getElementById('routeSearchBtn'),
  routeResultsHeader: document.getElementById('routeResultsHeader'),
  routeResultsTitle: document.getElementById('routeResultsTitle'),
  routeResultsCount: document.getElementById('routeResultsCount'),
  routeResultsList: document.getElementById('routeResultsList'),
  stationInput: document.getElementById('stationInput'),
  autocompleteDropdown: document.getElementById('autocompleteDropdown'),
  quickStationsContainer: document.getElementById('quickStations'),
  departuresList: document.getElementById('departuresList'),
  currentStationName: document.getElementById('currentStationName'),
  filterButtons: document.querySelectorAll('.filter-bar .filter-btn'),
  stationFilterDelayedBtn: document.getElementById('stationFilterDelayedBtn'),
  stationDelayedCount: document.getElementById('stationDelayedCount'),
  stationDelaysBanner: document.getElementById('stationDelaysBanner'),
  refreshBtn: document.getElementById('refreshBtn'),
  refreshBar: document.getElementById('refreshBar'),
  disruptionCard: document.getElementById('disruptionCard'),
  disruptionBadge: document.getElementById('disruptionBadge'),
  disruptionList: document.getElementById('disruptionList'),
  installBanner: document.getElementById('installBanner'),
  installBtn: document.getElementById('installBtn'),
  notifyBtn: document.getElementById('notifyBtn'),
  notifyDot: document.getElementById('notifyDot'),
  notifyModal: document.getElementById('notifyModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  pushToggle: document.getElementById('pushToggle'),
  pushStatusText: document.getElementById('pushStatusText'),
  linesContainer: document.getElementById('linesContainer'),
  saveLinesBtn: document.getElementById('saveLinesBtn'),
  testPushBtn: document.getElementById('testPushBtn'),
  disruptionsModal: document.getElementById('disruptionsModal'),
  disruptionsModalTitleText: document.getElementById('disruptionsModalTitleText'),
  closeDisruptionsModalBtn: document.getElementById('closeDisruptionsModalBtn'),
  disruptionsModalTabs: document.getElementById('disruptionsModalTabs'),
  tabBtnNotices: document.getElementById('tabBtnNotices'),
  tabBtnDelays: document.getElementById('tabBtnDelays'),
  disruptionsNoticesTabBadge: document.getElementById('disruptionsNoticesTabBadge'),
  disruptionsDelaysTabBadge: document.getElementById('disruptionsDelaysTabBadge'),
  disruptionsModalList: document.getElementById('disruptionsModalList'),
  // Disruption Detail Modal
  disruptionDetailModal: document.getElementById('disruptionDetailModal'),
  closeDisruptionDetailModalBtn: document.getElementById('closeDisruptionDetailModalBtn'),
  closeDisruptionDetailActionBtn: document.getElementById('closeDisruptionDetailActionBtn'),
  disruptionDetailSourceBadge: document.getElementById('disruptionDetailSourceBadge'),
  disruptionDetailTime: document.getElementById('disruptionDetailTime'),
  disruptionDetailTitle: document.getElementById('disruptionDetailTitle'),
  disruptionDetailLines: document.getElementById('disruptionDetailLines'),
  disruptionDetailDesc: document.getElementById('disruptionDetailDesc'),
  disruptionDetailExtLink: document.getElementById('disruptionDetailExtLink'),
  // Map Modal
  mapModal: document.getElementById('mapModal'),
  closeMapModalBtn: document.getElementById('closeMapModalBtn'),
  mapModalTitle: document.getElementById('mapModalTitle'),
  railwayMap: document.getElementById('railwayMap'),
  mapStopsSummary: document.getElementById('mapStopsSummary'),
  mapExternalLink: document.getElementById('mapExternalLink'),
  // Update Splash Modal
  updateSplashModal: document.getElementById('updateSplashModal'),
  updateSplashVer: document.getElementById('updateSplashVer'),
  updateProgressFill: document.getElementById('updateProgressFill'),
  updateProgressLabel: document.getElementById('updateProgressLabel'),
  updateProgressPercent: document.getElementById('updateProgressPercent'),
  updateSkipBtn: document.getElementById('updateSkipBtn'),
  // Daily Trains Stats
  homeTrainsStatsSection: document.getElementById('homeTrainsStatsSection'),
  homeStatsTime: document.getElementById('homeStatsTime'),
  // Onboarding Wizard Modal (v0.99)
  onboardingModal: document.getElementById('onboardingModal'),
  skipOnboardingBtn: document.getElementById('skipOnboardingBtn'),
  wizardPrevBtn: document.getElementById('wizardPrevBtn'),
  wizardNextBtn: document.getElementById('wizardNextBtn'),
  wizardFinishBtn: document.getElementById('wizardFinishBtn'),
  openWizardFromSettingsBtn: document.getElementById('openWizardFromSettingsBtn'),
  wizardThemeGrid: document.getElementById('wizardThemeGrid'),
  wizardMapChoices: document.getElementById('wizardMapChoices'),
  wizardSkmPills: document.getElementById('wizardSkmPills'),
  wizardKmPills: document.getElementById('wizardKmPills'),
  wizardRePills: document.getElementById('wizardRePills'),
  wizardLinesSummary: document.getElementById('wizardLinesSummary'),
  wizardStationInput: document.getElementById('wizardStationInput'),
  wizardStationClearBtn: document.getElementById('wizardStationClearBtn'),
  wizardStationResults: document.getElementById('wizardStationResults'),
  wizardQuickChips: document.getElementById('wizardQuickChips'),
  wizardSavedFavsBanner: document.getElementById('wizardSavedFavsBanner'),
  wizardIntervalsGrid: document.getElementById('wizardIntervalsGrid'),
  statNumTotal: document.getElementById('statNumTotal'),
  statNumCompleted: document.getElementById('statNumCompleted'),
  statNumTransit: document.getElementById('statNumTransit'),
  statNumUpcoming: document.getElementById('statNumUpcoming'),
  statDescCompleted: document.getElementById('statDescCompleted'),
  statDescTransit: document.getElementById('statDescTransit'),
  statDescUpcoming: document.getElementById('statDescUpcoming'),
  statBarCompleted: document.getElementById('statBarCompleted'),
  statBarTransit: document.getElementById('statBarTransit'),
  statBarUpcoming: document.getElementById('statBarUpcoming'),
  legendPctCompleted: document.getElementById('legendPctCompleted'),
  legendPctTransit: document.getElementById('legendPctTransit'),
  legendPctUpcoming: document.getElementById('legendPctUpcoming'),
  statsOpBtns: document.querySelectorAll('.stats-op-btn'),
  settingsAppVer: document.getElementById('settingsAppVer')
};

// 0. Changelog & System Preferences (Themes & Map Provider)
const CURRENT_APP_VERSION = 'v1.0.21';

const CHANGELOG = [
  {
    version: 'v1.0.21',
    date: '23 grudnia 2026',
    title: 'Wydanie 1.0.21: Aktualizacja katalogu linii S40 oraz RE91',
    current: true,
    changes: [
      'Zaktualizowano przebieg i kierunki linii SKM S40 (dodano relację Piaseczno ⟷ Warszawa Rakowiec) oraz KM RE91 (rozszerzono trasę o odcinek warszawski przez Młynów, Gdańską, Legionowo i Modlin).'
    ]
  },
  {
    version: 'v1.0.20',
    date: '20 grudnia 2026',
    title: 'Wydanie 1.0.20: Zmiany kosmetyczne i drobne poprawki w interfejsie',
    current: false,
    changes: [
      'Zmiany kosmetyczne i drobne poprawki w interfejsie.'
    ]
  },
  {
    version: 'v1.0.19',
    date: '20 grudnia 2026',
    title: 'Wydanie 1.0.19: 3 najbliższe stacje na karcie odjazdu i numer toru na Pulpicie',
    current: false,
    changes: [
      'Dodano podgląd 3 najbliższych stacji z godziną dotarcia (z uwzględnieniem opóźnień) bezpośrednio na kartach w zakładce „Tablica” — w jednej linii na PC oraz w czytelnym, zawijanym pasie nad przyciskami na telefonie.',
      'Rozszerzono mini-tablice ulubionych stacji na Pulpicie o numer toru obok peronu (np. P1/T3).',
      'Wyeliminowano okresowe komunikaty o braku odjazdów na Pulpicie (korzystanie ze wspólnego cache’u LIVE i ochrona przed nadpisywaniem poprawnych odjazdów pustą odpowiedzią).'
    ]
  },
  {
    version: 'v1.0.18',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.18: Prognozowanie opóźnień dla kolejnych stacji na trasie',
    current: false,
    changes: [
      'Dodano wyliczanie prognozowanych opóźnień dla kolejnych stacji na trasie opóźnionych pociągów (na podstawie cache’owanych postojów kursu) bez obciążania Bilkomu odpytywaniem dziesiątek tablic.',
      'W zakładce opóźnień i na Pulpicie wyraźnie rozdzielono węzły mierzone na żywo od stacji prognozowanych z biegu pociągów.'
    ]
  },
  {
    version: 'v1.0.17',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.17: Ochrona pamięci podręcznej opóźnień przed pustymi odpowiedziami Bilkom',
    current: false,
    changes: [
      'Zabezpieczono agregator opóźnień przed nadpisywaniem aktualnych danych zerowymi wynikami z syntetycznej tablicy awaryjnej, gdy Bilkom zwraca puste odpowiedzi lub błędy HTTP 500.'
    ]
  },
  {
    version: 'v1.0.16',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.16: Naprawa autoodświeżania, wyłączny OpenStreetMap i poprawki linii S3',
    current: false,
    changes: [
      'Naprawiono automatyczne odświeżanie (wznawianie timera po powrocie z tła/odblokowaniu ekranu oraz cykliczne odświeżanie mini-tablic na Pulpicie).',
      'Zastąpiono mylące oznaczenie „S30” z Bilkomu na kursach przez Centralną na Lotnisko Chopina właściwym kodem „S3” (do startu nowej linii S30 w dniu 17.01.2027 r.).',
      'Usunięto Google Maps i wybór dostawcy map — aplikacja korzysta teraz wyłącznie z OpenStreetMap.',
      'Usprawniono okno nowości po aktualizacji: wyświetla 3 ostatnie wydania i pozostaje otwarte do ręcznego zamknięcia przez użytkownika.'
    ]
  },
  {
    version: 'v1.0.15',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.15: Rozpoznawanie linii dla pociągów imiennych Kolei Mazowieckich',
    current: false,
    changes: [
      'Naprawiono wykrywanie numeru linii w szczegółach kursu Bilkom dla pociągów imiennych Kolei Mazowieckich (np. „RE1 KROSNO”), dzięki czemu na tablicach i w opóźnieniach wyświetlają się z właściwym kodem linii zamiast ogólnego „KM”.'
    ]
  },
  {
    version: 'v1.0.14',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.14: Podsumowanie łącznych opóźnień, jednorazowe okno nowości i wyrównanie filtra',
    current: false,
    changes: [
      'Dodano podsumowanie „Aktualne, łączne opóźnienie na monitorowanych stacjach” z sumą minut i liczbą pociągów na górze karty i zakładki opóźnień.',
      'Wprowadzono automatyczne, jednorazowe wyświetlanie listy zmian bieżącego wydania zaraz po uruchomieniu nowszej wersji aplikacji.',
      'Wyrównano wysokość i wyśrodkowanie przycisku filtra „Opóźnione (N)” względem pozostałych przycisków na tablicy stacji.'
    ]
  },
  {
    version: 'v1.0.13',
    date: '18 grudnia 2026',
    title: 'Wydanie 1.0.13: Precyzyjne oznaczanie linii KM (RL, R90, R6) oraz ukrycie S30 przed startem',
    current: false,
    changes: [
      'Usprawniono rozpoznawanie kodów linii Kolei Mazowieckich (korzystanie z lineCodeCache przed limitem zapytań HTTP, brak zapisu ogólnego „KM” przy błędzie sieci oraz dedukcja RL / R90 / R6 dla kursów w stronę Warszawy).',
      'Ukryto linię SKM S30 w kreatorze konfiguracji do dnia jej uruchomienia (17 stycznia 2027 r.).'
    ]
  },
  {
    version: 'v1.0.12',
    date: '14 grudnia 2026',
    title: 'Wydanie 1.0.12: Optymalizacja zużycia pamięci RAM i stabilność na Raspberry Pi / VPS',
    current: false,
    changes: [
      'Usunięto nieograniczony wzrost mapy lineCodeCache w parserze Bilkom (stabilny klucz przewoźnik + numer pociągu + kierunek oraz twardy limit 2000 wpisów).',
      'Ograniczono buforowanie pamięci podręcznej (MemoryCache do 500 wpisów + odzyskiwanie bucketów mapy) oraz bufor stron i pulę połączeń w 3 bazach SQLite (lines_overlay.db, push.db, telemetry.db).',
      'Ustawiono miękki limit pamięci runtime Go (GOMEMLIMIT 64 MiB) oraz zwalnianie pamięci do systemu operacyjnego (FreeOSMemory) po zakończeniu skanów watchera.'
    ]
  },
  {
    version: 'v1.0.11',
    date: '14 grudnia 2026',
    title: 'Wydanie 1.0.11: Naprawa tablicy stacji przy wyborze przyszłej daty i godziny',
    current: false,
    changes: [
      'Dodano pamięć podręczną identyfikatorów stacji (extId) w backendzie, dzięki czemu zmiana terminu (Dziś / Jutro / Kalendarz) dla przystanków spoza głównej listy nie gubi ID stacji.',
      'Zablokowano zwracanie cache’a LIVE i syntetycznego fallbacku „na teraz” przy zapytaniach o konkretną przyszłą datę/godzinę oraz wyeliminowano zatruwanie cache’a danymi syntetycznymi.',
      'Ograniczono liczbę równoległych zapytań szczegółów linii do 18 najbliższych kursów, zmniejszając ryzyko limitów i timeoutów po stronie Bilkomu.'
    ]
  },
  {
    version: 'v1.0.10',
    date: '14 grudnia 2026',
    title: 'Wydanie 1.0.10: Aktualizacja trasy SKM S40 i przegląd siatki połączeń 2026/2027',
    current: false,
    changes: [
      'Zaktualizowano przebieg i kierunki linii SKM S40 w katalogu linii (z nieaktualnej relacji Piaseczno ⟷ Warszawa Główna na Piaseczno ⟷ Wieliszew / Radzymin przez Warszawę Zachodnią, Młynów, Gdańską, Pragę i Legionowo).',
      'Zweryfikowano wszystkie pozostałe 35 linii SKM (S1–S4) i KM (R1–R91, RE1–RE91, RL) pod kątem rozkładu 2026/2027.'
    ]
  },
  {
    version: 'v1.0.9',
    date: '12 grudnia 2026',
    title: 'Wydanie 1.0.9: Gotowość na rozkład jazdy 2026/2027 (nowe relacje RL oraz linia SKM S30)',
    current: false,
    changes: [
      'Zaktualizowano w katalogu linii rozdzieloną od 13 grudnia 2026 r. linię lotniskową RL (Warszawa Lotnisko Chopina ⇄ Warszawa Centralna/Wschodnia oraz Góra Kalwaria ⇄ Modlin przez Zachodnią p. 9, Młynów i Gdańską).',
      'Przygotowano rozpoznawanie oraz powiadomienia dla nowej linii SKM S30 (wchodzącej w II etapie zmian od 17 stycznia 2027 r.).'
    ]
  },
  {
    version: 'v1.0.8',
    date: '10 grudnia 2026',
    title: 'Wydanie 1.0.8: Niebieskie oznaczenie ekspresowych linii Kolei Mazowieckich (RE)',
    current: false,
    changes: [
      'Wszystkie pociągi ekspresowe Kolei Mazowieckich (RE1–RE91) otrzymały spójny niebieski/błękitny kolor oznaczeń linii na tablicy stacji, mini-tablicach ulubionych, w planerze A ➔ B, katalogu linii oraz w ustawieniach powiadomień (z wariantem kontrastowym dla motywu light-clean).'
    ]
  },
  {
    version: 'v1.0.7',
    date: '10 grudnia 2026',
    title: 'Wydanie 1.0.7: Wyraźne rozróżnienie kolorów „odjazd teraz” i „opóźniony”',
    current: false,
    changes: [
      'Punktualne odjazdy na tablicy i w planerze dla statusu „odjazd teraz” oraz „za 1 min” otrzymały wyróżnienie w kolorze cyjanu (.departing-cyan), z zachowaniem wysokiego kontrastu w motywie light-clean.',
      'Kolor czerwony (.urgent-red) jest teraz zarezerwowany wyłącznie dla pociągów opóźnionych.'
    ]
  },
  {
    version: 'v1.0.6',
    date: '10 grudnia 2026',
    title: 'Wydanie 1.0.6: Precyzyjny filtr komunikatów kolejowych WTP (bez metra i MZA/tramwajów)',
    current: false,
    changes: [
      'Poprawiono filtrowanie komunikatów z kanału WTP/ZTM — odfiltrowano komunikaty dotyczące metra (M1/M2), tramwajów oraz autobusów MZA, które wcześniej mogły przechodzić przez ogólne słowa kluczowe (np. „pociągi metra” lub „tory”).',
      'Komunikaty o awariach kolejowych (SKM, KM, PKP, linia średnicowa) nadal są wyświetlane, nawet jeśli wspominają o wzajemnym honorowaniu biletów w komunikacji miejskiej.'
    ]
  },
  {
    version: 'v1.0.5',
    date: '8 grudnia 2026',
    title: 'Wydanie 1.0.5: Naprawa filtra daty/godziny na tablicy stacji oraz termin wyjazdu w planerze A ➔ B',
    current: false,
    changes: [
      'Naprawiono pobieranie odjazdów na tablicy stacji dla wybranej daty i godziny (Teraz, Dziś, Jutro, Kalendarz) — zapytania uwzględniają wybrany termin zamiast bieżącego czasu, a kursy z przyszłych dni nie wyświetlają błędnego statusu „odjechał”.',
      'Dodano wybór daty i godziny przejazdu bezpośrednio w planerze Trasa A ➔ B (z synchronizacją terminu między tablicą stacji i planerem oraz automatycznym odświeżaniem wyników).'
    ]
  },
  {
    version: 'v1.0.4',
    date: '6 grudnia 2026',
    title: 'Wydanie 1.0.4: Kompleksowe dopracowanie UI/UX, dostępności i hierarchii mobilnej',
    current: false,
    changes: [
      'Wprowadzono ujednoliconą skalę typografii (--text-xs..--text-2xl), odstępów (--space-1..--space-8) i promieni (--radius-*), odblokowano zoom (viewport) oraz dodano globalny stan :focus-visible i obsługę safe-area.',
      'Dodano stałą nawigację (dolny pasek na mobile, zakładki w nagłówku na desktopie), uproszczono nagłówek i ekran główny (najbliższe odjazdy z ulubionej stacji → status sieci → akcje poboczne).',
      'Zwiększono cele dotykowe do min. 44×44px, poprawiono kontrast w motywie jasnym (light-clean) oraz dopracowano widoki stacji, planera A ➔ B, katalogu linii i modali.'
    ]
  },
  {
    version: 'v1.0.3',
    date: '6 grudnia 2026',
    title: 'Wydanie 1.0.3: Monitor rozkładu Look-ahead (D+3 / D+7) i samouczący się overlay linii',
    current: false,
    changes: [
      'Dodano nocny skan wyprzedzający (Look-ahead D+3 oraz D+7 o 03:00) w watcherze backendu wykrywający nadchodzące zmiany kierunków, nowe linie oraz objazdy jeszcze przed ich wejściem w życie.',
      'Wdrożono dynamiczny overlay SQLite (data/lines_overlay.db) dla katalogu linii (/api/lines, /api/lines-status) — nowe kierunki i linie powtarzające się co najmniej 3 razy są automatycznie dołączane do katalogu bez modyfikacji static/lines_data.json.',
      'Dodano wersjonowanie katalogu linii (/api/lines-version oraz nagłówki ETag / 304 Not Modified na /api/lines) usprawniające synchronizację zmian rozkładowych.'
    ]
  },
  {
    version: 'v1.0.2',
    date: '28 listopada 2026',
    title: 'Wydanie 1.0.2: Usprawniona aktywacja Web Push i test powiadomień w Radarze',
    current: false,
    changes: [
      'Poprawiono obsługę przycisku „Włącz powiadomienia” w Radarze trasy A ➔ B oraz w oknie powiadomień – prośba o zgodę (Notification.requestPermission) uruchamia się synchronicznie przed wywołaniami asynchronicznymi, zachowując gest kliknięcia w Safari i przeglądarkach mobilnych.',
      'Dodano przycisk „Wyślij alert testowy” bezpośrednio w oknie Radaru trasy A ➔ B po aktywowaniu kanału Push.',
      'Wprowadzono czytelne komunikaty przyczyny błędu w razie nieudanej subskrypcji Push oraz automatyczne odświeżanie statusu uprawnień po powrocie z ustawień witryny.'
    ]
  },
  {
    version: 'v1.0.1',
    date: '28 listopada 2026',
    title: 'Wydanie 1.0.1: Poprawki kreatora konfiguracji oraz powiadomienie o Radarze trasy',
    current: false,
    changes: [
      'Naprawiono kroki 2–5 kreatora konfiguracji SIP: wybór linii SKM/KM/RE do obserwowania, wyszukiwarkę i szybkie żetony ulubionych stacji, wybór częstotliwości odświeżania (w tym tryb ręczny) oraz przycisk zakończenia konfiguracji.',
      'Poprawiono kontrast zaznaczonych linii i zapisanych stacji w kreatorze dla jasnego motywu („Jasny Czysty / Papier Dzienny”) oraz synchronizację wybranych linii z panelem powiadomień.',
      'Dodano jednorazowe okno powitalne informujące o funkcji Radaru trasy A ➔ B z bezpośrednim przejściem do konfiguracji alertu i zapisem stanu obejrzenia bez kolizji z kreatorem.',
      'Naprawiono zbędne przeładowanie strony przy pierwszej rejestracji Service Workera (controllerchange odświeża teraz wyłącznie przy rzeczywistej aktualizacji wersji).'
    ]
  },
  {
    version: 'v1.0.0',
    date: '27 listopada 2026',
    title: 'Wydanie 1.0.0: Nowy interfejs „Peronowy SIP” oraz Radar trasy A ➔ B',
    current: false,
    changes: [
      'Całkowity redesign warstwy wizualnej w stylu Systemu Informacji Pasażerskiej (Peronowy SIP): lokalne kroje pisma Albert Sans i Red Hat Mono (cyfry tabelaryczne), zero emoji, spójne ikony SVG oraz stacyjny zegar sekundowy.',
      'Mini-tablice ulubionych stacji na górze ekranu głównego pokazujące 3 najbliższe odjazdy na żywo bez konieczności przechodzenia dalej.',
      'Nowa funkcja „Radar trasy A ➔ B”: jednorazowe powiadomienia Push o opóźnieniach pociągów dla wybranej daty i przedziału godzin z kontrolą uprawnień i automatycznym wygaszaniem po czasie.',
      '3-progowa skala opóźnień (~ drobne, ▲ odczuwalne, ‼ poważne), deduplikacja powielonych kursów w liście opóźnień oraz zintegrowana oś doby zamiast osobnych kafelków.',
      'Odświeżone motywy (m.in. PKP Klasyk Kolejowy i papierowy żółto-biały plakat Jasny Czysty) oraz spójna plansza komunikatów dyspozytorskich WTP / KM.'
    ]
  },
  {
    version: 'v0.99.5',
    date: '25 listopada 2026',
    title: 'Wydanie 0.99.5: Optymalizacje wydajnościowe backendu i bazy danych SQLite',
    current: false,
    changes: [
      'Optymalizacja czasu odpowiedzi zapytań o rozkłady jazdy i połączenia przesiadkowe.',
      'Usprawnienia wielowątkowości i buforowania wbudowanej bazy danych SQLite (tryb WAL).',
      'Poprawki stabilności działania usług w tle oraz synchronizacji danych na żywo.',
      'Zmniejszenie zużycia zasobów systemowych podczas intensywnego odświeżania widoków.'
    ]
  },
  {
    version: 'v0.99.4',
    date: '15 listopada 2026',
    title: 'Wydanie 0.99.4: Naprawa widoku mobilnego trasy stacji i rozdzielenie czasów przyjazdów/odjazdów',
    current: false,
    changes: [
      'Naprawiono błąd nakładania się i sklejania czasów w widoku trasy pociągu (rozdzielono godziny przyjazdu i odjazdu w parserze Bilkom).',
      'Wprowadzono responsywny układ osi czasu stacji w modalu opóźnień z automatycznym skracaniem długich nazw i zabezpieczeniem kolumny czasu.',
      'Poprawiono obliczanie szacowanego czasu dotarcia (est) przy opóźnieniach na poszczególnych przystankach pośrednich.',
      'Zoptymalizowano marginesy i paddingi dla wąskich ekranów smartfonów (poniżej 400px).'
    ]
  },
  {
    version: 'v0.99.3',
    date: '15 listopada 2026',
    title: 'Wydanie 0.99.3: Całkowite usunięcie Pythona, natywne narzędzia w Go & wieloplatformowy Docker',
    current: false,
    changes: [
      'Natywny ekosystem Go: całkowite usunięcie skryptów Pythona (backend, testy, paczkowanie) na rzecz natywnych narzędzi Go (go test, cmd/builder).',
      'Wbudowany klient NTP: wyeliminowano zewnętrzne biblioteki czasu na rzecz czystego klienta UDP w bibliotece standardowej Go.',
      'Wieloplatformowy Docker: oficjalny obraz multi-arch dla Linux amd64, aarch64 (ARM64) oraz armv7 bez problemów z wersjami go.mod.',
      'Prekompilowane binaria x86_64, ARM64, ARMv7 i Windows x64 w pojedynczym archiwum kolej-pwa-v0.99.3.tar.gz.'
    ]
  },
  {
    version: 'v0.99.2',
    date: '15 listopada 2026',
    title: 'Wydanie 0.99.2: Responsywne karty opóźnień, nawigacja stacji & integracja z Forgejo Git',
    current: false,
    changes: [
      'Responsywny dwuliniowy układ opóźnień na smartfonach (<640px): linia, relacja docelowa i badge opóźnienia w pierwszym wierszu, pełna nazwa stacji pomiaru i godzina w drugim wierszu.',
      'Dedykowany widok opóźnień wg stacji: naprawiono błąd stacji węzłowych bez opóźnień oraz dodano bezpośrednie przejście ze strony głównej do opóźnień danej stacji.',
      'Deduplikacja numerów pociągów oraz usunięcie niejednoznacznych etykiet „undefined”.',
      'Nowy standard wydań i synchronizacji: automatyczny push do prywatnego Forgejo Git oraz dystrybucja pakietów instalacyjnych tar.gz w wydaniach Release.',
      'Twarde odświeżanie pamięci podręcznej Service Workera z poziomu panelu ustawień.'
    ]
  },
  {
    version: 'v0.99.1',
    date: '7 listopada 2026',
    title: 'Wydanie 0.99.1: Gotowy obraz Docker dla Raspberry Pi Zero 2 & aktualizacje systemowe',
    current: false,
    changes: [
      'Dedykowana sekcja opóźnień kolejowych: Wyodrębnienie z ogólnych utrudnień osobnego modułu prezentującego linie z opóźnieniami (np. S1, R1) wraz z dokładną wielkością opóźnienia (np. +15 min, do 30 min) na ekranie głównym, w banerze oraz w oknie dialogowym.',
      'Inteligentna detekcja linii i opóźnień: Parsowanie komunikatów źródłowych WTP i KM z ekstrakcją szacowanych czasów opóźnień oraz łączeniem z danymi live PKP PLK/Bilkom.',
      'Oficjalny obraz Docker dla Raspberry Pi Zero 2 (ARM64 / ARMv7) na Alpine Linux 3.20 z prekompilowanymi pakietami bez obciążania pamięci RAM przy docker compose up -d --build.',
      'Wskaźniki opóźnień w katalogu linii: Bezpośredni podgląd statusu linii kolejowych (S1-S40, R1-R91) z wyróżnioną etykietą czasu opóźnienia.'
    ]
  },
  {
    version: 'v0.99',
    date: '31 października 2026',
    title: 'Wydanie 0.99: Inteligentne połączenia z 1 przesiadką (Hub Routing) i stacje bliźniacze',
    current: false,
    changes: [
      'Inteligentna wyszukiwarka połączeń z 1 przesiadką (Hub-based Routing): Gdy na wybranej trasie brak bezpośredniego pociągu (np. Legionowo ➔ Otwock), aplikacja automatycznie wyszukuje i prezentuje optymalne połączenia przesiadkowe przez warszawskie węzły kolejowe (Wschodnia, Zachodnia, Śródmieście, Gdańska). Prezentowane są oba odcinki trasy, czasy oczekiwania na przesiadkę oraz perony przyjazdu i odjazdu.',
      'Klasteryzacja stacji bliźniaczych (Station Clustering): Inteligentne podpowiedzi dla stacji powiązanych w węźle warszawskim (np. Warszawa Centralna ↔ Warszawa Śródmieście, Warszawa Zachodnia ↔ Warszawa Zachodnia peron 9). Pasażer otrzymuje natychmiastową sugestię 1-klikowego przejścia do stacji o większej liczbie połączeń podmiejskich.',
      'Optymalizacja motywów graficznych: Trwałe usunięcie eksperymentalnego motywu Glass na rzecz 7 dopracowanych, wysoce czytelnych motywów kolorystycznych z bezpiecznym fallbackiem do motywu Cyber Dark.',
      'Precyzyjniejszy wording w statystykach dobowych: Wprowadzono jednolite kolejowe oznaczenie „Przed odjazdem” oraz „Oczekują na start” eliminujące niejednoznaczności językowe.'
    ]
  },
  {
    version: 'v0.98',
    date: '26–30 października 2026',
    title: 'Wydanie 0.98: Pozioma oś stacji pośrednich, udostępnianie trasy z emoji, pakiet optymalizacji i Docker Healthcheck',
    current: false,
    changes: [
      'Natywny Healthcheck w Docker Compose i Dockerfile: Dodano dedykowane endpointy /health oraz /api/health w FastAPI do weryfikacji żywotności aplikacji, zintegrowane z dyrektywą healthcheck w docker-compose.yml (wget co 30s) i instrukcją HEALTHCHECK w Dockerfile dla automatycznego nadzorowania i restartu kontenera.',
      'Kompleksowy pakiet optymalizacji wydajności backendu: Wdrożono kompresję GZip (GZipMiddleware) dla odpowiedzi API, trwałą pulę połączeń HTTP Keep-Alive w cyklu życia aplikacji (lifespan), równoległe asynchroniczne scrapowanie utrudnień WTP/KM/SKM (asyncio.gather), pamięciowy cache z automatyczną eksmisją najstarszych wpisów oraz natychmiastowe mapowanie linii w O(1).',
      'Optymalizacja frontendu PWA i oszczędzanie baterii: Zredukowano wagę wektorów torów track_segments.json o 50% (318 KB), przeniesiono 3600+ linii danych linii do asynchronicznego pliku lines_data.json pobieranego na żądanie, wdrożono DocumentFragment eliminujący layout thrashing oraz Page Visibility API wstrzymujące odpytywanie w tle dla ochrony baterii smartfona.',
      'Pozioma oś stacji pośrednich w wyszukiwarce połączeń: Na szerokich ekranach (desktop i tablety) stacje pośrednie trasy prezentowane są w linii poziomej bezpośrednio między stacją początkową a docelową bez konieczności rozwijania listy. Na urządzeniach mobilnych zachowano kompaktową szufladę pionową.',
      'Systemowe udostępnianie trasy przejazdu z emoji: Nowy przycisk „Udostępnij” na karcie połączenia wywołujący natywne menu systemowe (Web Share API) lub kopiujący gotowy tekst ze statystyką i emotikonami do schowka.',
      'Odświeżenie i ujednolicenie wersji aplikacji (v0.98): Spójne oznaczenie v0.98 we wszystkich widokach, nagłówku, stopce oraz oknie ustawień wraz z natychmiastowym odświeżeniem zasobów PWA.',
      'Poprawka wyświetlania tablicy stacyjnej: Ujednolicono układ kart odjazdów pociągów ze stacji, eliminując nieprawidłowe zawijanie elementów i zapewniając pełną responsywność na każdym urządzeniu.'
    ]
  },
  {
    version: 'v0.97',
    date: '25 października 2026',
    title: 'Wydanie 0.97: Czysta oś stacji linii, obsługa gestu Wstecz w PWA i rozkład stacji z odjazdów',
    current: false,
    changes: [
      'Precyzyjna geometria torowisk na mapie (Wariant A): Wdrożono wektorowy model trasowania oparty na bazie OpenStreetMap dla magistrali kolejowych Mazowsza (LK1, LK2, LK3, LK6, LK7, LK8, LK9). Trasa pociągu oraz znacznik Live nie przecinają już lasów w linii prostej, lecz precyzyjnie odwzorowują łuki, zakręty i realny przebieg torów. Ujednolicono również oznaczenie „Twój odcinek” w legendzie i nagłówku na kolor czerwony (#ef4444).',
      'Czerwona i cieńsza linia trasy na mapie (Live): Zmieniono kolor aktywnej trasy pociągu na mapie na wyrazisty czerwony (#ef4444) oraz zmniejszono o połowę jej grubość (wraz z podkładem podsypki), zapewniając subtelniejszy i czytelniejszy podgląd ruchu pociągu w czasie rzeczywistym.',
      'Specyfikacja techniczna i biblioteki w Ustawieniach: Nowy dedykowany panel z podsumowaniem architektury aplikacji, wykorzystanych technologii (FastAPI, Python 3.12, Uvicorn, HTTPX, PyWebPush, SQLite, Vanilla JS ES2022+, PWA W3C, Service Worker API, History API, Leaflet.js, OpenStreetMap, Główny Urząd Miar NTP, Alpine Linux, Docker) oraz bezpośrednimi odnośnikami do ich oficjalnych stron.',
      'Czysta lista stacji na trasie linii (usunięcie pustych serduszek): Zgodnie z wytycznymi na osi czasu stacji linii nie są już wyświetlane puste obrysy serduszek (obrysy) zaśmiecające widok; czerwone serduszko (Ulubione) pojawia się wyłącznie przy stacjach wcześniej dodanych do ulubionych.',
      'Obsługa systemowego przycisku i gestu „Wstecz” w PWA (History API): Naciśnięcie przycisku wstecz w telefonie nie zamyka już nagle aplikacji – w pierwszej kolejności zamyka aktywne okno/modal, a w widokach stacji i tras płynnie powraca do ekranu głównego.',
      'Poprawka klawisza Escape w Ustawieniach: Wyeliminowano błąd, w którym naciśnięcie klawisza Esc w oknie ustawień zamiast je zamknąć powodowało otwarcie historii zmian.',
      'Interaktywne stacje docelowe i pośrednie na liście odjazdów: Kliknięcie w nazwę stacji docelowej na karcie pociągu (np. Warszawa Wschodnia) lub dowolnej stacji na osi czasu natychmiast przenosi do rozkładu jazdy wybranej stacji.',
      'Nowy motyw kolorystyczny Matrix: Głęboka czerń terminala z neonową zielenią fosforu (#00ff66), cyfrowym akcentem nagłówka oraz dedykowaną próbką kolorów w Ustawieniach i Kreatorze.',
      'Nowy motyw wizualny Glass (oraz czytelność podglądu Live i trasy A ➔ B): Półprzezroczysty interfejs w stylu Frosted Glass (szkło akrylowe) z ambientowym tłem gradientowym, rozmyciem tła (backdrop-filter: blur), specularnymi krawędziami kart i akcentem niebieskiego (#0a84ff). Zoptymalizowano czytelność podglądu pociągu na mapie (kontrastowy panel frosted glass z pełną ochroną przed prześwietleniem jasnymi kafelkami mapy), usunięto podwójną wewnętrzną ramkę wokół wpisywanych stacji oraz przeniesiono przycisk zamiany stacji (⇄) ergonomicznie na prawą stronę (wzorem Google / Apple Maps).',
      'Pozioma oś stacji pośrednich w wyszukiwarce połączeń: Na szerokich ekranach (desktop / tablety) stacje pośrednie, przez które jedzie pociąg, są teraz prezentowane bezpośrednio na poziomej linii między stacją początkową a docelową (wraz z godzinami odjazdów i interaktywnym przejściem do rozkładu stacji po kliknięciu) zamiast rozwijania ich w dół. Wersja z rozwijaną listą została zachowana dla urządzeń mobilnych o orientacji pionowej.',
      'Udostępnianie trasy przejazdu: Na kartach wyszukiwarki połączeń dodano przycisk „Udostępnij” wywołujący natywne menu systemowe Web Share API (lub kopiujący do schowka) z precyzyjnym komunikatem w formacie: „Startuję ze stacji ..., po drodze mam X stacji, O XX:XX wysiadam na stacji ...” (gdzie X to rzeczywista liczba stacji pośrednich z poprawną odmianą językową).',
      'Kompleksowy audyt i odchudzenie kodu źródłowego: Przeprowadzono dogłębny przegląd repozytorium eliminując ponad 38 600 zbędnych linii kodu i danych. Usunięto osierocone pliki prototypowe geometrii torów (1,25 MB), katalog roboczy skryptów tymczasowych scratch (129 KB), martwe reguły CSS (121 linii), nieużywane importy backendowe w Pythonie oraz obumarłe listenery i referencje elementów DOM w JavaScript, redukując wagę paczki produkcyjnej i przyspieszając ładowanie PWA.'
    ]
  },
  {
    version: 'v0.96',
    date: '24 października 2026',
    title: 'Wydanie 0.96: Format 24h, synchronizacja czasu NTP, inteligentne serduszka, kreator konfiguracji i kalendarz odjazdów',
    current: false,
    changes: [
      'Gwarantowany format 24h w kalendarzu: Nowy selektor godziny (00–23) i minut całkowicie eliminuje narzucany przez system format AM/PM, zapewniając pełną kontrolę i czytelność.',
      'Synchronizacja czasu z oficjalnym serwerem NTP (Główny Urząd Miar w Warszawie / tempus1.gum.gov.pl): Serwer i aplikacja precyzyjnie korygują czas lokalny dla Polski (Europe/Warsaw, UTC+2 CEST), eliminując błąd przesunięcia maszynowego (np. 10:08 vs 12:08).',
      'Inteligentne oznaczanie pociągów serduszkiem (Ulubione): Zgodnie z preferencjami usunięto puste serduszka zaśmiecające widok stacji; serduszko pojawia się na karcie pociągu wyłącznie wtedy, gdy pociąg jedzie do Twojej ulubionej stacji lub ma ją na swojej trasie.',
      'Nowy kreator pierwszego uruchomienia (Onboarding Wizard): 5-krokowy przewodnik pozwalający wybrać motyw, dostawcę map, obserwowane linie, ulubione stacje oraz czas odświeżania, z opcją ponownego wywołania w Ustawieniach.',
      'Nowy czysty ekran startowy: Usunięto zbędny napis „Jak chcesz sprawdzić pociągi?”, eksponując kafelki wyboru i najważniejsze alerty.',
      'Wybór daty i godziny odjazdów (np. jutro): Widżet kalendarza pozwala łatwo sprawdzić odjazdy na jutro lub dowolny inny dzień z pełnym rozróżnianiem dni roboczych i weekendów.',
      'Trwały zapis ulubionych w plikach cookies na urządzeniu: Stacje i trasy zapamiętywane są w plikach cookies na 365 dni, dzięki czemu nie trzeba ich ponownie dodawać.',
      'Wyszukiwarka stacji w oknie ulubionych (★ w górnym pasku): Szybkie dodawanie i usuwanie stacji z ulubionych z poziomu podręcznego panelu.',
      'Poprawna polska gramatyka i odmiana alertów: 1 alert, 2-4 alerty, 5+ alertów (np. „7 alertów” zamiast „7 alert(y)”).',
      'Czysty start kreatora: Domyślnie brak zaznaczonych linii (usunięto automatyczne zaznaczanie S1 czy R1; użytkownik decyduje od zera).',
      'Wszystkie linie Kolei Mazowieckich w kreatorze: Pełna lista wszystkich 18 linii standardowych (R1–R9, RL, R21, R31, R60, R61, R62, R80, R81, R82, R90, R91) oraz 13 linii przyspieszonych (RE1–RE91) z zachowaniem podziału na kategorie.',
      'Automatyczne wygaszanie nieaktualnych alertów: Komunikaty oznaczone jako zakończone (np. „ZAKOŃCZONO”, „przywrócono ruch”) oraz przedawnione wpisy natychmiast znikają z paska głównego i nie są wliczane do licznika alertów.',
      'Poprawiona gramatyka w banerze utrudnień: „1 aktywne utrudnienie”, „2–4 aktywne utrudnienia”, „5+ aktywnych utrudnień w ruchu”.',
      'Aktywny baner stanu ruchu przy braku utrudnień: Gdy nie ma żadnych aktywnych alertów, baner na stronie głównej nie znika w próżnię, lecz czytelnie i uspokajająco informuje zielonym statusem: „Brak utrudnień w ruchu – pociągi KM i SKM kursują płynnie”, z możliwością szybkiego kliknięcia i wglądu w status wszystkich linii.',
      'Gwarancja jednorazowego uruchomienia kreatora: Stan ukończenia lub pominięcia kreatora jest trwale zapisywany w pamięci urządzenia (zarówno w localStorage, jak i Cookies na 365 dni).'
    ]
  },
  {
    version: 'v0.95',
    title: 'Wydanie 0.95: Serduszka ulubionych stacji na liście odjazdów',
    date: '23 października 2026',
    current: false,
    changes: [
      'Serduszka ulubionych bezpośrednio na liście odjazdów: Każda stacja docelowa pociągu (np. Wieliszew, Nasielsk, Lotnisko Chopina) posiada teraz wygodny przycisk serduszka (Ulubione) obok swojej nazwy.',
      'Szybkie dodawanie i usuwanie stacji z ulubionych: Jedno kliknięcie w serduszko natychmiast zapisuje daną stację w ulubionych w plikach cookies oraz pamięci urządzenia.',
      'Czysty i przejrzysty nagłówek stacji: Usunięto pojedyncze serduszko z górnego nagłówka stacji, przenosząc interaktywne oznaczanie wprost na poszczególne pociągi i stacje docelowe.',
      'Błyskawiczna synchronizacja stanu: Polubienie stacji natychmiast aktualizuje wszystkie pociągi zmierzające w tym samym kierunku oraz licznik w górnym menu.'
    ]
  },
  {
    version: 'v0.94',
    title: 'Wydanie 0.94: Ulubione z serduszkiem (Ulubione), Cookies i szybki dostęp w nagłówku',
    date: '23 października 2026',
    current: false,
    changes: [
      'Symbol serduszka (Ulubione) dla ulubionych: Wprowadzono czytelny i nowoczesny motyw serca (zamiast dotychczasowej gwiazdki) przy stacjach kolejowych i trasach połączeń.',
      'Lokalizacja obok nazwy stacji: Przycisk dodawania do ulubionych umieszczono bezpośrednio obok nagłówka stacji kolejowej na tablicy odjazdów, z zachowaniem estetycznego i przestronnego układu.',
      'Naprawa pola wyszukiwania na telefonie: Całkowicie wyeliminowano problem nakładania się na siebie ikonek lupy i gwiazdki w polu wpisywania stacji na wąskich ekranach smartfonów.',
      'Trwały zapis w Cookies na urządzeniu: Ulubione stacje i trasy są zapisywane w ciasteczkach (Cookies) z roczną trwałością oraz pełną synchronizacją z pamięcią przeglądarki.',
      'Szybki dostęp w górnym pasku: Dodano dedykowaną ikonę serduszka (Ulubione) u góry po prawej obok dzwonka powiadomień, otwierającą interaktywne okno Twoich ulubionych stacji i relacji z każdego ekranu.'
    ]
  },
  {
    version: 'v0.93',
    title: 'Wydanie 0.93: Pełna treść utrudnień i odnośniki www do komunikatów',
    date: '23 października 2026',
    current: false,
    changes: [
      'Bezpośrednie odnośniki www do komunikatów: W module wyszukiwania linii każdy alert posiada przycisk „Strona www ↗” prowadzący bezpośrednio do oficjalnego ogłoszenia przewoźnika (KM / WTP / SKM).',
      'Pełna treść komunikatu w dedykowanym okienku: Nowy przycisk „Pełna treść” otwiera czytelne okno ze szczegółowym opisem utrudnienia, dokładną godziną publikacji i listą linii.',
      'Nowy, interaktywny boks alertów: Zastąpiono jednolity tekst eleganckimi kartami zdarzeń na widoku linii z czytelnym podziałem na źródła i czasy publikacji.',
      'Precyzyjne filtrowanie alertów KM: Komunikaty wyświetlają się wyłącznie przy liniach, których faktycznie dotyczy dane zdarzenie.',
      'Automatyczny powrót po 5 min: Przywracanie ekranu głównego po powrocie do aplikacji po dłuższej nieobecności.'
    ]
  },
  {
    version: 'v0.92',
    title: 'Wydanie 0.92: Zoptymalizowany układ Desktop, 4 kafelki i statystyka połączeń',
    date: '23 października 2026',
    current: false,
    changes: [
      'Wersja desktopowa rozszerzona o 60% (1100px): Przestronny i czytelny układ dopasowany do szerokich ekranów komputerów, eliminujący wrażenie wąskiego interfejsu mobilnego.',
      'Siatka 2x2 kafelków wyboru na desktopie: Ergonomiczny i nowoczesny układ 4 kart głównych na komputerach z zachowaniem responsywności na urządzeniach mobilnych.',
      'Nowy układ 4 kafelków w precyzyjnej kolejności: 1. Przejazd ze stacji A do B, 2. Szukaj linii (SKM i KM), 3. Rozkład stacji kolejowej, 4. Statystyka połączeń.',
      'Przemianowany kafelek stacji: Etykieta „Rozkład danej stacji” została zmieniona na intuicyjną nazwę „Rozkład stacji kolejowej”.',
      'Kafelek 4: Statystyka połączeń: Bezpośredni skrót z ekranu głównego do dobowego podsumowania kursów SKM i KM z dynamicznym podglądem na żywo i płynnym przewijaniem.',
      'Naprawa wersji w ustawieniach: Usunięto przestarzałą etykietę „Wersja 0.6” – panel ustawień zawsze prezentuje aktualną wersję v0.92.'
    ]
  },
  {
    version: 'v0.9',
    title: 'Wydanie 9: Wyszukiwarka linii kolejowych (SKM i KM), kierunki i stacje',
    date: '23 października 2026',
    current: false,
    changes: [
      'Moduł „Szukaj linii” na ekranie głównym: Nowy, pierwszy kafelek wyboru umożliwiający natychmiastowe przeglądanie wszystkich linii kolejowych aglomeracji warszawskiej.',
      'Wybór przewoźnika (Wszystkie / SKM / KM): Wygodne filtrowanie linii Szybkiej Kolei Miejskiej (S1, S2, S3, S4, S40) oraz Kolei Mazowieckich (R1–R9, RL) z dynamiczną wyszukiwarką.',
      'Kierunki jazdy linii (np. S4): Prezentacja relacji i kierunków docelowych (np. S4: w kierunku Zegrze Południowe / Wieliszew oraz w kierunku Piaseczno).',
      'Interaktywny schemat stacji: Chronologiczna sekwencja stacji na trasie dla wybranego kierunku z oznaczeniem stacji początkowej, przesiadkowych (metro M1/M2, węzły PKP, lotniska) i końcowej.',
      'Bezpośrednie przejście do rozkładu stacji: Jedno kliknięcie w dowolną stację na trasie linii natychmiast otwiera jej tablicę odjazdów na żywo.',
      'Błyskawiczny powrót do trasy linii: Nowy przycisk powrotny na tablicy odjazdów stacji pozwalający 1 kliknięciem wrócić do schematu wybranej linii.'
    ]
  },
  {
    version: 'v0.7',
    title: 'Wydanie 7: Pozycja pociągów Live na mapie, alerty WTP i deduplikacja',
    date: '23 października 2026',
    current: false,
    changes: [
      'Poprawka statusu opóźnionego pociągu: Wyświetlanie etykiety „opóźniony” zamiast mylącego „odjazd teraz”, gdy minęła planowa godzina odjazdu.',
      'Domyślnie czyste pola wyszukiwarki: Moduł przejazdu A ➔ B startuje z pustymi polami stacji (bez wpisanych stacji przykładowych).',
      'Dwuwarstwowa trasa pociągu na mapie: Cieńsza linia prezentuje pełną trasę pociągu od stacji początkowej do końcowej, a pogrubiona linia wyróżnia wybrany odcinek podróży pasażera (A ➔ B).',
      'Wczesne śledzenie pociągu (Dojeżdża do stacji): Pociąg Live jest widoczny i śledzony w czasie rzeczywistym jeszcze zanim dotrze na stację początkową, z informacją za ile minut nadjedzie do wybranej stacji.',
      'Pociąg Live na mapie (Wariant B): Dynamiczne śledzenie ruchu pociągu w czasie rzeczywistym wzdłuż torów kolejowych (uwzględniające planowy rozkład i aktualne opóźnienie).',
      'Dedykowane ikony przewoźników: Pociągi SKM wyróżnione czerwonym radarem i plakietką z linią (np. S1), a Koleje Mazowieckie zielonym radarem i plakietką KM (np. R1).',
      'Ścisły filtr przewoźników (KM & SKM): Całkowita eliminacja pociągów dalekobieżnych (IC, TLK, EIP) z tablicy stacyjnej oraz wyszukiwarki połączeń.',
      'Nowe oficjalne źródło utrudnień: Integracja z portalem WTP Warszawa (wtp.waw.pl) pod kątem alertów i utrudnień na liniach SKM i KM.',
      'Inteligentna deduplikacja alertów: Wykrywanie pokrywających się komunikatów WTP i KM (np. linia średnicowa, wzajemne honorowanie biletów) i łączenie ich w jeden czytelny wpis z oznaczeniem źródeł.',
      'Ujednolicony format czasu i znacznik publikacji: Każdy alert prezentuje czytelną informację o źródle, ujednoliconą godzinę oraz czas od pojawienia się wpisu (np. „15 min temu”).'
    ]
  },
  {
    version: 'v0.6',
    title: 'Wydanie 6: Interaktywna mapa po torach, motywy i inteligentne alerty',
    date: '23 października 2026',
    current: false,
    changes: [
      'Interaktywna mapa kolejowa (OSM i Google Maps): Trasa pociągu prowadzona bezpośrednio po korytarzu kolejowym przez współrzędne GPS stacji z widokiem peronów, stacji i godzin (koniec z trasowaniem ulicami).',
      'Wybór częstotliwości autoodświeżania: Domyślny czas odświeżania zmieniony na 1 minutę z możliwością dostosowania w Ustawieniach (30s, 1m, 2m, 5m lub tylko ręcznie).',
      'Obsługa Google Maps w oknie mapy: Płynne przełączanie między podkładem OpenStreetMap a Google Maps z zachowaniem punktów GPS stacji i trasy po torach.',
      'Ochrona tablicy przed „Brak odjazdów”: Bezpieczne odświeżanie w tle – chwilowe opóźnienia serwera Bilkom nie czyszczą już listy pociągów.',
      'Poprawka banera utrudnień: Usunięcie podwójnego komunikatu o utrudnieniach po powrocie na ekran wyboru.',
      'Jasny motyw (Light Clean): Nowoczesny, jasny styl wizualny o wysokim kontraście do komfortowego korzystania w ostrym słońcu (obok 5 motywów ciemnych i OLED).',
      'Filtracja i gradacja alertów: Wyświetlanie wyłącznie utrudnień z ostatnich 48h posortowanych od najnowszych; alerty z wczoraj są czytelnie wyszarzone, a dzisiejsze oznaczone tagiem.',
      'Ekran aktualizacji z paskiem postępu: Automatyczne wykrywanie nowej wersji z dynamicznym paskiem ładowania i bezpośrednim przejściem do historii zmian.',
      '100% oficjalne źródła alertów: Wyłącznie autoryzowane komunikaty WTP, Kolei Mazowieckich i portalu SKM z eliminacją archiwalnych wpisów (usunięto Facebooka).',
      'Zapamiętywanie stanu i inteligentne odświeżanie: Rozwinięte stacje nie zamykają się przy odświeżaniu danych, a timer pauzuje podczas wyszukiwania i przeglądania rozkładu.'
    ]
  },
  {
    version: 'v0.5',
    title: 'Wydanie 5: Planer A ➔ B, stacje pośrednie i ulubione',
    date: '22 października 2026',
    current: false,
    changes: [
      'Wyszukiwarka połączeń ze stacji A do stacji B z obsługą peronów i relacji bezpośrednich.',
      'Rozwijana lista stacji pośrednich z godzinami przyjazdów i odjazdów dla każdego pociągu.',
      'Ścisły filtr bezpośredni: eliminacja połączeń wymagających przesiadki (np. Legionowo Przystanek ➔ Otwock).',
      'System Ulubionych: Możliwość zapisywania ulubionych stacji oraz relacji w pamięci podręcznej telefonu.',
      'Monitor zmian rozkładu (line_watcher): Proces weryfikujący aktualizacje i wykrywający nowe relacje w tle.'
    ]
  },
  {
    version: 'v0.4',
    title: 'Wydanie 4: Uproszczony pulpit i statusy czasu odjazdu',
    date: '22 października 2026',
    current: false,
    changes: [
      'Nowy minimalistyczny ekran startowy z dużym wyborem: rozkład stacji lub przejazd A ➔ B.',
      'Wyróżnienie czasu do odjazdu: żółty alert poniżej 5 minut, czerwony poniżej 2 minut, pogrubiona czytelna biel.'
    ]
  },
  {
    version: 'v0.3',
    title: 'Wydanie 3: Selekcja stacji KM/SKM i priorytet linii',
    date: '22 października 2026',
    current: false,
    changes: [
      'Zawężenie bazy stacji wyłącznie do obszaru kursowania Kolei Mazowieckich i SKM (usunięcie odległych stacji, np. Kraków).',
      'Priorytet numeru linii: wyświetlanie symbolu pociągu (S1, S2, S4, S40, R1–R9, RL) przed numerem taboru.'
    ]
  },
  {
    version: 'v0.2',
    title: 'Wydanie 2: Powiadomienia Web Push i obserwacja linii',
    date: '21 października 2026',
    current: false,
    changes: [
      'Powiadomienia Push w telefonie: Otrzymywanie alertów o awariach dla wybranych linii.',
      'Panel wyboru linii kolejowych i integracja z protokołem WebPush VAPID.'
    ]
  },
  {
    version: 'v0.1',
    title: 'Wydanie 1: PWA i tablica odjazdów na żywo',
    date: '21 października 2026',
    current: false,
    changes: [
      'Pierwsza wersja aplikacji Progressive Web App (PWA) instalowalna na pulpicie telefonu.',
      'Tablica odjazdów na żywo z danymi o opóźnieniach z systemu Bilkom/PKP PLK.',
      'Lekki backend FastAPI zoptymalizowany pod Alpine Linux VPS.'
    ]
  }
];

function applyTheme(themeName) {
  let theme = themeName || 'cyber-dark';
  
  if (isHalloweenActive()) {
    // W trakcie trwania wydarzenia Halloween motyw jest domyślny i nie ma możliwości zmiany go
    theme = 'halloween';
  } else {
    // Po wygaśnięciu (po 2.11 23:59) motyw halloween znika i nie można go wybrać
    if (theme === 'halloween' || theme === 'glass' || theme === 'ios-glass') {
      theme = localStorage.getItem('kolej_theme_saved_pre_halloween') || 'cyber-dark';
    }
  }

  state.theme = theme;
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('kolej_theme', state.theme);
  setCookie('kolej_theme', state.theme, 365);

  updateThemeUI();
}

function updateThemeUI() {
  const isHal = isHalloweenActive();
  const halBanner = document.getElementById('halloweenSettingsBanner');
  const halCard = document.getElementById('halloweenThemeCard');

  if (isHal) {
    if (halBanner) halBanner.style.display = 'flex';
    if (halCard) {
      halCard.style.display = 'flex';
      halCard.classList.add('active');
    }
  } else {
    if (halBanner) halBanner.style.display = 'none';
    if (halCard) {
      halCard.style.display = 'none';
      halCard.classList.remove('active');
    }
  }

  const cards = document.querySelectorAll('.theme-card');
  cards.forEach((c) => {
    const cardTheme = c.dataset.theme;
    if (cardTheme === 'halloween') return;

    if (isHal) {
      c.classList.add('locked-halloween');
      c.classList.remove('active');
    } else {
      c.classList.remove('locked-halloween');
      const isMatch = cardTheme === state.theme;
      c.classList.toggle('active', isMatch);
    }
  });
}

function triggerHalloweenSpook() {
  if (!isHalloweenActive()) return;
  const existing = document.querySelector('.halloween-spook-float');
  if (existing) existing.remove();

  const spook = document.createElement('div');
  spook.className = 'halloween-spook-float';
  const phrases = [
    'Buuu! Wesołego Halloween!',
    'Cukierek albo psikus!',
    '*Ssszszsz*... Nietoperze odlatują!',
    'Pająk pilnuje rozkładu jazdy!',
    'Pociąg zaczarowany – zero opóźnień!'
  ];
  spook.textContent = phrases[Math.floor(Math.random() * phrases.length)];

  const rect = elements.brandBtn ? elements.brandBtn.getBoundingClientRect() : { left: 16, top: 12, bottom: 44 };
  spook.style.left = `${Math.max(12, Math.min(window.innerWidth - 250, rect.left + 8))}px`;
  spook.style.top = `${rect.bottom + 8}px`;

  document.body.appendChild(spook);
  setTimeout(() => {
    if (spook.parentNode) spook.remove();
  }, 1900);
}


function initMapProvider() {
  state.mapProvider = 'osm';
  localStorage.setItem('kolej_map_provider', 'osm');
  updateFooterMapInfo();
}

function setMapProvider() {
  state.mapProvider = 'osm';
  localStorage.setItem('kolej_map_provider', 'osm');
  setCookie('kolej_map_provider', 'osm', 365);
  updateFooterMapInfo();
  updateMapTileLayer();

  if (elements.routeMapAllBtn && elements.routeFromInput && elements.routeToInput) {
    const f = elements.routeFromInput.value.trim();
    const t = elements.routeToInput.value.trim();
    if (f && t) {
      elements.routeMapAllBtn.href = getMapRouteUrl(f, t);
      elements.routeMapAllBtn.title = 'Pokaż trasę na mapie (OpenStreetMap)';
    }
  }
}

function initRefreshIntervalSettings() {
  updateRefreshIntervalButtons();
  const btns = document.querySelectorAll('.refresh-interval-btn');
  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      const sec = parseInt(btn.dataset.interval, 10);
      setRefreshInterval(sec);
    });
  });
}

function setRefreshInterval(seconds) {
  state.autoRefreshInterval = isNaN(seconds) ? 60 : seconds;
  localStorage.setItem('kolej_refresh_interval', state.autoRefreshInterval);
  setCookie('kolej_refresh_interval', state.autoRefreshInterval, 365);
  updateRefreshIntervalButtons();
  if (state.activeView === 'station' || state.activeView === 'home') {
    startAutoRefresh();
  }
}

function updateRefreshIntervalButtons() {
  const btns = document.querySelectorAll('.refresh-interval-btn');
  btns.forEach(btn => {
    const val = parseInt(btn.dataset.interval, 10);
    btn.classList.toggle('active', val === state.autoRefreshInterval);
  });
}

function updateFooterMapInfo() {
  if (elements.footerMapInfo) {
    elements.footerMapInfo.textContent = 'Mapa: OpenStreetMap (kolej)';
  }
}

function getMapRouteUrl(fromName, toName) {
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(fromName + ' stacja kolejowa')}`;
}

function getMapStationUrl(stationName, directionName) {
  if (directionName) {
    return `https://www.openstreetmap.org/search?query=${encodeURIComponent(directionName + ' stacja kolejowa')}`;
  }
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(stationName + ' stacja kolejowa')}`;
}

// =========================================================
// In-App Railway Map Modal (Leaflet OSM) & Live Train Tracker (Variant B)
// =========================================================
let railwayMapInstance = null;
let railwayMapLayers = null;
let railwayMapTileLayer = null;
let liveTrainMarker = null;
let liveTrainInterval = null;
let trackSegmentsCache = null;

function normalizeStationName(text) {
  if (!text) return '';
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

async function initTrackSegments() {
  if (trackSegmentsCache) return trackSegmentsCache;
  try {
    const res = await fetch('/static/track_segments.json');
    if (res.ok) {
      trackSegmentsCache = await res.json();
    }
  } catch (e) {
    console.warn('Track segments load warning:', e);
  }
  return trackSegmentsCache || {};
}

function buildSmoothRailwayTrack(stopsList) {
  if (!stopsList || stopsList.length === 0) return [];
  if (!trackSegmentsCache || Object.keys(trackSegmentsCache).length === 0) {
    return stopsList.map((s) => [s.lat, s.lon]);
  }

  const fullTrack = [];
  for (let i = 0; i < stopsList.length - 1; i++) {
    const sA = stopsList[i];
    const sB = stopsList[i + 1];
    const nA = normalizeStationName(sA.name || '');
    const nB = normalizeStationName(sB.name || '');
    const key = `${nA}--${nB}`;
    const revKey = `${nB}--${nA}`;

    let segmentPts = trackSegmentsCache[key];
    if (!segmentPts && trackSegmentsCache[revKey]) {
      segmentPts = [...trackSegmentsCache[revKey]].reverse();
    }

    if (segmentPts && segmentPts.length > 0) {
      segmentPts.forEach((pt) => {
        if (fullTrack.length === 0 || 
            Math.abs(fullTrack[fullTrack.length - 1][0] - pt[0]) > 0.00005 ||
            Math.abs(fullTrack[fullTrack.length - 1][1] - pt[1]) > 0.00005) {
          fullTrack.push(pt);
        }
      });
    } else {
      if (fullTrack.length === 0) fullTrack.push([sA.lat, sA.lon]);
      fullTrack.push([sB.lat, sB.lon]);
    }
  }
  return fullTrack.length > 0 ? fullTrack : stopsList.map((s) => [s.lat, s.lon]);
}

function calculateLiveTrainPosition(stops, delayMin, userTrip) {
  const valid = (stops || []).filter(
    (s) => s && typeof s.lat === 'number' && typeof s.lon === 'number' && !isNaN(s.lat) && !isNaN(s.lon)
  );
  if (valid.length === 0) return null;
  if (valid.length === 1) {
    return {
      pos: [valid[0].lat, valid[0].lon],
      status: `Stacja: ${valid[0].name}`,
      segment: valid[0].name
    };
  }

  // Parse stop times
  const stopsWithTime = valid.map((s, idx) => {
    return {
      ...s,
      timeMin: parseTimeToMinutes(s.time),
      idx
    };
  });

  // Fill in any gaps if intermediate stop had '--'
  for (let i = 0; i < stopsWithTime.length; i++) {
    if (stopsWithTime[i].timeMin === null) {
      let prev = null;
      for (let j = i - 1; j >= 0; j--) {
        if (stopsWithTime[j].timeMin !== null) { prev = stopsWithTime[j]; break; }
      }
      let next = null;
      for (let j = i + 1; j < stopsWithTime.length; j++) {
        if (stopsWithTime[j].timeMin !== null) { next = stopsWithTime[j]; break; }
      }
      if (prev && next) {
        const step = (next.timeMin - prev.timeMin) / (next.idx - prev.idx);
        stopsWithTime[i].timeMin = prev.timeMin + step * (i - prev.idx);
      } else if (prev) {
        stopsWithTime[i].timeMin = prev.timeMin + 3 * (i - prev.idx);
      } else if (next) {
        stopsWithTime[i].timeMin = Math.max(0, next.timeMin - 3 * (next.idx - i));
      } else {
        stopsWithTime[i].timeMin = 540 + i * 3;
      }
    }
  }

  const delay = typeof delayMin === 'number' ? delayMin : 0;
  stopsWithTime.forEach((s) => {
    s.estMin = s.timeMin + delay;
  });

  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;

  const firstEst = stopsWithTime[0].estMin;
  const lastEst = stopsWithTime[stopsWithTime.length - 1].estMin;

  // Resolve user trip stations if passed
  let userStartStop = null;
  let userEndStop = null;
  if (userTrip && userTrip.startName) {
    const sNameNorm = userTrip.startName.trim().toLowerCase();
    userStartStop = stopsWithTime.find(s => s.name && s.name.trim().toLowerCase() === sNameNorm) ||
                    stopsWithTime.find(s => s.name && (s.name.toLowerCase().includes(sNameNorm) || sNameNorm.includes(s.name.toLowerCase())));
  }
  if (userTrip && userTrip.endName) {
    const eNameNorm = userTrip.endName.trim().toLowerCase();
    userEndStop = stopsWithTime.find(s => s.name && s.name.trim().toLowerCase() === eNameNorm) ||
                  stopsWithTime.find(s => s.name && (s.name.toLowerCase().includes(eNameNorm) || eNameNorm.includes(s.name.toLowerCase())));
  }

  // Helper for phase badge
  function getPhaseInfo() {
    if (userStartStop && curMin < userStartStop.estMin) {
      const minUntilStart = Math.max(1, Math.round(userStartStop.estMin - curMin));
      return {
        badgeHtml: `<div class="train-live-phase-badge phase-approaching"><span class="train-live-phase-tag phase-tag-approach">ZBLIŻA SIĘ</span> (${userStartStop.name}) • Za ok. ${minUntilStart} min</div>`,
        detailHtml: `Planowy odjazd z Twojej stacji <strong>${userStartStop.name}</strong>: godz. <strong>${userStartStop.time || '--'}</strong>`
      };
    }
    if (userStartStop && userEndStop && curMin >= userStartStop.estMin && curMin <= userEndStop.estMin) {
      const minUntilEnd = Math.max(1, Math.round(userEndStop.estMin - curMin));
      return {
        badgeHtml: `<div class="train-live-phase-badge phase-on-trip"><span class="train-live-phase-tag phase-tag-active">W TRASIE</span> (${userStartStop.name} ➔ ${userEndStop.name})</div>`,
        detailHtml: `Planowy przyjazd do Twojego celu <strong>${userEndStop.name}</strong>: godz. <strong>${userEndStop.time || '--'}</strong> (za ok. ${minUntilEnd} min)`
      };
    }
    if (userEndStop && curMin > userEndStop.estMin) {
      return {
        badgeHtml: `<div class="train-live-phase-badge phase-passed"><span class="train-live-phase-tag phase-tag-passed">MINĄŁ STACJĘ</span> (${userEndStop.name})</div>`,
        detailHtml: `Pociąg kontynuuje trasę do stacji końcowej: <strong>${stopsWithTime[stopsWithTime.length - 1].name}</strong>`
      };
    }
    return {
      badgeHtml: '',
      detailHtml: ''
    };
  }

  const phaseInfo = getPhaseInfo();

  if (curMin < firstEst) {
    return {
      pos: [stopsWithTime[0].lat, stopsWithTime[0].lon],
      status: `Oczekuje na stacji początkowej (${stopsWithTime[0].name}) • Odjazd: ${stopsWithTime[0].time || '--'}`,
      segment: 'Przed odjazdem',
      stationName: stopsWithTime[0].name,
      phaseBadgeHtml: phaseInfo.badgeHtml,
      phaseDetailHtml: phaseInfo.detailHtml
    };
  }

  if (curMin >= lastEst) {
    const last = stopsWithTime[stopsWithTime.length - 1];
    return {
      pos: [last.lat, last.lon],
      status: `Pociąg zakończył bieg na stacji docelowej (${last.name})`,
      segment: 'Koniec trasy',
      stationName: last.name,
      phaseBadgeHtml: phaseInfo.badgeHtml,
      phaseDetailHtml: phaseInfo.detailHtml
    };
  }

  for (let i = 0; i < stopsWithTime.length - 1; i++) {
    const sA = stopsWithTime[i];
    const sB = stopsWithTime[i + 1];
    if (curMin >= sA.estMin && curMin <= sB.estMin) {
      const span = Math.max(0.5, sB.estMin - sA.estMin);
      const frac = Math.max(0, Math.min(1, (curMin - sA.estMin) / span));
      let lat = sA.lat + (sB.lat - sA.lat) * frac;
      let lon = sA.lon + (sB.lon - sA.lon) * frac;

      if (trackSegmentsCache) {
        const nA = normalizeStationName(sA.name || '');
        const nB = normalizeStationName(sB.name || '');
        const segKey = `${nA}--${nB}`;
        const revKey = `${nB}--${nA}`;
        let curvePts = trackSegmentsCache[segKey] || (trackSegmentsCache[revKey] ? [...trackSegmentsCache[revKey]].reverse() : null);
        if (curvePts && curvePts.length >= 2) {
          const floatIdx = frac * (curvePts.length - 1);
          const idxLow = Math.floor(floatIdx);
          const idxHigh = Math.min(curvePts.length - 1, idxLow + 1);
          const subFrac = floatIdx - idxLow;
          lat = curvePts[idxLow][0] + (curvePts[idxHigh][0] - curvePts[idxLow][0]) * subFrac;
          lon = curvePts[idxLow][1] + (curvePts[idxHigh][1] - curvePts[idxLow][1]) * subFrac;
        }
      }
      return {
        pos: [lat, lon],
        status: `W trasie: ${sA.name} ➔ ${sB.name}`,
        segment: `${sA.name} ➔ ${sB.name}`,
        nextStop: sB.name,
        nextTime: sB.time,
        phaseBadgeHtml: phaseInfo.badgeHtml,
        phaseDetailHtml: phaseInfo.detailHtml
      };
    }
  }

  const mid = stopsWithTime[Math.floor(stopsWithTime.length / 2)];
  return {
    pos: [mid.lat, mid.lon],
    status: `W trasie: ${stopsWithTime[0].name} ➔ ${stopsWithTime[stopsWithTime.length - 1].name}`,
    segment: 'W trasie',
    phaseBadgeHtml: phaseInfo.badgeHtml,
    phaseDetailHtml: phaseInfo.detailHtml
  };
}

function updateMapTileLayer() {
  if (!railwayMapInstance || !window.L) return;
  if (railwayMapTileLayer) {
    try {
      railwayMapInstance.removeLayer(railwayMapTileLayer);
    } catch (e) {}
    railwayMapTileLayer = null;
  }
  railwayMapTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  });
  railwayMapTileLayer.addTo(railwayMapInstance);
}

// In-memory cache for full train route stops
window._trainDetailsCache = window._trainDetailsCache || {};

function openInAppMapModal(stops, title, trainInfo) {
  if (!elements.mapModal) return;

  trainInfo = trainInfo || {};
  if (liveTrainInterval) {
    clearInterval(liveTrainInterval);
    liveTrainInterval = null;
  }
  liveTrainMarker = null;

  if (elements.mapModalTitle) {
    elements.mapModalTitle.textContent = title || 'Trasa pociągu';
  }

  navHistory.pushModal('map');
  elements.mapModal.classList.add('open');
  document.body.style.overflow = 'hidden';

  // Lazy initialize Leaflet map
  if (!railwayMapInstance && window.L && elements.railwayMap) {
    try {
      railwayMapInstance = L.map(elements.railwayMap, {
        zoomControl: true,
        attributionControl: false
      });
      railwayMapLayers = L.layerGroup().addTo(railwayMapInstance);
    } catch (e) {
      console.warn('Leaflet map init warning:', e);
    }
  }

  if (railwayMapInstance) {
    updateMapTileLayer();
  }

  // Check if fullStops is already cached
  let allStops = trainInfo.fullStops || null;
  if (!allStops && trainInfo.details_link && window._trainDetailsCache[trainInfo.details_link]) {
    allStops = window._trainDetailsCache[trainInfo.details_link];
  }

  // Ensure high-precision curved track segments are loaded
  if (!trackSegmentsCache) {
    initTrackSegments().then(() => {
      if (elements.mapModal && elements.mapModal.classList.contains('open')) {
        renderRailwayMapContent(allStops || stops, stops, trainInfo, title);
      }
    });
  }

  renderRailwayMapContent(allStops || stops, stops, trainInfo, title);

  // If details_link is present and full stops not yet loaded, fetch in background
  if (!allStops && trainInfo.details_link) {
    fetch(`/api/train-stops?url=${encodeURIComponent(trainInfo.details_link)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((fullData) => {
        if (fullData && fullData.length > 0) {
          window._trainDetailsCache[trainInfo.details_link] = fullData;
          if (elements.mapModal && elements.mapModal.classList.contains('open')) {
            renderRailwayMapContent(fullData, stops, trainInfo, title);
          }
        }
      })
      .catch((e) => console.log('Full train stops note:', e));
  }
}

function renderRailwayMapContent(allStops, selectedStops, trainInfo, title) {
  if (!railwayMapInstance || !railwayMapLayers) return;

  if (liveTrainInterval) {
    clearInterval(liveTrainInterval);
    liveTrainInterval = null;
  }
  liveTrainMarker = null;
  railwayMapLayers.clearLayers();

  const validAll = (allStops || []).filter(
    (s) => s && typeof s.lat === 'number' && typeof s.lon === 'number' && !isNaN(s.lat) && !isNaN(s.lon)
  );

  let validSelected = (selectedStops || []).filter(
    (s) => s && typeof s.lat === 'number' && typeof s.lon === 'number' && !isNaN(s.lat) && !isNaN(s.lon)
  );

  // Locate user start and destination stops
  const userStartName = trainInfo.from || (selectedStops && selectedStops[0] && selectedStops[0].name) || '';
  const userEndName = trainInfo.to || trainInfo.direction || (selectedStops && selectedStops[selectedStops.length - 1] && selectedStops[selectedStops.length - 1].name) || '';

  function findStopIdx(list, name) {
    if (!list || !name) return -1;
    const n = name.trim().toLowerCase();
    let idx = list.findIndex((s) => s && s.name && s.name.trim().toLowerCase() === n);
    if (idx !== -1) return idx;
    idx = list.findIndex((s) => s && s.name && (s.name.toLowerCase().includes(n) || n.includes(s.name.toLowerCase())));
    return idx;
  }

  const startIdx = findStopIdx(validAll, userStartName);
  const endIdx = findStopIdx(validAll, userEndName);

  if (startIdx !== -1 && endIdx !== -1 && startIdx < endIdx) {
    validSelected = validAll.slice(startIdx, endIdx + 1);
  } else if (validSelected.length === 0) {
    validSelected = validAll;
  }

  const isPartialRoute = validAll.length > validSelected.length;

  if (validAll.length > 0) {
    // 1. Draw Thinner Line for ENTIRE route of the train
    if (isPartialRoute) {
      const allLatLngs = buildSmoothRailwayTrack(validAll);

      // Underlay ballast for full route (halved thickness)
      L.polyline(allLatLngs, {
        color: '#0f172a',
        weight: 2.5,
        opacity: 0.45,
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(railwayMapLayers);

      // Thinner subtle track line (halved thickness)
      L.polyline(allLatLngs, {
        color: '#64748b',
        weight: 1.5,
        opacity: 0.85,
        dashArray: '5, 5',
        lineCap: 'round',
        lineJoin: 'round'
      }).addTo(railwayMapLayers);

      // Stations outside user's selected segment
      const selectedNamesSet = new Set(validSelected.map((s) => (s.name || '').trim().toLowerCase()));
      validAll.forEach((s) => {
        if (!selectedNamesSet.has((s.name || '').trim().toLowerCase())) {
          const marker = L.circleMarker([s.lat, s.lon], {
            radius: 4,
            fillColor: '#64748b',
            color: '#ffffff',
            weight: 1.5,
            fillOpacity: 0.95
          }).addTo(railwayMapLayers);

          const timeInfo = s.time ? `Godz. <strong>${s.time}</strong>` : '';
          const delayInfo = s.delay_minutes > 0 ? `<span style="color:#ef4444; font-weight:700;">(+${s.delay_minutes} min)</span>` : '';
          const platInfo = s.platform ? `<div class="station-map-popup-platform">${s.platform}</div>` : '';

          const popupHtml = `
            <div class="station-map-popup">
              <div class="station-map-popup-tag">Trasa pociągu</div>
              <div class="station-map-popup-title">${s.name}</div>
              <div class="station-map-popup-time">${timeInfo} ${delayInfo}</div>
              ${platInfo}
            </div>
          `;
          marker.bindPopup(popupHtml);
        }
      });
    }

    // 2. Draw Line for SELECTED segment of user's journey (Red & halved thickness)
    const selectedLatLngs = buildSmoothRailwayTrack(validSelected);

    // Outer ballast border (halved thickness)
    L.polyline(selectedLatLngs, {
      color: '#0f172a',
      weight: 4.75,
      opacity: 0.85,
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(railwayMapLayers);

    // Red active track line (halved thickness)
    L.polyline(selectedLatLngs, {
      color: '#ef4444',
      weight: 2.75,
      opacity: 1.0,
      dashArray: '6, 5',
      lineCap: 'round',
      lineJoin: 'round'
    }).addTo(railwayMapLayers);

    // 3. Station markers on user's selected segment
    validSelected.forEach((s, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === validSelected.length - 1;

      const marker = L.circleMarker([s.lat, s.lon], {
        radius: isStart || isEnd ? 9 : 5.5,
        fillColor: isStart ? '#10b981' : (isEnd ? '#ef4444' : '#f87171'),
        color: '#ffffff',
        weight: isStart || isEnd ? 2.5 : 1.5,
        fillOpacity: 1
      }).addTo(railwayMapLayers);

      const timeInfo = s.time ? `Godz. <strong>${s.time}</strong>` : '';
      const delayInfo = s.delay_minutes > 0 ? `<span style="color:#ef4444; font-weight:700;">(+${s.delay_minutes} min)</span>` : '';
      const platInfo = s.platform ? `<div class="station-map-popup-platform">${s.platform}</div>` : '';

      const tagClass = isStart ? 'tag-origin' : (isEnd ? 'tag-dest' : '');
      const tagText = isStart ? 'START • Punkt odjazdu' : (isEnd ? 'CEL • Punkt docelowy' : 'Trasa przejazdu');

      const popupHtml = `
        <div class="station-map-popup">
          <div class="station-map-popup-tag ${tagClass}">${tagText}</div>
          <div class="station-map-popup-title">${s.name}</div>
          <div class="station-map-popup-time">${timeInfo} ${delayInfo}</div>
          ${platInfo}
        </div>
      `;
      marker.bindPopup(popupHtml);
    });

    // 4. Live Train Movement across the FULL route (validAll)
    const isSKM = (trainInfo.operator === 'SKM') || (trainInfo.line && trainInfo.line.startsWith('S')) || (title && (title.includes('SKM') || title.includes('SKW')));
    const opClass = isSKM ? 'skm' : 'km';
    const opName = isSKM ? 'SKM' : 'KM';
    const lineLabel = trainInfo.line || (isSKM ? 'SKM' : 'KM');

    const updateLiveMarker = () => {
      const liveInfo = calculateLiveTrainPosition(validAll, trainInfo.delay || 0, {
        startName: validSelected[0]?.name,
        endName: validSelected[validSelected.length - 1]?.name
      });
      if (!liveInfo || !liveInfo.pos) return;

      if (!liveTrainMarker) {
        const trainHtml = `
          <div class="live-train-marker ${opClass}" title="Pociąg ${opName} ${lineLabel} (Live)">
            <span class="train-pulse-ring"></span>
            <span class="train-badge-pill">
              <svg viewBox="0 0 24 24">
                <path d="M4 15.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h12v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V5c0-3.5-3.58-4-8-4s-8 .5-8 4v10.5zm8 1.5c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm6-7H6V5h12v5z"/>
              </svg>
              <span>${lineLabel}</span>
            </span>
          </div>
        `;
        const trainIcon = L.divIcon({
          className: 'train-live-icon-container',
          html: trainHtml,
          iconSize: [44, 44],
          iconAnchor: [22, 22]
        });
        liveTrainMarker = L.marker(liveInfo.pos, {
          icon: trainIcon,
          zIndexOffset: 1500
        }).addTo(railwayMapLayers);
      } else {
        liveTrainMarker.setLatLng(liveInfo.pos);
      }

      const delayVal = trainInfo.delay || 0;
      const delayBadge = delayVal > 0 ? `<div class="train-live-popup-delay">+${delayVal} min opóźnienia</div>` : '<div class="train-live-popup-ontime">O czasie</div>';

      const popupContent = `
        <div class="train-live-popup">
          <div class="train-live-popup-header ${opClass}">
            <span class="live-dot"></span>
            <span>POZYCJA POCIĄGU LIVE (${opName})</span>
          </div>
          <div class="train-live-popup-title">${isSKM ? 'Szybka Kolej Miejska' : 'Koleje Mazowieckie'} • Linia ${lineLabel}</div>
          ${liveInfo.phaseBadgeHtml || ''}
          <div class="train-live-popup-status">${liveInfo.status}</div>
          ${liveInfo.phaseDetailHtml ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:5px;">${liveInfo.phaseDetailHtml}</div>` : ''}
          ${delayBadge}
        </div>
      `;
      liveTrainMarker.bindPopup(popupContent);
    };

    updateLiveMarker();
    liveTrainInterval = setInterval(updateLiveMarker, 2500);

    setTimeout(() => {
      if (liveTrainMarker) {
        liveTrainMarker.openPopup();
      }
    }, 300);

    // Viewport bounds: fit user's selected journey plus current train position
    const currentLive = calculateLiveTrainPosition(validAll, trainInfo.delay || 0, {
      startName: validSelected[0]?.name,
      endName: validSelected[validSelected.length - 1]?.name
    });
    const boundsPoints = validSelected.map((s) => [s.lat, s.lon]);
    if (currentLive && currentLive.pos) {
      boundsPoints.push(currentLive.pos);
    }
    if (boundsPoints.length === 1) {
      railwayMapInstance.setView(boundsPoints[0], 13);
    } else {
      railwayMapInstance.fitBounds(L.latLngBounds(boundsPoints), { padding: [45, 45] });
    }

    // External direct link
    if (elements.mapExternalLink) {
      const first = validSelected[0];
      const last = validSelected[validSelected.length - 1];
      elements.mapExternalLink.href = `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${first.lat}%2C${first.lon}%3B${last.lat}%2C${last.lon}`;
      elements.mapExternalLink.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
          <polyline points="15 3 21 3 21 9"></polyline>
          <line x1="10" y1="14" x2="21" y2="3"></line>
        </svg>
        <span>Otwórz w OpenStreetMap ↗</span>
      `;
    }
  } else {
    // If stops without coords, center on Warsaw
    railwayMapInstance.setView([52.2297, 21.0122], 12);
  }

  // Populate stops summary pills below map
  if (elements.mapStopsSummary) {
    if (!validSelected || validSelected.length === 0) {
      elements.mapStopsSummary.innerHTML = '<span style="color:var(--text-muted); padding: 4px 0;">Trasa pociągu relacji bezpośredniej.</span>';
    } else {
      const summaryHeader = isPartialRoute
        ? `<div style="font-size:0.75rem; color:var(--text-muted); margin-bottom:6px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:4px;">
            <span>Twój odcinek: <strong style="color:#ef4444; font-weight:700;">${validSelected[0].name} ➔ ${validSelected[validSelected.length - 1].name}</strong> (${validSelected.length} stacji)</span>
            <span style="opacity:0.85;">Cała relacja: ${validAll[0].name} ➔ ${validAll[validAll.length - 1].name} (${validAll.length} st.)</span>
          </div>`
        : '';

      const pillsHtml = validSelected.map((s, idx) => {
        const isStart = idx === 0;
        const isEnd = idx === validSelected.length - 1;
        const cls = isStart ? 'start' : (isEnd ? 'end' : '');
        return `
          <span class="map-stop-pill ${cls}" title="${s.name}">
            <strong>${s.name}</strong> ${s.time ? `<span style="opacity:0.85;">(${s.time})</span>` : ''}
          </span>
        `;
      }).join('');

      elements.mapStopsSummary.innerHTML = summaryHeader + pillsHtml;
    }
  }

  // Leaflet container resize tick
  setTimeout(() => {
    if (railwayMapInstance) {
      railwayMapInstance.invalidateSize();
    }
  }, 200);
}

function closeMapModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (liveTrainInterval) {
    clearInterval(liveTrainInterval);
    liveTrainInterval = null;
  }
  liveTrainMarker = null;

  if (elements.mapModal) {
    elements.mapModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}

// =========================================================
// App Update Splash Screen & Automated Changelog
// =========================================================
let splashInterval = null;

function checkAppUpdateSplash() {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('no_splash') === '1' || urlParams.get('wizard') === '1' || urlParams.get('onboarding') === '1') {
    localStorage.setItem('kolej_last_seen_version', CURRENT_APP_VERSION);
    return;
  }
  const isBrandNewUser = !localStorage.getItem('kolej_onboarding_completed') && !localStorage.getItem('kolej_last_seen_version');
  if (isBrandNewUser) {
    localStorage.setItem('kolej_last_seen_version', CURRENT_APP_VERSION);
    return;
  }
  const lastSeen = localStorage.getItem('kolej_last_seen_version');
  if (lastSeen !== CURRENT_APP_VERSION) {
    openChangelogModal(3);
  }
}

function showUpdateSplash() {
  if (!elements.updateSplashModal) return;
  if (elements.updateSplashVer) elements.updateSplashVer.textContent = CURRENT_APP_VERSION;

  elements.updateSplashModal.classList.add('open');
  document.body.style.overflow = 'hidden';

  let progress = 0;
  const durationMs = 3500;
  const stepIntervalMs = 70;
  const totalSteps = durationMs / stepIntervalMs;
  const increment = 100 / totalSteps;

  if (splashInterval) clearInterval(splashInterval);

  splashInterval = setInterval(() => {
    progress = Math.min(100, progress + increment);
    if (elements.updateProgressFill) {
      elements.updateProgressFill.style.width = `${progress}%`;
    }
    if (elements.updateProgressPercent) {
      elements.updateProgressPercent.textContent = `${Math.round(progress)}%`;
    }

    if (elements.updateProgressLabel) {
      if (progress < 25) {
        elements.updateProgressLabel.textContent = `Inicjalizacja składników ${CURRENT_APP_VERSION}...`;
      } else if (progress < 60) {
        elements.updateProgressLabel.textContent = 'Ładowanie pociągów Live na mapie i weryfikacja linii...';
      } else if (progress < 90) {
        elements.updateProgressLabel.textContent = 'Synchronizacja oficjalnych alertów KM i WTP...';
      } else {
        elements.updateProgressLabel.textContent = 'Aktualizacja zakończona pomyślnie!';
      }
    }

    if (progress >= 100) {
      clearInterval(splashInterval);
      splashInterval = null;
      setTimeout(() => {
        finishUpdateSplash();
      }, 350);
    }
  }, stepIntervalMs);
}

function finishUpdateSplash() {
  if (splashInterval) {
    clearInterval(splashInterval);
    splashInterval = null;
  }
  if (elements.updateSplashModal) {
    elements.updateSplashModal.classList.remove('open');
    document.body.style.overflow = '';
  }
  localStorage.setItem('kolej_last_seen_version', CURRENT_APP_VERSION);
  openChangelogModal();
}

// =========================================
// History Navigation Controller (PWA Mobile Back Button & Gestures)
// =========================================
const navHistory = {
  pushModal(name) {
    if (history.state && history.state.type === 'modal') {
      if (history.state.name === name) return;
      history.replaceState({ type: 'modal', name }, '');
      return;
    }
    history.pushState({ type: 'modal', name }, '');
  },
  pushView(viewName, stationName = null) {
    if (history.state && history.state.type === 'view' && history.state.view === viewName && history.state.stationName === stationName) return;
    history.pushState({ type: 'view', view: viewName, stationName }, '');
  },
  replaceRoot(viewName = 'home', stationName = null) {
    history.replaceState({ type: 'view', view: viewName, stationName }, '');
  }
};

function isAnyModalOpen() {
  return !!(
    (elements.disruptionDetailModal && elements.disruptionDetailModal.classList.contains('open')) ||
    (elements.techSpecModal && elements.techSpecModal.classList.contains('open')) ||
    (elements.changelogModal && elements.changelogModal.classList.contains('open')) ||
    (elements.mapModal && elements.mapModal.classList.contains('open')) ||
    (elements.onboardingModal && elements.onboardingModal.classList.contains('open')) ||
    (elements.settingsModal && elements.settingsModal.classList.contains('open')) ||
    (elements.favoritesModal && elements.favoritesModal.classList.contains('open')) ||
    (elements.disruptionsModal && elements.disruptionsModal.classList.contains('open')) ||
    (elements.routeWatchModal && elements.routeWatchModal.classList.contains('open')) ||
    (elements.radarPromoModal && elements.radarPromoModal.classList.contains('open')) ||
    (elements.notifyModal && elements.notifyModal.classList.contains('open')) ||
    (elements.dtInputsPanel && elements.dtInputsPanel.style.display !== 'none')
  );
}

function closeTopModal() {
  if (elements.disruptionDetailModal && elements.disruptionDetailModal.classList.contains('open')) {
    elements.disruptionDetailModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.techSpecModal && elements.techSpecModal.classList.contains('open')) {
    elements.techSpecModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.changelogModal && elements.changelogModal.classList.contains('open')) {
    elements.changelogModal.classList.remove('open');
    if (!isAnyModalOpen()) {
      document.body.style.overflow = '';
      setTimeout(() => checkRadarPromoPopup(), 250);
    }
    return true;
  }
  if (elements.mapModal && elements.mapModal.classList.contains('open')) {
    if (liveTrainInterval) {
      clearInterval(liveTrainInterval);
      liveTrainInterval = null;
    }
    liveTrainMarker = null;
    elements.mapModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.onboardingModal && elements.onboardingModal.classList.contains('open')) {
    elements.onboardingModal.classList.remove('open');
    elements.onboardingModal.classList.remove('active');
    try { localStorage.setItem('kolej_onboarding_completed', '1'); } catch (e) {}
    setCookie('kolej_onboarding_completed', '1', 365);
    renderHomeFavorites();
    updateHeaderFavBadge();
    if (!isAnyModalOpen()) {
      document.body.style.overflow = '';
      setTimeout(() => checkRadarPromoPopup(), 250);
    }
    return true;
  }
  if (elements.settingsModal && elements.settingsModal.classList.contains('open')) {
    elements.settingsModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.favoritesModal && elements.favoritesModal.classList.contains('open')) {
    elements.favoritesModal.classList.remove('open');
    elements.favoritesModal.classList.remove('active');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.disruptionsModal && elements.disruptionsModal.classList.contains('open')) {
    elements.disruptionsModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.routeWatchModal && elements.routeWatchModal.classList.contains('open')) {
    elements.routeWatchModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.radarPromoModal && elements.radarPromoModal.classList.contains('open')) {
    markRadarPromoSeen();
    elements.radarPromoModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.notifyModal && elements.notifyModal.classList.contains('open')) {
    elements.notifyModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
    return true;
  }
  if (elements.dtInputsPanel && elements.dtInputsPanel.style.display !== 'none') {
    elements.dtInputsPanel.style.display = 'none';
    return true;
  }
  document.body.style.overflow = '';
  return false;
}

function closeAllModals() {
  let safety = 15;
  while (isAnyModalOpen() && safety-- > 0) {
    closeTopModal();
  }
  document.body.style.overflow = '';
}

function openSettingsModal() {
  if (elements.settingsModal) {
    if (elements.settingsAppVer) {
      elements.settingsAppVer.textContent = 'Wersja ' + CURRENT_APP_VERSION;
    }
    updateThemeUI();
    navHistory.pushModal('settings');
    elements.settingsModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function closeSettingsModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.settingsModal) {
    elements.settingsModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}

function openChangelogModal(limitCount = 0) {
  if (elements.changelogModal) {
    renderChangelog(limitCount);
    navHistory.pushModal('changelog');
    elements.changelogModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function closeChangelogModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  localStorage.setItem('kolej_last_seen_version', CURRENT_APP_VERSION);
  if (elements.changelogModal) {
    elements.changelogModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
  setTimeout(() => checkRadarPromoPopup(), 250);
}

function renderChangelog(limitCount = 0) {
  if (!elements.changelogModalBody) return;
  elements.changelogModalBody.innerHTML = '';

  const showLimited = typeof limitCount === 'number' && limitCount > 0 && CHANGELOG.length > 0;
  const list = showLimited ? CHANGELOG.slice(0, limitCount) : CHANGELOG;

  if (showLimited) {
    const notice = document.createElement('div');
    notice.className = 'changelog-update-banner';
    notice.textContent = `Zaktualizowano aplikację do wersji ${CHANGELOG[0].version}. Zmiany z ${list.length} ostatnich wydań:`;
    elements.changelogModalBody.appendChild(notice);
  }

  list.forEach((item) => {
    const card = document.createElement('div');
    card.className = `changelog-card ${item.current ? 'current' : ''}`;
    card.innerHTML = `
      <div class="changelog-head">
        <div class="changelog-ver-wrap">
          <span class="changelog-ver-badge ${item.current ? 'current' : ''}">${item.version}</span>
          <span class="changelog-release-name">${item.title}</span>
        </div>
        <span class="changelog-date">${item.date}</span>
      </div>
      <ul class="changelog-items-list">
        ${(item.changes || item.highlights || []).map(ch => `<li>${ch}</li>`).join('')}
      </ul>
    `;
    elements.changelogModalBody.appendChild(card);
  });

  if (showLimited) {
    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'changelog-update-actions';

    const ackBtn = document.createElement('button');
    ackBtn.type = 'button';
    ackBtn.className = 'btn-primary';
    ackBtn.textContent = 'OK, rozumiem';
    ackBtn.addEventListener('click', () => closeChangelogModal());
    actionsWrap.appendChild(ackBtn);

    if (CHANGELOG.length > limitCount) {
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'btn-secondary changelog-expand-btn';
      expandBtn.textContent = 'Pokaż pełną historię wcześniejszych wydań';
      expandBtn.addEventListener('click', () => renderChangelog(0));
      actionsWrap.appendChild(expandBtn);
    }

    elements.changelogModalBody.appendChild(actionsWrap);
  }
}

function openTechSpecModal() {
  if (elements.techSpecModal) {
    navHistory.pushModal('tech_spec');
    elements.techSpecModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function closeTechSpecModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.techSpecModal) {
    elements.techSpecModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}

function openNotifyModal() {
  if (elements.notifyModal) {
    navHistory.pushModal('notify');
    elements.notifyModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function closeNotifyModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.notifyModal) {
    elements.notifyModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}

// Immediate Synchronous Bootstrap

function startHeaderClock() {
  const el = document.getElementById('headerClockDigits');
  if (!el) return;
  const update = () => {
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    el.textContent = `${h}:${m}`;
  };
  update();
  setInterval(update, 10000);
}

function bootstrap() {
  startHeaderClock();
  applyTheme(state.theme);
  // Clear any legacy beta GUI state
  localStorage.removeItem('kolej_gui_mode');
  document.body.removeAttribute('data-gui-mode');

  // Synchronize version labels
  if (elements.versionBadge) elements.versionBadge.textContent = CURRENT_APP_VERSION;
  if (elements.footerVersionBtn) elements.footerVersionBtn.textContent = CURRENT_APP_VERSION;
  if (elements.settingsAppVer) elements.settingsAppVer.textContent = 'Wersja ' + CURRENT_APP_VERSION;
  if (elements.updateSplashVer) elements.updateSplashVer.textContent = CURRENT_APP_VERSION;
  initMapProvider();
  // Note: initTrackSegments is loaded lazily on demand when map is opened
  initRefreshIntervalSettings();
  renderChangelog();
  setupEventListeners();
  renderHomeFavorites();
  updateFavButtonsState();
  updateHeaderFavBadge();
  renderFavoritesModal();
  checkOnboardingWizard();
  
  // Route inputs are blank by default on app startup
  if (elements.routeFromInput) {
    elements.routeFromInput.value = state.routeFrom.name || '';
  }
  if (elements.routeToInput) {
    elements.routeToInput.value = state.routeTo.name || '';
  }

  // Switch to saved or default view (or query param)
  const urlParams = new URLSearchParams(window.location.search);
  const targetView = urlParams.get('view') || state.activeView;

  // Root state initialization for History API (PWA Mobile Back Button)
  if (targetView && targetView !== 'home') {
    history.replaceState({ type: 'view', view: 'home' }, '');
    history.pushState({ type: 'view', view: targetView, stationName: state.currentStation?.name }, '');
  } else {
    history.replaceState({ type: 'view', view: 'home' }, '');
  }

  switchView(targetView, false);
  checkAppUpdateSplash();
  if (urlParams.get('station')) {
    setStation(urlParams.get('station'));
  }
  if (targetView === 'route' && urlParams.get('from') && urlParams.get('to')) {
    const qFrom = urlParams.get('from');
    const qTo = urlParams.get('to');
    if (elements.routeFromInput) elements.routeFromInput.value = qFrom;
    if (elements.routeToInput) elements.routeToInput.value = qTo;
    state.routeFrom.name = qFrom;
    state.routeTo.name = qTo;
    fetchRouteConnections();
  }
  if (urlParams.get('dt_tomorrow') === '1') {
    setTimeout(() => {
      if (elements.dtBtnTomorrow) elements.dtBtnTomorrow.click();
    }, 450);
  }
  if (urlParams.get('favs') === '1' || urlParams.get('open_favs') === '1') {
    setTimeout(() => {
      openFavoritesModal();
      if (urlParams.get('fav_search') && elements.favModalStationSearch) {
        elements.favModalStationSearch.value = urlParams.get('fav_search');
        elements.favModalStationSearch.dispatchEvent(new Event('input'));
      }
    }, 200);
  }
  startCountdownTicker();

  // Background non-blocking tasks
  registerServiceWorker().catch(() => {});
  loadPopularStations().catch(() => {});
  fetchLines().catch(() => {});
  initPushSystem().then(() => loadRouteWatchesSummary()).catch(() => {});
  initRouteWatchUI();
  initRadarPromoUI();
  setTimeout(() => checkRadarPromoPopup(), 450);
  fetchDisruptions().catch(() => {});
  fetchDelays().catch(() => {});
  startDelaysPolling();
  syncServerTime().catch(() => {});
  fetchDailyTrainsStats().catch(() => {});
}

// 1. Service Worker
let swRegistration = null;
async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      let swRefreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        // Reload only when updating an already-active SW, never on initial SW claim
        if (!hadController || swRefreshing) return;
        swRefreshing = true;
        window.location.reload();
      });
      swRegistration = await navigator.serviceWorker.register('/sw.js');
      console.log('SW registered:', swRegistration);
      if (swRegistration) {
        swRegistration.update().catch(() => {});
      }
    } catch (err) {
      console.log('SW registration note:', err);
    }
  }
}

// 1b. Favorites System (Cookies & localStorage persistence with Heart icon ★)
function saveFavorites() {
  const json = JSON.stringify(state.favorites);
  // Persist in device cookies (365 days)
  setCookie('kolej_favs', json, 365);
  // Also sync with localStorage
  localStorage.setItem('kolej_favs', json);

  renderHomeFavorites();
  updateFavButtonsState();
  renderFavoritesModal();
  updateHeaderFavBadge();
}

function isStationFavorite(name) {
  if (!name || !state.favorites.stations) return false;
  return state.favorites.stations.some((s) => s.name.toLowerCase() === name.toLowerCase());
}

function isRouteFavorite(from, to) {
  if (!from || !to || !state.favorites.routes) return false;
  return state.favorites.routes.some((r) => 
    r.from.toLowerCase() === from.toLowerCase() && r.to.toLowerCase() === to.toLowerCase()
  );
}

function toggleFavoriteStation(name, id) {
  if (!name) return;
  if (!state.favorites.stations) state.favorites.stations = [];
  const idx = state.favorites.stations.findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
  if (idx >= 0) {
    state.favorites.stations.splice(idx, 1);
  } else {
    state.favorites.stations.push({ name, id });
  }
  saveFavorites();
  if (state.departures && state.departures.length > 0) { renderDepartures(state.departures); }
}

function toggleFavoriteRoute(fromName, toName) {
  if (!fromName || !toName) return;
  if (!state.favorites.routes) state.favorites.routes = [];
  const idx = state.favorites.routes.findIndex((r) => 
    r.from.toLowerCase() === fromName.toLowerCase() && r.to.toLowerCase() === toName.toLowerCase()
  );
  if (idx >= 0) {
    state.favorites.routes.splice(idx, 1);
  } else {
    state.favorites.routes.push({ from: fromName, to: toName });
  }
  saveFavorites();
  if (state.departures && state.departures.length > 0) { renderDepartures(state.departures); }
}

function updateHeaderFavBadge() {
  const total = (state.favorites.stations?.length || 0) + (state.favorites.routes?.length || 0);
  if (elements.favHeaderDot) {
    elements.favHeaderDot.style.display = total > 0 ? 'block' : 'none';
  }
}

function updateFavButtonsState() {
  if (elements.routeFavBtn && elements.routeFromInput && elements.routeToInput) {
    const f = elements.routeFromInput.value.trim();
    const t = elements.routeToInput.value.trim();
    const isFav = isRouteFavorite(f, t);
    elements.routeFavBtn.classList.toggle('active', isFav);
    elements.routeFavBtn.classList.toggle('is-fav', isFav);
    const span = elements.routeFavBtn.querySelector('span');
    if (span) span.textContent = isFav ? 'Zapisana' : 'Ulubiona';
    elements.routeFavBtn.title = isFav ? 'Usuń trasę z ulubionych' : 'Dodaj trasę do ulubionych';

    const routeHeartSvg = elements.routeFavBtn.querySelector('svg');
    if (routeHeartSvg) {
      if (isFav) {
        routeHeartSvg.setAttribute('fill', '#ef4444');
        routeHeartSvg.setAttribute('stroke', '#ef4444');
      } else {
        routeHeartSvg.setAttribute('fill', 'none');
        routeHeartSvg.setAttribute('stroke', '#ef4444');
      }
    }
  }

  // Update all departure destination heart buttons
  document.querySelectorAll('.dest-fav-btn').forEach((btn) => {
    const stName = btn.dataset.station;
    if (!stName) return;
    const isFav = isStationFavorite(stName);
    btn.classList.toggle('is-fav', isFav);
    btn.title = isFav ? `Usuń stację ${stName} z ulubionych` : `Dodaj stację ${stName} do ulubionych`;
    btn.setAttribute('aria-label', isFav ? `Usuń stację ${stName} z ulubionych` : `Dodaj stację ${stName} do ulubionych`);
    const svg = btn.querySelector('svg');
    if (svg) {
      svg.setAttribute('fill', isFav ? '#ef4444' : 'none');
      svg.setAttribute('stroke', '#ef4444');
    }
  });
}

// =========================================================================
// PERONOWY SIP: SKALA OPÓŹNIEŃ (3 PROGI) & DEDUPLIKACJA POCIĄGÓW
// =========================================================================
function getDelayTierInfo(delayMinutes) {
  const m = parseInt(delayMinutes, 10) || 0;
  if (m <= 0) {
    return { tier: 'ontime', cls: 'delay-tier-ontime', prefix: '', label: 'Planowo' };
  }
  if (m <= 5) {
    return { tier: 'minor', cls: 'delay-tier-minor', prefix: '~ ', label: `~ +${m} min` };
  }
  if (m <= 15) {
    return { tier: 'moderate', cls: 'delay-tier-moderate', prefix: '▲ ', label: `▲ +${m} min` };
  }
  return { tier: 'severe', cls: 'delay-tier-severe', prefix: '‼ ', label: `‼ +${m} min` };
}

function deduplicateDelayedTrains(trains) {
  if (!Array.isArray(trains) || trains.length === 0) return [];
  const grouped = new Map();

  for (const tr of trains) {
    const num = (tr.train_number || '').toString().trim();
    const dir = (tr.direction || '').toString().trim().toLowerCase();
    const line = (tr.line || '').toString().trim().toUpperCase();
    const key = num ? `${num}__${dir}` : `${line}__${tr.carrier || ''}__${dir}__${tr.scheduled_time || ''}`;

    const stName = (tr.station || tr.station_name || '').toString().trim();
    const sched = (tr.scheduled_time || '').toString().trim();
    const delayMin = parseInt(tr.delay_minutes, 10) || 0;

    if (!grouped.has(key)) {
      grouped.set(key, {
        ...tr,
        _stationsList: stName ? [{ name: stName, time: sched, delay: delayMin }] : []
      });
    } else {
      const existing = grouped.get(key);
      if (stName && !existing._stationsList.some(s => s.name === stName)) {
        existing._stationsList.push({ name: stName, time: sched, delay: delayMin });
      }
      if (delayMin > (parseInt(existing.delay_minutes, 10) || 0)) {
        const preservedStations = existing._stationsList;
        Object.assign(existing, tr);
        existing._stationsList = preservedStations;
      }
    }
  }

  return Array.from(grouped.values())
    .map(item => {
      if (item._stationsList.length > 1) {
        item._stationsList.sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      }
      return item;
    })
    .sort((a, b) => (b.delay_minutes || 0) - (a.delay_minutes || 0));
}

const homeFavBoardCache = new Map();
let homeFavRenderToken = 0;

function getLineBadgeClass(operator, lineName) {
  const line = String(lineName || '').toUpperCase().trim();
  if (operator === 'SKM' || line.startsWith('S')) return 'skm';
  if (line.startsWith('RE')) return 're';
  if (operator === 'KM' || line.startsWith('R') || line === 'KM' || line === 'RL') return 'km';
  if (operator === 'IC') return 'ic';
  return 'other';
}

async function resolveStationIdForMiniBoard(stName, stId) {
  if (stId && stId !== stName && /^\d+$/.test(String(stId))) return stId;
  const popular = (state.popularStationsList || []).find(s => s.name.toLowerCase() === stName.toLowerCase());
  if (popular && popular.id) return popular.id;
  try {
    const resp = await fetch(`/api/stations?q=${encodeURIComponent(stName)}`);
    if (resp.ok) {
      const list = await resp.json();
      const matched = list.find(s => s.name.toLowerCase() === stName.toLowerCase()) || list[0];
      if (matched && matched.id) return matched.id;
    }
  } catch (e) {}
  return stId || stName;
}

function getUpcomingKmSkmDepartures(departures) {
  const kmSkm = (departures || []).filter(d => d.operator === 'SKM' || d.operator === 'KM');
  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();

  return kmSkm.filter(dep => {
    const tStr = dep.estimated_time || dep.scheduled_time;
    const tMin = parseTimeToMinutes(tStr);
    if (tMin === null) return true;
    let diff = tMin - curMin;
    if (now.getHours() >= 21 && (tMin / 60) <= 5) diff += 1440;
    return diff >= -1;
  });
}

function renderMiniBoardRows(rowsContainer, departures, stationName, stationId) {
  const upcoming = getUpcomingKmSkmDepartures(departures).slice(0, 3);

  if (upcoming.length === 0) {
    rowsContainer.innerHTML = `
      <div class="fav-mini-empty">Brak najbliższych odjazdów KM / SKM w bieżącym oknie.</div>
    `;
    return;
  }

  rowsContainer.innerHTML = upcoming.map(dep => {
    const isLate = Boolean(dep.is_late || (dep.delay_minutes && dep.delay_minutes > 0));
    const displayLine = dep.line || dep.operator || 'KM';
    const lineClass = getLineBadgeClass(dep.operator, displayLine);

    const targetTime = dep.estimated_time || dep.scheduled_time;
    const countdownBadge = getCountdownBadge(targetTime, isLate, dep.delay_minutes);
    const tier = getDelayTierInfo(dep.delay_minutes);
    const platText = dep.platform ? dep.platform.replace(/peron\s*/i, 'P') : '';
    const trackText = dep.track ? dep.track.replace(/tor\s*/i, 'T') : '';
    const platTrackText = [platText, trackText].filter(Boolean).join('/');
    const platTrackTitle = [dep.platform, dep.track].filter(Boolean).join(', ');

    return `
      <div class="sip-departure-strip fav-mini-row" role="button" tabindex="0">
        <div class="sip-time-cell">
          <span class="sip-time-plan ${isLate && dep.estimated_time && dep.estimated_time !== dep.scheduled_time ? 'is-struck' : ''}">${escapeHtml(dep.scheduled_time)}</span>
          ${(isLate && dep.estimated_time && dep.estimated_time !== dep.scheduled_time) ? `<span class="sip-time-est">${escapeHtml(dep.estimated_time)}</span>` : ''}
        </div>
        <span class="sip-line-plate line-badge ${lineClass}">${escapeHtml(displayLine)}</span>
        <div class="sip-dir-cell">
          <span class="sip-dir-name">${escapeHtml(dep.direction || 'Kierunek nieznany')}</span>
          ${platTrackText ? `<span class="sip-mini-plat" title="${escapeHtml(platTrackTitle)}">${escapeHtml(platTrackText)}</span>` : ''}
        </div>
        <div class="sip-status-cell">
          ${countdownBadge}
          ${isLate && dep.delay_minutes > 0
            ? `<span class="delay-tag late ${tier.cls}">${escapeHtml(tier.label)}</span>`
            : `<span class="delay-tag on-time ${tier.cls}">Planowo</span>`
          }
        </div>
      </div>
    `;
  }).join('');

  rowsContainer.querySelectorAll('.fav-mini-row').forEach(rowEl => {
    rowEl.addEventListener('click', async () => {
      state.lineContextStation = null;
      state.currentStation = { name: stationName, id: stationId || stationName };
      if (elements.currentStationName) elements.currentStationName.textContent = stationName;
      switchView('station');
      await setStation(stationName, stationId);
    });
  });
}

async function fetchStationMiniBoard(stName, stId, rowsContainer, token) {
  const cacheKey = stName.toLowerCase();
  const cached = homeFavBoardCache.get(cacheKey);
  const nowTs = Date.now();
  if (cached && (nowTs - cached.ts) < 45000) {
    if (token === homeFavRenderToken) {
      renderMiniBoardRows(rowsContainer, cached.departures, stName, cached.id || stId);
    }
    return;
  }

  try {
    const resolvedId = await resolveStationIdForMiniBoard(stName, stId);
    const url = `/api/departures?id=${encodeURIComponent(resolvedId)}&name=${encodeURIComponent(stName)}&operator_filter=all`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    let deps = data.departures || [];
    const hasUpcoming = getUpcomingKmSkmDepartures(deps).length > 0;
    if (!hasUpcoming && cached && (Date.now() - cached.ts) < 300000 && getUpcomingKmSkmDepartures(cached.departures).length > 0) {
      deps = cached.departures;
    } else {
      homeFavBoardCache.set(cacheKey, { ts: Date.now(), departures: deps, id: resolvedId });
    }
    if (token === homeFavRenderToken) {
      renderMiniBoardRows(rowsContainer, deps, stName, resolvedId);
    }
  } catch (err) {
    if (cached && (Date.now() - cached.ts) < 300000 && getUpcomingKmSkmDepartures(cached.departures).length > 0) {
      if (token === homeFavRenderToken) {
        renderMiniBoardRows(rowsContainer, cached.departures, stName, cached.id || stId);
      }
      return;
    }
    if (token === homeFavRenderToken) {
      rowsContainer.innerHTML = `<div class="fav-mini-empty">Nie udało się pobrać odjazdów na żywo. Kliknij nazwę stacji, aby spróbować ponownie.</div>`;
    }
  }
}

function renderHomeFavorites() {
  if (!elements.homeFavoritesSection || !elements.homeFavoritesList) return;

  homeFavRenderToken++;
  const currentToken = homeFavRenderToken;
  elements.homeFavoritesSection.style.display = 'block';
  elements.homeFavoritesList.innerHTML = '';

  const stations = state.favorites.stations || [];
  const routes = state.favorites.routes || [];

  if (stations.length === 0 && routes.length === 0) {
    // Brak ulubionych -> zachęta przypięcia pierwszej stacji bezpośrednio na górze
    const emptyWrap = document.createElement('div');
    emptyWrap.className = 'fav-onboarding-strip';
    emptyWrap.innerHTML = `
      <p class="fav-onboarding-text">Przypnij swoją codzienną stację, aby widzieć najbliższe odjazdy od razu po otwarciu aplikacji:</p>
      <div class="fav-onboarding-chips">
        <button type="button" class="fav-quick-pin-btn" data-st="Warszawa Śródmieście" data-id="5100069">+ Warszawa Śródmieście</button>
        <button type="button" class="fav-quick-pin-btn" data-st="Warszawa Zachodnia" data-id="5100067">+ Warszawa Zachodnia</button>
        <button type="button" class="fav-quick-pin-btn" data-st="Warszawa Centralna" data-id="5100065">+ Warszawa Centralna</button>
        <button type="button" class="fav-quick-pin-btn fav-quick-pin-more" id="favQuickSearchBtn">Inna stacja...</button>
      </div>
    `;
    emptyWrap.querySelectorAll('.fav-quick-pin-btn[data-st]').forEach(btn => {
      btn.addEventListener('click', () => {
        toggleFavoriteStation(btn.dataset.st, btn.dataset.id);
        renderHomeFavorites();
      });
    });
    const moreBtn = emptyWrap.querySelector('#favQuickSearchBtn');
    if (moreBtn) {
      moreBtn.addEventListener('click', () => openFavoritesModal());
    }
    elements.homeFavoritesList.appendChild(emptyWrap);
    return;
  }

  // Renderuj ulubione stacje jako żywe MINI-TABLICE (max 3 równolegle dla szybkości)
  if (stations.length > 0) {
    const boardsWrap = document.createElement('div');
    boardsWrap.className = 'fav-mini-boards-grid';

    stations.slice(0, 3).forEach((st) => {
      const board = document.createElement('div');
      board.className = 'fav-mini-board';
      board.innerHTML = `
        <button type="button" class="fav-mini-board-header" title="Otwórz pełną tablicę stacji ${escapeHtml(st.name)}">
          <span class="fav-mini-station-name">${escapeHtml(st.name)}</span>
          <span class="fav-mini-open-link">Pełna tablica ➔</span>
        </button>
        <div class="fav-mini-board-rows">
          <div class="fav-mini-skeleton"></div>
          <div class="fav-mini-skeleton"></div>
        </div>
      `;

      const headerBtn = board.querySelector('.fav-mini-board-header');
      headerBtn.addEventListener('click', async () => {
        state.lineContextStation = null;
        state.currentStation = { name: st.name, id: st.id || st.name };
        if (elements.currentStationName) elements.currentStationName.textContent = st.name;
        switchView('station');
        await setStation(st.name, st.id);
      });

      const rowsContainer = board.querySelector('.fav-mini-board-rows');
      boardsWrap.appendChild(board);
      fetchStationMiniBoard(st.name, st.id, rowsContainer, currentToken);
    });

    elements.homeFavoritesList.appendChild(boardsWrap);

    if (stations.length > 3) {
      const restWrap = document.createElement('div');
      restWrap.className = 'home-favs-extra-row';
      stations.slice(3).forEach(st => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = 'home-fav-pill';
        pill.textContent = st.name;
        pill.addEventListener('click', async () => {
          state.lineContextStation = null;
          state.currentStation = { name: st.name, id: st.id || st.name };
          if (elements.currentStationName) elements.currentStationName.textContent = st.name;
          switchView('station');
          await setStation(st.name, st.id);
        });
        restWrap.appendChild(pill);
      });
      elements.homeFavoritesList.appendChild(restWrap);
    }
  }

  // Renderuj ulubione relacje A -> B poniżej mini-tablic
  if (routes.length > 0) {
    const routesRow = document.createElement('div');
    routesRow.className = 'home-fav-routes-strip';
    routes.forEach((rt) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'home-fav-route-link';
      pill.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <circle cx="5" cy="17" r="3"/><circle cx="19" cy="7" r="3"/><path d="M8 17h3a3 3 0 0 0 3-3v-4a3 3 0 0 1 3-3h-1"/>
        </svg>
        <span>${escapeHtml(rt.from)} ➔ ${escapeHtml(rt.to)}</span>
      `;
      pill.addEventListener('click', () => {
        if (elements.routeFromInput) elements.routeFromInput.value = rt.from;
        if (elements.routeToInput) elements.routeToInput.value = rt.to;
        state.routeFrom.name = rt.from;
        state.routeTo.name = rt.to;
        switchView('route');
        fetchRouteConnections();
      });
      routesRow.appendChild(pill);
    });
    elements.homeFavoritesList.appendChild(routesRow);
  }
}

function renderFavoritesModal() {
  if (!elements.favModalStationsList || !elements.favModalRoutesList) return;

  const stations = state.favorites.stations || [];
  const routes = state.favorites.routes || [];

  if (elements.favModalStationCount) elements.favModalStationCount.textContent = stations.length;
  if (elements.favModalRouteCount) elements.favModalRouteCount.textContent = routes.length;

  const stSection = elements.favModalStationsList ? elements.favModalStationsList.closest('.fav-modal-section') : null;
  const rtSection = elements.favModalRoutesList ? elements.favModalRoutesList.closest('.fav-modal-section') : null;

  if (stSection) stSection.style.display = stations.length > 0 ? 'block' : 'none';
  if (rtSection) rtSection.style.display = routes.length > 0 ? 'block' : 'none';

  if (elements.favModalEmptyState) {
    elements.favModalEmptyState.style.display = (stations.length === 0 && routes.length === 0) ? 'block' : 'none';
  }

  // Stations List
  elements.favModalStationsList.innerHTML = '';
  stations.forEach(st => {
    const item = document.createElement('div');
    item.className = 'fav-modal-item';
    item.setAttribute('role', 'button');
    item.setAttribute('tabindex', '0');
    item.title = `Przejdź do rozkładu stacji ${escapeHtml(st.name)}`;
    item.innerHTML = `
      <div class="fav-modal-info">
        <span class="fav-modal-icon"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span>
        <span class="fav-modal-name">${escapeHtml(st.name)}</span>
      </div>
      <div class="fav-modal-actions">
        <button type="button" class="btn-fav-open" title="Otwórz rozkład jazdy">Rozkład ➔</button>
        <button type="button" class="btn-fav-remove" title="Usuń z ulubionych" aria-label="Usuń z ulubionych">✕</button>
      </div>
    `;

    const openStation = async (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      closeFavoritesModal();
      state.lineContextStation = null;
      state.currentStation = { name: st.name, id: st.id || st.name };
      if (elements.currentStationName) elements.currentStationName.textContent = st.name;
      switchView('station');
      await setStation(st.name, st.id);
    };

    // Clicking anywhere on the row navigates to the station timetable
    item.addEventListener('click', (e) => {
      if (e.target.closest('.btn-fav-remove')) return;
      openStation(e);
    });

    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('.btn-fav-remove')) return;
        openStation(e);
      }
    });

    const removeBtn = item.querySelector('.btn-fav-remove');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        toggleFavoriteStation(st.name, st.id);
      });
    }

    elements.favModalStationsList.appendChild(item);
  });

  // Routes List
  elements.favModalRoutesList.innerHTML = '';
  routes.forEach(rt => {
    const item = document.createElement('div');
    item.className = 'fav-modal-item';
    item.setAttribute('role', 'button');
    item.setAttribute('tabindex', '0');
    item.title = `Wyszukaj połączenia ${escapeHtml(rt.from)} ➔ ${escapeHtml(rt.to)}`;
    item.innerHTML = `
      <div class="fav-modal-info">
        <span class="fav-modal-icon"><svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg></span>
        <span class="fav-modal-name">${escapeHtml(rt.from)} ➔ ${escapeHtml(rt.to)}</span>
      </div>
      <div class="fav-modal-actions">
        <button type="button" class="btn-fav-open" title="Wyszukaj trasę">Połączenia ➔</button>
        <button type="button" class="btn-fav-remove" title="Usuń z ulubionych" aria-label="Usuń z ulubionych">✕</button>
      </div>
    `;

    const openRoute = (e) => {
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
      closeFavoritesModal();
      if (elements.routeFromInput) elements.routeFromInput.value = rt.from;
      if (elements.routeToInput) elements.routeToInput.value = rt.to;
      state.routeFrom.name = rt.from;
      state.routeTo.name = rt.to;
      switchView('route');
      fetchRouteConnections();
    };

    item.addEventListener('click', (e) => {
      if (e.target.closest('.btn-fav-remove')) return;
      openRoute(e);
    });

    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        if (e.target.closest('.btn-fav-remove')) return;
        openRoute(e);
      }
    });

    const removeBtn = item.querySelector('.btn-fav-remove');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        toggleFavoriteRoute(rt.from, rt.to);
      });
    }

    elements.favModalRoutesList.appendChild(item);
  });
}

function openFavoritesModal() {
  renderFavoritesModal();
  if (elements.favModalStationSearch) {
    elements.favModalStationSearch.value = '';
  }
  if (elements.favModalClearSearch) {
    elements.favModalClearSearch.style.display = 'none';
  }
  if (elements.favModalSearchResults) {
    elements.favModalSearchResults.style.display = 'none';
    elements.favModalSearchResults.innerHTML = '';
  }
  if (elements.favoritesModal) {
    navHistory.pushModal('favorites');
    elements.favoritesModal.classList.add('open');
    elements.favoritesModal.classList.add('active');
  }
  document.body.style.overflow = 'hidden';
}

function closeFavoritesModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.favoritesModal) {
    elements.favoritesModal.classList.remove('open');
    elements.favoritesModal.classList.remove('active');
  }
  if (!isAnyModalOpen()) document.body.style.overflow = '';
}

function syncPrimaryNavState(viewName) {
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    const isActive = btn.dataset.navView === viewName;
    btn.classList.toggle('is-active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });
}

// 2. View Switcher (Home Choice vs Station View vs Route View)
function switchView(viewName, pushHistory = true) {
  if (pushHistory && viewName !== state.activeView) {
    navHistory.pushView(viewName, state.currentStation?.name);
  }
  state.activeView = viewName;
  localStorage.setItem('kolej_active_view', viewName);
  syncPrimaryNavState(viewName);

  if (elements.homeChoiceView) elements.homeChoiceView.style.display = 'none';
  if (elements.stationView) elements.stationView.style.display = 'none';
  if (elements.routeView) elements.routeView.style.display = 'none';
  if (elements.linesView) elements.linesView.style.display = 'none';

  if (viewName === 'home') {
    if (elements.homeChoiceView) elements.homeChoiceView.style.display = 'flex';
    if (elements.disruptionCard) elements.disruptionCard.style.display = 'none';
    renderHomeFavorites();
    startAutoRefresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (viewName === 'station') {
    if (elements.stationView) elements.stationView.style.display = 'block';
    if (elements.disruptionCard) {
      elements.disruptionCard.style.display = (state.disruptions && state.disruptions.length > 0) ? 'block' : 'none';
    }
    // Context banner when coming from line stations timeline
    if (elements.stationLineContextBanner) {
      if (state.lineContextStation) {
        elements.stationLineContextBanner.style.display = 'flex';
        if (elements.stationBackToLineText) {
          elements.stationBackToLineText.textContent = `« Wróć do stacji linii ${state.lineContextStation.lineId} (${state.lineContextStation.dirName})`;
        }
      } else {
        elements.stationLineContextBanner.style.display = 'none';
      }
    }
    updateStationPills();
    updateFavButtonsState();
    fetchDepartures();
    startAutoRefresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (viewName === 'route') {
    if (elements.routeView) elements.routeView.style.display = 'block';
    if (elements.disruptionCard) {
      elements.disruptionCard.style.display = (state.disruptions && state.disruptions.length > 0) ? 'block' : 'none';
    }
    clearInterval(state.refreshTimer);
    if (elements.refreshBar) elements.refreshBar.style.width = '100%';
    updateFavButtonsState();
    // If both stations are pre-filled, automatically load connections
    if (elements.routeFromInput && elements.routeFromInput.value.trim() && elements.routeToInput && elements.routeToInput.value.trim()) {
      if (!state.connections || state.connections.length === 0) {
        fetchRouteConnections();
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (viewName === 'lines') {
    if (elements.linesView) elements.linesView.style.display = 'block';
    if (elements.disruptionCard) elements.disruptionCard.style.display = 'none';
    clearInterval(state.refreshTimer);
    if (elements.refreshBar) elements.refreshBar.style.width = '100%';
    renderLinesListStep();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

// 3. Route Search (Stacja A do Stacji B)
async function fetchRouteConnections() {
  const fromVal = elements.routeFromInput ? elements.routeFromInput.value.trim() : '';
  const toVal = elements.routeToInput ? elements.routeToInput.value.trim() : '';

  if (!fromVal || !toVal) {
    alert('Podaj stację początkową (A) oraz stację docelową (B).');
    return;
  }

  renderRouteSkeleton();

  if (elements.routeResultsHeader) elements.routeResultsHeader.style.display = 'flex';
  if (elements.routeResultsTitle) elements.routeResultsTitle.textContent = `${fromVal} ➔ ${toVal}`;
  if (elements.routeResultsCount) elements.routeResultsCount.textContent = 'Szukanie...';

  try {
    const { timeParam, dateParam } = getScheduleQueryParams();
    const fromIdParam = state.routeFrom.name === fromVal ? state.routeFrom.id : '';
    const toIdParam = state.routeTo.name === toVal ? state.routeTo.id : '';

    const url = `/api/connections?from_name=${encodeURIComponent(fromVal)}&to_name=${encodeURIComponent(toVal)}&from_id=${encodeURIComponent(fromIdParam)}&to_id=${encodeURIComponent(toIdParam)}&time=${timeParam}&date=${dateParam}`;

    const res = await fetch(url);
    if (!res.ok) throw new Error('Błąd pobierania połączeń');

    const data = await res.json();
    state.connections = data.connections || [];
    renderRouteConnections(state.connections, fromVal, toVal, data);

    if (elements.routeMapAllBtn) {
      elements.routeMapAllBtn.style.display = 'inline-flex';
      elements.routeMapAllBtn.href = getMapRouteUrl(fromVal, toVal);
      elements.routeMapAllBtn.title = 'Pokaż trasę na OpenStreetMap';
    }
    updateFavButtonsState();
  } catch (err) {
    console.error('Route connections error:', err);
    if (elements.routeResultsCount) elements.routeResultsCount.textContent = 'Błąd';
    if (elements.routeResultsList) {
      elements.routeResultsList.innerHTML = `
        <div class="state-container">
          <div class="state-title" style="color: var(--status-delayed)">Nie udało się pobrać połączeń</div>
          <div class="state-desc">Sprawdź czy nazwy stacji są poprawne lub spróbuj ponownie za chwilę.</div>
        </div>
      `;
    }
  }
}

function renderRouteSkeleton() {
  if (!elements.routeResultsList) return;
  elements.routeResultsList.innerHTML = `
    <div class="skeleton" style="height: 130px; border-radius: 14px;"></div>
    <div class="skeleton" style="height: 130px; border-radius: 14px;"></div>
    <div class="skeleton" style="height: 130px; border-radius: 14px;"></div>
  `;
}

function renderRouteConnections(connections, fromName, toName, routeData) {
  if (!elements.routeResultsList) return;

  const dataObj = routeData || {};
  const isTransferRoute = Boolean(dataObj.is_transfer || (connections && connections[0] && connections[0].is_transfer));
  const twinSuggestions = dataObj.twin_suggestions || [];

  // Strictly KM & SKM
  const kmSkmOnly = (connections || []).filter(conn => conn.operator === 'SKM' || conn.operator === 'KM' || conn.is_transfer);

  // Twin suggestions banner HTML helper
  const getTwinBannerHtml = () => {
    if (!twinSuggestions || twinSuggestions.length === 0) return '';
    return twinSuggestions.map(sug => `
      <div class="twin-suggestion-banner">
        <div class="twin-suggestion-content">
          <span class="twin-suggestion-icon">ℹ</span>
          <span class="twin-suggestion-text">${sug.label}</span>
        </div>
        <button type="button" class="btn-twin-swap" data-target-station="${sug.station}" data-swap-type="${sug.type}">
          Szukaj z ${sug.station} ➔
        </button>
      </div>
    `).join('');
  };

  if (!kmSkmOnly || kmSkmOnly.length === 0) {
    if (elements.routeResultsCount) elements.routeResultsCount.textContent = '0 połączeń';
    elements.routeResultsList.innerHTML = `
      ${getTwinBannerHtml()}
      <div class="state-container">
        <svg class="state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <div class="state-title">Brak bezpośrednich pociągów</div>
        <div class="state-desc">Nie znaleziono połączeń kolejowych na trasie ${fromName} ➔ ${toName}.</div>
      </div>
    `;
    attachTwinButtons();
    return;
  }

  const countLabel = isTransferRoute ? `${kmSkmOnly.length} połączeń (1 przesiadka)` : `${kmSkmOnly.length} połączeń`;
  if (elements.routeResultsCount) elements.routeResultsCount.textContent = countLabel;
  elements.routeResultsList.innerHTML = getTwinBannerHtml();
  attachTwinButtons();

  kmSkmOnly.forEach((conn) => {
    const card = document.createElement('div');
    card.className = 'conn-card';

    // Carrier badge styling
    const displayLine = conn.line || conn.operator || 'POCIĄG';
    const badgeClass = getLineBadgeClass(conn.operator, displayLine);

    const isLate = Boolean(conn.is_late || (conn.delay_minutes && conn.delay_minutes > 0));
    const futureDate = getActiveFutureScheduleDate();
    const countdownStr = getMinutesUntil(conn.estimated_departure_time || conn.departure_time, isLate, futureDate);

    let delayHtml = '';
    if (countdownStr === 'odjechał') {
      delayHtml = `<span class="delay-tag departed">Odjechał</span>`;
    } else if (isLate && conn.delay_minutes > 0) {
      delayHtml = `<span class="delay-tag late">+${conn.delay_minutes} min</span>`;
    } else {
      delayHtml = `<span class="delay-tag on-time">O czasie</span>`;
    }

    const countdownBadge = getCountdownBadge(conn.estimated_departure_time || conn.departure_time, isLate, conn.delay_minutes, futureDate);
    const taborLabel = (!conn.is_transfer && conn.train_number) ? `nr ${conn.train_number}` : '';
    const intermediateStops = (conn.stops && conn.stops.length > 2) ? conn.stops.slice(1, -1) : [];

    card.innerHTML = `
      <div class="conn-card-top">
        <div class="conn-badge-wrap">
          <span class="line-badge ${badgeClass}">${displayLine}</span>
          <span class="train-carrier-badge">${conn.operator}</span>
          ${taborLabel ? `<span class="train-number-text">${taborLabel}</span>` : ''}
          ${conn.is_transfer ? `<span class="transfer-pill-tag">1 przesiadka</span>` : ''}
        </div>
        ${delayHtml}
      </div>

      ${conn.is_transfer ? `
        <div class="conn-transfer-alert-box">
          <span>Przesiadka: <strong>${conn.transfer_station}</strong> • Czas na przesiadkę: <strong>${conn.transfer_wait_min} min</strong></span>
        </div>
      ` : ''}

      <div class="conn-timeline">
        <div class="conn-point from">
          <div class="conn-time">${conn.departure_time}</div>
          <div class="conn-station-name" title="${conn.from_station}">${conn.from_station}</div>
          ${conn.departure_platform ? `<div class="conn-platform-tag">${conn.departure_platform}</div>` : ''}
        </div>

        <div class="conn-middle">
          <span class="conn-duration-chip">${conn.duration || '--'}</span>
          <div class="conn-arrow-line ${intermediateStops.length > 0 ? 'mobile-only-arrow' : ''}">
            <svg width="60" height="12" viewBox="0 0 60 12" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="0" y1="6" x2="52" y2="6"/>
              <polyline points="46 1 52 6 46 11"/>
            </svg>
          </div>

          ${intermediateStops.length > 0 ? `
            <div class="conn-inline-stops">
              <div class="conn-inline-track-wrap">
                <div class="conn-inline-track-line"></div>
                <div class="conn-inline-stops-list">
                  ${intermediateStops.map((s) => `
                    <div class="conn-inline-stop" data-station="${s.name}" title="${s.name}${s.time ? ' – odjazd ' + s.time : ''}${s.platform ? ' (' + s.platform + ')' : ''} – kliknij, aby otworzyć rozkład stacji">
                      <div class="conn-inline-stop-dot"></div>
                      <div class="conn-inline-stop-time">${s.time || ''}</div>
                      <div class="conn-inline-stop-name">${s.name}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="conn-point to">
          <div class="conn-time">${conn.arrival_time}</div>
          <div class="conn-station-name" title="${conn.to_station}">${conn.to_station}</div>
          ${conn.arrival_platform ? `<div class="conn-platform-tag">${conn.arrival_platform}</div>` : ''}
        </div>
      </div>

      <div class="conn-card-bottom">
        <span style="color: var(--text-muted); font-weight: 500;">Status odjazdu:</span>
        <div>${countdownBadge}</div>
      </div>

      <div class="conn-actions-bar">
        ${conn.is_transfer && conn.legs && conn.legs.length === 2 ? `
          <button type="button" class="conn-action-pill toggle-stops-btn" title="Pokaż szczegóły przesiadki i stacji obu pociągów">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <circle cx="4" cy="6" r="1.5"/>
              <circle cx="4" cy="12" r="1.5"/>
              <circle cx="4" cy="18" r="1.5"/>
            </svg>
            <span>Szczegóły trasy i przesiadki</span>
            <span class="arrow-indicator">▾</span>
          </button>
        ` : (conn.stops && conn.stops.length > 0 ? `
          <button type="button" class="conn-action-pill toggle-stops-btn" title="Pokaż stacje pośrednie w pionowym widoku listy">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <circle cx="4" cy="6" r="1.5"/>
              <circle cx="4" cy="12" r="1.5"/>
              <circle cx="4" cy="18" r="1.5"/>
            </svg>
            <span>Stacje pośrednie (${intermediateStops.length > 0 ? intermediateStops.length : conn.stops.length})</span>
            <span class="arrow-indicator">▾</span>
          </button>
        ` : '')}
        <a href="${getMapRouteUrl(conn.from_station, conn.to_station)}" target="_blank" rel="noopener noreferrer" class="conn-action-pill map-pill" title="Pokaż trasę na mapie (OpenStreetMap)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
            <line x1="8" y1="2" x2="8" y2="18"></line>
            <line x1="16" y1="6" x2="16" y2="22"></line>
          </svg>
          <span>Mapa</span>
        </a>
        <button type="button" class="conn-action-pill share-pill" title="Udostępnij trasę lub skopiuj do schowka">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="18" cy="5" r="3"></circle>
            <circle cx="6" cy="12" r="3"></circle>
            <circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span class="share-btn-text">Udostępnij</span>
        </button>
      </div>

      <div class="conn-stops-drawer" style="display: none;">
        ${conn.is_transfer && conn.legs && conn.legs.length === 2 ? `
          <div class="conn-legs-box">
            <div class="conn-leg-card">
              <div class="conn-leg-header">
                <span>1. ${conn.legs[0].line} (${conn.legs[0].carrier})</span>
                <span>${conn.legs[0].departure_time} ➔ ${conn.legs[0].arrival_time}</span>
              </div>
              <div class="conn-leg-details">
                <span>${conn.legs[0].from_station} (${conn.legs[0].departure_platform || 'brak peronu'}) ➔ ${conn.legs[0].to_station} (${conn.legs[0].arrival_platform || 'brak peronu'})</span>
              </div>
            </div>
            <div class="conn-transfer-divider">
              <span>Przesiadka: stacja ${conn.transfer_station} (${conn.transfer_wait_min} min na przesiadkę)</span>
            </div>
            <div class="conn-leg-card">
              <div class="conn-leg-header">
                <span>2. ${conn.legs[1].line} (${conn.legs[1].carrier})</span>
                <span>${conn.legs[1].departure_time} ➔ ${conn.legs[1].arrival_time}</span>
              </div>
              <div class="conn-leg-details">
                <span>${conn.legs[1].from_station} (${conn.legs[1].departure_platform || 'brak peronu'}) ➔ ${conn.legs[1].to_station} (${conn.legs[1].arrival_platform || 'brak peronu'})</span>
              </div>
            </div>
          </div>
        ` : ''}

        <div class="stops-timeline" style="margin-top: 10px;">
          ${(conn.stops || []).map((s, idx) => `
            <div class="stop-item ${idx === 0 ? 'first' : ''} ${idx === (conn.stops.length - 1) ? 'last' : ''}">
              <div class="stop-dot"></div>
              <div class="stop-name">${s.name}</div>
              <div class="stop-time">${s.time || '--'}</div>
              ${s.platform ? `<div class="stop-platform">${s.platform}</div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;

    // Click handler for inline stops on desktop
    card.querySelectorAll('.conn-inline-stop').forEach((stopEl) => {
      stopEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const stName = stopEl.dataset.station;
        if (stName) {
          setStation(stName);
        }
      });
    });

    const toggleBtn = card.querySelector('.toggle-stops-btn');
    const drawer = card.querySelector('.conn-stops-drawer');
    if (toggleBtn && drawer) {
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = drawer.style.display !== 'none';
        drawer.style.display = isOpen ? 'none' : 'block';
        const arr = toggleBtn.querySelector('.arrow-indicator');
        if (arr) arr.textContent = isOpen ? '▾' : '▴';
      });
    }

    const mapBtn = card.querySelector('.map-pill');
    if (mapBtn) {
      mapBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openInAppMapModal(conn.stops, `${conn.carrier || 'Pociąg'} ${conn.line || ''}: ${conn.from_station} ➔ ${conn.to_station}`, {
          operator: conn.operator,
          line: conn.line,
          delay: conn.delay_minutes,
          from: conn.from_station,
          to: conn.to_station,
          carrier: conn.carrier,
          details_link: conn.details_link,
          fullStops: conn.fullStops || null
        });
      });
    }

    const shareBtn = card.querySelector('.share-pill');
    if (shareBtn) {
      shareBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await shareConnectionRoute(conn, shareBtn);
      });
    }

    elements.routeResultsList.appendChild(card);
  });

  function attachTwinButtons() {
    if (!elements.routeResultsList) return;
    elements.routeResultsList.querySelectorAll('.btn-twin-swap').forEach(btn => {
      btn.addEventListener('click', () => {
        const swapSt = btn.dataset.targetStation;
        const swapType = btn.dataset.swapType;
        if (swapType === 'origin' && elements.routeFromInput) {
          elements.routeFromInput.value = swapSt;
          state.routeFrom.name = swapSt;
          fetchRouteConnections();
        } else if (swapType === 'destination' && elements.routeToInput) {
          elements.routeToInput.value = swapSt;
          state.routeTo.name = swapSt;
          fetchRouteConnections();
        }
      });
    });
  }
}

// Helper: Polish grammar for intermediate stations count
function formatIntermediateStationsPhrase(count) {
  if (count === 0) return 'po drodze nie mam stacji pośrednich';
  if (count === 1) return 'po drodze mam 1 stację';
  const rem10 = count % 10;
  const rem100 = count % 100;
  if (rem10 >= 2 && rem10 <= 4 && (rem100 < 12 || rem100 > 14)) {
    return `po drodze mam ${count} stacje`;
  }
  return `po drodze mam ${count} stacji`;
}

// Helper: Share connection route (System Web Share API + Clipboard Copy fallback)
async function shareConnectionRoute(conn, buttonEl) {
  const intermediateCount = (conn.stops && conn.stops.length > 2) ? (conn.stops.length - 2) : 0;
  const stopsPhrase = formatIntermediateStationsPhrase(intermediateCount);
  const transferLine = conn.is_transfer && conn.transfer_station ? `\nPrzesiadka: ${conn.transfer_station} (${conn.transfer_wait_min || 0} min)` : '';
  const shareText = `Startuję ze stacji ${conn.from_station}${transferLine}\nTrasa: ${stopsPhrase}\nO ${conn.arrival_time} wysiadam na stacji ${conn.to_station}`;

  // 1. Zawsze kopiuj do schowka
  let copied = false;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      copied = true;
    } catch (e) {
      // Błąd dostępu do schowka ignorowany, przechodzimy do fallbacku
    }
  }
  if (!copied) {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = shareText;
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      copied = true;
    } catch (e) {}
  }

  // Chwilowa wizualna zmiana stanu przycisku
  if (buttonEl) {
    buttonEl.classList.add('copied');
    const label = buttonEl.querySelector('.share-btn-text');
    const originalText = label ? label.textContent : '';
    if (label) label.textContent = 'Skopiowano!';
    setTimeout(() => {
      buttonEl.classList.remove('copied');
      if (label) label.textContent = originalText || 'Udostępnij';
    }, 2000);
  }

  // 2. Jeśli przeglądarka wspiera, wywołaj natywne menu systemowe udostępniania
  if (navigator.share) {
    try {
      await navigator.share({
        title: `Trasa: ${conn.from_station} ➔ ${conn.to_station}`,
        text: shareText
      });
      showToast('Udostępniono trasę!');
      return;
    } catch (err) {
      if (err.name === 'AbortError') {
        showToast('Skopiowano trasę do schowka!');
        return;
      }
    }
  }

  // 3. Fallback powiadomienia Toast
  showToast('Skopiowano trasę do schowka!');
}

// 4. Departures Board (Rozkład danej stacji)
function parseTimeToMinutes(timeStr) {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(':');
  if (parts.length !== 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function getPolandDateStr(offsetDays = 0) {
  const d = getPolandNow();
  if (offsetDays !== 0) d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getActiveFutureScheduleDate() {
  if (!state.scheduleFilter || state.scheduleFilter.mode === 'now' || !state.scheduleFilter.date) return null;
  const todayStr = getPolandDateStr(0);
  return state.scheduleFilter.date !== todayStr ? state.scheduleFilter.date : null;
}

function getScheduleQueryParams() {
  const isCustomTime = state.scheduleFilter && state.scheduleFilter.mode !== 'now' && state.scheduleFilter.date && state.scheduleFilter.time;
  if (isCustomTime) {
    const timeParam = state.scheduleFilter.time;
    const [yyyy, mm, dd] = state.scheduleFilter.date.split('-');
    const [hh, min] = state.scheduleFilter.time.split(':');
    return {
      timeParam,
      dateParam: `${dd}${mm}${yyyy}${hh}${min}`
    };
  }
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const mo = String(now.getMonth() + 1).padStart(2, '0');
  const y = now.getFullYear();
  return {
    timeParam: `${h}:${m}`,
    dateParam: `${d}${mo}${y}${h}${m}`
  };
}

function getMinutesUntil(timeStr, isLate = false, scheduledDate = null) {
  if (scheduledDate) return 'planowo';
  const trainTotalMin = parseTimeToMinutes(timeStr);
  if (trainTotalMin === null) return '--';

  const now = new Date();
  const currentTotalMin = now.getHours() * 60 + now.getMinutes();

  let diff = trainTotalMin - currentTotalMin;

  // Handle genuine midnight rollover (e.g. now 23:40 and train 00:15)
  if (now.getHours() >= 21 && (trainTotalMin / 60) <= 5) {
    diff += 1440;
  } else if (now.getHours() <= 4 && (trainTotalMin / 60) >= 22) {
    diff -= 1440;
  }

  if (isLate) {
    if (diff < -15) {
      return 'odjechał';
    }
    if (diff <= 0) {
      return 'opóźniony';
    }
  } else {
    if (diff < -2) {
      return 'odjechał';
    }
    if (diff >= -2 && diff <= 1) {
      return 'teraz';
    }
  }

  if (diff < 60) {
    return `${diff} min`;
  }
  const hours = Math.floor(diff / 60);
  const mins = diff % 60;
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

function getCountdownBadge(timeStr, isLate = false, delayMinutes = 0, scheduledDate = null) {
  if (scheduledDate) {
    const tomorrowStr = getPolandDateStr(1);
    let label = scheduledDate;
    if (scheduledDate === tomorrowStr) {
      label = 'Jutro';
    } else if (scheduledDate.includes('-')) {
      const [, mm, dd] = scheduledDate.split('-');
      label = `${dd}.${mm}`;
    }
    return `<span class="countdown-badge normal-white" data-future="true">${escapeHtml(label)}</span>`;
  }
  const trainTotalMin = parseTimeToMinutes(timeStr);
  if (trainTotalMin === null) {
    return `<span class="countdown-badge normal-white">--</span>`;
  }

  const now = new Date();
  const currentTotalMin = now.getHours() * 60 + now.getMinutes();

  let diff = trainTotalMin - currentTotalMin;

  if (now.getHours() >= 21 && (trainTotalMin / 60) <= 5) {
    diff += 1440;
  } else if (now.getHours() <= 4 && (trainTotalMin / 60) >= 22) {
    diff -= 1440;
  }

  const badgeAttrs = `data-time="${timeStr}" data-is-late="${isLate ? 'true' : 'false'}" data-delay="${delayMinutes || 0}"`;

  // Delayed trains handling: show 'opóźniony' instead of 'odjazd teraz' when departure time is reached/passed
  if (isLate) {
    if (diff < -15) {
      return `<span class="countdown-badge departed" ${badgeAttrs}>odjechał</span>`;
    }
    if (diff <= 0) {
      return `<span class="countdown-badge urgent-red" ${badgeAttrs}>opóźniony</span>`;
    }
    if (diff < 2) {
      return `<span class="countdown-badge urgent-red" ${badgeAttrs}>za 1 min</span>`;
    }
    if (diff < 5) {
      return `<span class="countdown-badge warning-yellow" ${badgeAttrs}>za ${diff} min</span>`;
    }
  } else {
    // Normal / On-time trains
    if (diff < -2) {
      return `<span class="countdown-badge departed" ${badgeAttrs}>odjechał</span>`;
    }
    if (diff < 2) {
      const text = diff <= 0 ? 'odjazd teraz' : 'za 1 min';
      return `<span class="countdown-badge departing-cyan" ${badgeAttrs}>${text}</span>`;
    }
    if (diff < 5) {
      return `<span class="countdown-badge warning-yellow" ${badgeAttrs}>za ${diff} min</span>`;
    }
  }

  // >= 5 min: BIAŁY POGRUBIONY
  let timeText = '';
  if (diff < 60) {
    timeText = `za ${diff} min`;
  } else {
    const hours = Math.floor(diff / 60);
    const mins = diff % 60;
    timeText = mins === 0 ? `za ${hours}h` : `za ${hours}h ${mins}m`;
  }
  return `<span class="countdown-badge normal-white" ${badgeAttrs}>${timeText}</span>`;
}

async function fetchDepartures(isBackground = false) {
  if (elements.refreshBtn) elements.refreshBtn.classList.add('rotating');
  if (!isBackground) {
    renderSkeletonLoading();
  }

  try {
    const { timeParam, dateParam } = getScheduleQueryParams();
    const filterParam = state.operatorFilter === 'delayed' ? 'all' : state.operatorFilter;

    const url = `/api/departures?id=${encodeURIComponent(state.currentStation.id)}&name=${encodeURIComponent(state.currentStation.name)}&operator_filter=${filterParam}&time=${timeParam}&date=${dateParam}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Błąd pobierania danych');

    const data = await res.json();

    // Preserve open drawers if in background mode
    const openDrawers = [];
    if (elements.departuresList) {
      elements.departuresList.querySelectorAll('.dep-stops-drawer').forEach((d) => {
        if (d.style.display !== 'none' && d.dataset.detailsUrl) {
          openDrawers.push({
            url: d.dataset.detailsUrl,
            html: d.innerHTML,
            loaded: d.dataset.loaded
          });
        }
      });
    }

    const newDepartures = data.departures || [];
    if (isBackground && newDepartures.length === 0 && state.departures.length > 0) {
      // Bilkom background transient glitch / empty board guard: keep existing board
      console.warn('Background auto-refresh returned empty list, keeping existing departures.');
      return;
    }

    state.departures = newDepartures;
    renderDepartures(state.departures);

    // If departures contain any delayed trains, update delayed lines & disruptions banner
    if (newDepartures.some(dep => (dep.delay_minutes > 0 || dep.is_late))) {
      state.delayedLines = extractDelayedLinesFromDisruptions(state.disruptions, state.departures);
      renderDisruptions(state.disruptions);
    }

    // Restore any drawers that were open
    if (openDrawers.length > 0 && elements.departuresList) {
      openDrawers.forEach((item) => {
        const matchingDrawer = elements.departuresList.querySelector(`.dep-stops-drawer[data-details-url="${CSS.escape(item.url)}"]`);
        if (matchingDrawer) {
          matchingDrawer.style.display = 'block';
          if (item.loaded) {
            matchingDrawer.innerHTML = item.html;
            matchingDrawer.dataset.loaded = 'true';
          }
          const parentCard = matchingDrawer.closest('.departure-card');
          if (parentCard) {
            const arr = parentCard.querySelector('.arrow-indicator');
            if (arr) arr.textContent = '▴';
          }
        }
      });
    }
  } catch (err) {
    if (!isBackground) {
      renderError('Nie udało się pobrać odjazdów. Sprawdź połączenie.');
    }
  } finally {
    if (elements.refreshBtn) elements.refreshBtn.classList.remove('rotating');
  }
}


function isTrainServingFavorite(dep) {
  if (!state.favorites || !state.favorites.stations || state.favorites.stations.length === 0) return false;
  // 1. Is destination favorite?
  if (isStationFavorite(dep.direction)) return true;
  // 2. Are any cached route stops favorite?
  if (dep.cachedStops && Array.isArray(dep.cachedStops)) {
    if (dep.cachedStops.some(s => isStationFavorite(s.name || s))) return true;
  }
  return false;
}

function renderDepartures(departures) {
  if (!elements.departuresList) return;
  if (elements.currentStationName) elements.currentStationName.textContent = state.currentStation.name;

  // Strictly KM and SKM only - exclude IC, TLK, PR
  const kmSkmOnly = (departures || []).filter((dep) => dep.operator === 'SKM' || dep.operator === 'KM');

  // Update delayed trains counter & quick filter banner for current station
  const delayedKmSkm = kmSkmOnly.filter(dep => (dep.delay_minutes > 0 || dep.is_late));
  if (elements.stationFilterDelayedBtn && elements.stationDelayedCount) {
    if (delayedKmSkm.length > 0) {
      elements.stationDelayedCount.textContent = delayedKmSkm.length;
      elements.stationFilterDelayedBtn.style.display = 'inline-flex';
      elements.stationFilterDelayedBtn.classList.toggle('active', state.operatorFilter === 'delayed');
    } else {
      elements.stationFilterDelayedBtn.style.display = 'none';
      if (state.operatorFilter === 'delayed') {
        state.operatorFilter = 'all';
        if (elements.filterButtons) elements.filterButtons.forEach(b => b.classList.toggle('active', b.dataset.filter === 'all'));
      }
    }
  }

  if (elements.stationDelaysBanner) {
    if (delayedKmSkm.length > 0) {
      const maxD = Math.max(...delayedKmSkm.map(d => d.delay_minutes || 0));
      elements.stationDelaysBanner.innerHTML = `
        <div class="station-delays-banner-content" style="display: flex; align-items: center; gap: 8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2">
            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
          </svg>
          <span>Na tej stacji występują opóźnienia: <strong>${delayedKmSkm.length} ${delayedKmSkm.length === 1 ? 'pociąg' : (delayedKmSkm.length < 5 ? 'pociągi' : 'pociągów')}</strong> (maks. <strong>+${maxD} min</strong>)</span>
        </div>
        <button type="button" class="station-delays-banner-btn" id="stationFilterDelayedQuickBtn">
          ${state.operatorFilter === 'delayed' ? 'Pokaż wszystkie odjazdy' : 'Filtruj tylko opóźnione'}
        </button>
      `;
      elements.stationDelaysBanner.style.display = 'flex';
      const qBtn = elements.stationDelaysBanner.querySelector('#stationFilterDelayedQuickBtn');
      if (qBtn) {
        qBtn.onclick = () => {
          state.operatorFilter = state.operatorFilter === 'delayed' ? 'all' : 'delayed';
          if (elements.filterButtons) elements.filterButtons.forEach(b => b.classList.toggle('active', b.dataset.filter === state.operatorFilter));
          renderDepartures(state.departures);
        };
      }
    } else {
      elements.stationDelaysBanner.style.display = 'none';
    }
  }

  if (!kmSkmOnly || kmSkmOnly.length === 0) {
    elements.departuresList.innerHTML = `
      <div class="state-container">
        <svg class="state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <div class="state-title">Brak odjazdów</div>
        <div class="state-desc">Nie znaleziono pociągów dla wybranego filtra na tej stacji.</div>
      </div>
    `;
    return;
  }

  const isCustomTime = state.scheduleFilter && state.scheduleFilter.mode !== 'now';
  let listToRender;
  if (isCustomTime) {
    listToRender = kmSkmOnly;
  } else {
    // Filter out trains that departed more than 4 minutes ago
    const activeDepartures = kmSkmOnly.filter((dep) => {
      const checkTime = dep.estimated_time || dep.scheduled_time;
      const trainMin = parseTimeToMinutes(checkTime);
      if (trainMin === null) return true;
      const now = new Date();
      const curMin = now.getHours() * 60 + now.getMinutes();
      let diff = trainMin - curMin;
      if (now.getHours() >= 21 && (trainMin / 60) <= 5) diff += 1440;
      return diff >= -4;
    });
    listToRender = activeDepartures.length > 0 ? activeDepartures : kmSkmOnly;
  }

  // If operatorFilter is 'delayed', filter to only delayed trains
  if (state.operatorFilter === 'delayed') {
    listToRender = listToRender.filter(dep => (dep.delay_minutes > 0 || dep.is_late));
    if (listToRender.length === 0) {
      elements.departuresList.innerHTML = `
        <div class="state-container">
          <div class="delays-all-clear-box" style="justify-content: center; padding: 20px;">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            <span>Brak opóźnień na stacji ${escapeHtml(state.currentStation.name)} — wszystkie pociągi kursują punktualnie!</span>
          </div>
        </div>
      `;
      return;
    }
  }

  elements.departuresList.innerHTML = '';
  const frag = document.createDocumentFragment();

  listToRender.forEach((dep) => {
    const card = document.createElement('div');
    card.className = 'departure-card';

    const displayLine = dep.line || dep.operator || 'POCIĄG';
    const lineClass = getLineBadgeClass(dep.operator, displayLine);

    const isLate = Boolean(dep.is_late || (dep.delay_minutes && dep.delay_minutes > 0));
    const futureDate = getActiveFutureScheduleDate();
    const countdownStr = getMinutesUntil(dep.estimated_time || dep.scheduled_time, isLate, futureDate);
    const tier = getDelayTierInfo(dep.delay_minutes);

    let delayHtml = '';
    if (countdownStr === 'odjechał') {
      delayHtml = `<span class="delay-tag departed">Odjechał</span>`;
    } else if (isLate && dep.delay_minutes > 0) {
      delayHtml = `<span class="delay-tag late ${tier.cls}">${escapeHtml(tier.label)}</span>`;
    } else {
      delayHtml = `<span class="delay-tag on-time ${tier.cls}">Planowo</span>`;
    }

    const countdownBadge = getCountdownBadge(dep.estimated_time || dep.scheduled_time, isLate, dep.delay_minutes, futureDate);
    const taborLabel = dep.carrier || (dep.train_number ? `nr ${dep.train_number}` : '');
    const isFavTrain = isTrainServingFavorite(dep);
    const favHeartBadge = isFavTrain ? `<span class=\"train-fav-badge\" title=\"Pociąg jedzie do Twojej ulubionej stacji (${escapeHtml(dep.direction)})!\">★</span>` : '';

    let nextStopsHtml = '';
    if (Array.isArray(dep.next_stops) && dep.next_stops.length > 0) {
      const timeCls = isLate ? 'dep-next-stop-time is-delayed' : 'dep-next-stop-time';
      const itemsHtml = dep.next_stops.map(ns =>
        `<span class="dep-next-stop-item"><span class="dep-next-stop-name">${escapeHtml(ns.name)}</span> <span class="${timeCls} tabular-num">${escapeHtml(ns.time)}</span></span>`
      ).join('<span class="dep-next-stop-sep" aria-hidden="true">→</span>');
      const remHtml = dep.remaining_stops > 0
        ? `<span class="dep-next-stops-more">+${dep.remaining_stops}</span>`
        : '';
      const mobileRemCount = (dep.remaining_stops || 0) + Math.max(0, dep.next_stops.length - 1);
      const mobileRemHtml = mobileRemCount > 0
        ? `<span class="dep-next-stops-more dep-next-stops-more-mobile">+${mobileRemCount}</span>`
        : '';
      nextStopsHtml = `
        <div class="dep-next-stops" title="Najbliższe stacje na trasie">
          <span class="dep-next-stops-label dep-next-stops-label-desktop">Następne:</span>
          <span class="dep-next-stops-label dep-next-stops-label-mobile">Następna:</span>
          <span class="dep-next-stops-list">${itemsHtml}${remHtml}${mobileRemHtml}</span>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="dep-card-header">
        <div class="dep-time-col">
          <div class="scheduled-time ${isLate ? 'delayed' : ''}">
            ${dep.scheduled_time}
          </div>
          ${delayHtml}
        </div>
        <div class="dep-main-col">
          <div class="dep-carrier-wrap">
            <span class="sip-line-plate line-badge ${lineClass}">${displayLine}</span>
            ${taborLabel ? `<span class="train-number-text">${taborLabel}</span>` : ''}
            <span class="countdown-bullet">•</span>
            ${countdownBadge}
          </div>
          <div class="destination" title="Przejdź do rozkładu stacji ${escapeHtml(dep.direction)}"><span class="destination-name-link" role="button" tabindex="0">${escapeHtml(dep.direction)}</span>${favHeartBadge}</div>
        </div>
        <div class="dep-platform-col">
          ${dep.platform ? `<div class="platform-badge">${dep.platform}</div>` : '<div class="platform-badge">--</div>'}
          ${dep.track ? `<div class="track-text">${dep.track}</div>` : ''}
        </div>
      </div>

      <div class="dep-bottom-row">
        ${dep.details_link ? `
          <button type="button" class="dep-stops-btn">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="8" y1="6" x2="21" y2="6"/>
              <line x1="8" y1="12" x2="21" y2="12"/>
              <line x1="8" y1="18" x2="21" y2="18"/>
              <circle cx="4" cy="6" r="1.5"/>
              <circle cx="4" cy="12" r="1.5"/>
              <circle cx="4" cy="18" r="1.5"/>
            </svg>
            <span>Trasa i stacje</span>
            <span class="arrow-indicator">▾</span>
          </button>
        ` : ''}
        ${nextStopsHtml}
        <a href="${getMapStationUrl(state.currentStation.name, dep.direction)}" target="_blank" rel="noopener noreferrer" class="dep-map-btn" title="Pokaż trasę na mapie (OpenStreetMap)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"></polygon>
            <line x1="8" y1="2" x2="8" y2="18"></line>
            <line x1="16" y1="6" x2="16" y2="22"></line>
          </svg>
          <span>Mapa</span>
        </a>
      </div>
      <div class="dep-stops-drawer" data-details-url="${dep.details_link || ''}" style="display: none;"></div>
    `;

    // Kliknięcie w nazwę stacji docelowej przenosi do jej rozkładu jazdy
    const destLink = card.querySelector('.destination-name-link');
    if (destLink) {
      const openDestStation = async (e) => {
        e.stopPropagation();
        e.preventDefault();
        state.lineContextStation = null;
        navHistory.pushView('station', dep.direction);
        await setStation(dep.direction);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
      destLink.addEventListener('click', openDestStation);
      destLink.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openDestStation(e);
        }
      });
    }

    const depStopsBtn = card.querySelector('.dep-stops-btn');
    const depDrawer = card.querySelector('.dep-stops-drawer');
    if (depStopsBtn && depDrawer && dep.details_link) {
      depStopsBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const isOpen = depDrawer.style.display !== 'none';
        if (isOpen) {
          depDrawer.style.display = 'none';
          const arr = depStopsBtn.querySelector('.arrow-indicator');
          if (arr) arr.textContent = '▾';
          return;
        }

        depDrawer.style.display = 'block';
        const arr = depStopsBtn.querySelector('.arrow-indicator');
        if (arr) arr.textContent = '▴';

        if (!depDrawer.dataset.loaded) {
          depDrawer.innerHTML = '<div style="font-size: 0.78rem; color: var(--text-muted); padding: 8px;">Ładowanie stacji trasy...</div>';
          try {
            const res = await fetch(`/api/train-stops?url=${encodeURIComponent(dep.details_link)}`);
            const stops = await res.json();
            dep.cachedStops = stops;
            depDrawer.dataset.loaded = 'true';
            if (!stops || stops.length === 0) {
              depDrawer.innerHTML = '<div style="font-size: 0.78rem; color: var(--text-muted); padding: 6px;">Brak szczegółów trasy.</div>';
              return;
            }
            depDrawer.innerHTML = `
              <div class="stops-timeline">
                ${stops.map((s, idx) => {
                  const isCurrent = s.name.toLowerCase().includes(state.currentStation.name.toLowerCase());
                  const isStopFav = isStationFavorite(s.name);
                  return `
                    <div class="stop-item ${idx === 0 ? 'first' : ''} ${idx === (stops.length - 1) ? 'last' : ''}">
                      <div class="stop-dot"></div>
                      <div class="stop-name" style="${isCurrent ? 'color: var(--accent-cyan); font-weight: 800;' : ''}">
                        ${isCurrent
                          ? `<span>${escapeHtml(s.name)}</span>`
                          : `<span class="stop-name-link" role="button" tabindex="0" title="Przejdź do rozkładu stacji ${escapeHtml(s.name)}" data-station="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span>`
                        }
                        ${isStopFav ? `<span class=\"train-fav-badge\" title=\"Ulubiona stacja\">★</span>` : ''}
                      </div>
                      <div class="stop-time">${s.time}</div>
                      ${s.platform ? `<div class="stop-platform">${s.platform}</div>` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            `;

            // Kliknięcie w dowolną stację pośrednią na osi czasu przenosi do jej rozkładu
            depDrawer.querySelectorAll('.stop-name-link').forEach((link) => {
              const openStop = async (e) => {
                e.stopPropagation();
                e.preventDefault();
                const stName = link.dataset.station;
                if (stName) {
                  state.lineContextStation = null;
                  navHistory.pushView('station', stName);
                  await setStation(stName);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              };
              link.addEventListener('click', openStop);
              link.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openStop(e);
                }
              });
            });

            depDrawer.querySelectorAll('.stop-fav-btn').forEach((btn) => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                e.preventDefault();
                const stName = btn.dataset.station;
                if (stName) {
                  toggleFavoriteStation(stName);
                }
              });
            });
          } catch (err) {
            depDrawer.innerHTML = '<div style="font-size: 0.78rem; color: var(--status-delayed); padding: 6px;">Nie udało się pobrać stacji trasy.</div>';
          }
        }
      });
    }

    const depMapBtn = card.querySelector('.dep-map-btn');
    if (depMapBtn) {
      depMapBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        let stops = dep.cachedStops || null;
        if (!stops && dep.details_link) {
          try {
            const res = await fetch(`/api/train-stops?url=${encodeURIComponent(dep.details_link)}`);
            if (res.ok) {
              stops = await res.json();
              dep.cachedStops = stops;
            }
          } catch (err) {}
        }
        if (!stops || stops.length === 0) {
          stops = [
            { name: state.currentStation.name, time: dep.time || dep.scheduled_time, platform: dep.platform, lat: state.currentStation.lat || null, lon: state.currentStation.lon || null },
            { name: dep.direction, time: '--', platform: '', lat: null, lon: null }
          ];
        }
        openInAppMapModal(stops, `${dep.operator || 'Pociąg'} ${dep.line || ''} ➔ ${dep.direction}`, {
          operator: dep.operator,
          line: dep.line,
          delay: dep.delay_minutes,
          direction: dep.direction,
          from: state.currentStation.name,
          to: dep.direction,
          carrier: dep.carrier,
          details_link: dep.details_link,
          fullStops: stops
        });
      });
    }

    frag.appendChild(card);
  });
  elements.departuresList.appendChild(frag);
}

function renderSkeletonLoading() {
  if (!elements.departuresList) return;
  elements.departuresList.innerHTML = `
    <div class="skeleton"></div>
    <div class="skeleton"></div>
    <div class="skeleton"></div>
    <div class="skeleton"></div>
  `;
}

function renderError(message) {
  if (!elements.departuresList) return;
  elements.departuresList.innerHTML = `
    <div class="state-container">
      <div class="state-title" style="color: var(--status-delayed)">Błąd połączenia</div>
      <div class="state-desc">${message}</div>
    </div>
  `;
}

// 5. Popular Stations & Selection
async function loadPopularStations() {
  try {
    const res = await fetch('/api/popular-stations');
    const stations = await res.json();
    state.popularStationsList = stations || [];

    if (!elements.quickStationsContainer) return;
    elements.quickStationsContainer.innerHTML = '';
    stations.forEach((st) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `station-pill ${st.name === state.currentStation.name ? 'active' : ''}`;
      btn.textContent = st.short || st.name;
      btn.addEventListener('click', () => {
        setStation(st.name, st.id);
      });
      elements.quickStationsContainer.appendChild(btn);
    });
  } catch (err) {
    console.error('Failed to load popular stations:', err);
  }
}

function updateStationPills() {
  if (!elements.quickStationsContainer) return;
  const pills = elements.quickStationsContainer.querySelectorAll('.station-pill');
  pills.forEach((p) => {
    p.classList.toggle('active', p.textContent === state.currentStation.name || state.currentStation.name.includes(p.textContent));
  });
}

async function setStation(name, id) {
  if (!name) return;
  if (!id) {
    const popular = (state.popularStationsList || []).find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (popular) {
      id = popular.id;
    } else {
      try {
        const resp = await fetch(`/api/stations?q=${encodeURIComponent(name)}`);
        if (resp.ok) {
          const list = await resp.json();
          const matched = list.find((s) => s.name.toLowerCase() === name.toLowerCase()) || list[0];
          if (matched) id = matched.id;
        }
      } catch (err) {
        console.warn('Station ID lookup note:', err);
      }
    }
  }
  const finalId = id || name;
  state.currentStation = { name, id: finalId };
  localStorage.setItem('kolej_station_name', name);
  localStorage.setItem('kolej_station_id', finalId);
  if (elements.currentStationName) elements.currentStationName.textContent = name;
  if (elements.stationInput) elements.stationInput.value = '';
  closeAutocomplete(elements.autocompleteDropdown);
  updateStationPills();
  updateFavButtonsState();
  resetRefreshTimer();
  fetchDepartures();
}

// 6. Push Notifications
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function initPushSystem() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (elements.pushToggle) elements.pushToggle.disabled = true;
    showPushStatus('Twoja przeglądarka nie obsługuje powiadomień Web Push.', 'error');
    return;
  }

  try {
    const [keyRes, linesRes] = await Promise.all([
      fetch('/api/push/vapid-public-key'),
      fetch('/api/push/lines')
    ]);
    const keyData = await keyRes.json();
    state.vapidPublicKey = keyData.publicKey;
    state.availableLines = await linesRes.json();
    renderLinesList();
  } catch (err) {
    console.log('Push lines init note:', err);
  }

  if (swRegistration) {
    try {
      state.pushSubscription = await swRegistration.pushManager.getSubscription();
      if (state.pushSubscription && Notification.permission === 'granted') {
        if (elements.pushToggle) elements.pushToggle.checked = true;
        if (elements.testPushBtn) elements.testPushBtn.style.display = 'block';
        updateNotifyBadge(true);
      } else {
        if (elements.pushToggle) elements.pushToggle.checked = false;
        if (elements.testPushBtn) elements.testPushBtn.style.display = 'none';
        updateNotifyBadge(false);
      }
    } catch (e) {
      console.log('Subscription check note:', e);
    }
  }
}

function updateNotifyBadge(active) {
  if (!elements.notifyDot) return;
  if (active && state.observedLines.length > 0) {
    elements.notifyDot.style.display = 'block';
  } else {
    elements.notifyDot.style.display = 'none';
  }
}

function renderLinesList() {
  if (!elements.linesContainer) return;
  elements.linesContainer.innerHTML = '';

  state.availableLines.forEach((line) => {
    const isSelected = state.observedLines.includes(line.id);
    const item = document.createElement('div');
    item.className = `line-chip ${isSelected ? 'selected' : ''}`;

    const badgeClass = getLineBadgeClass(line.operator, line.id);

    item.innerHTML = `
      <div class="line-chip-left">
        <span class="carrier-pill ${badgeClass}">${line.id}</span>
        <span class="line-chip-label">${line.label}</span>
      </div>
      <input type="checkbox" class="line-checkbox" ${isSelected ? 'checked' : ''} data-id="${line.id}">
    `;

    const checkbox = item.querySelector('.line-checkbox');

    item.addEventListener('click', (e) => {
      if (e.target !== checkbox) {
        checkbox.checked = !checkbox.checked;
      }
      toggleLineSelection(line.id, checkbox.checked, item);
    });

    checkbox.addEventListener('change', () => {
      toggleLineSelection(line.id, checkbox.checked, item);
    });

    elements.linesContainer.appendChild(item);
  });
}

function toggleLineSelection(lineId, isChecked, chipElement) {
  if (isChecked) {
    if (!state.observedLines.includes(lineId)) {
      state.observedLines.push(lineId);
    }
    chipElement.classList.add('selected');
  } else {
    state.observedLines = state.observedLines.filter((id) => id !== lineId);
    chipElement.classList.remove('selected');
  }
}

async function requestAndSubscribePush() {
  if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'Brak obsługi Web Push w tej przeglądarce lub wymagany jest protokół HTTPS.'
    };
  }

  // Wywołaj requestPermission natychmiast przed jakimkolwiek await, aby zachować gest kliknięcia
  let perm = Notification.permission;
  if (perm === 'default') {
    try {
      perm = await Notification.requestPermission();
    } catch (err) {
      perm = Notification.permission;
    }
  }

  if (perm === 'denied') {
    return {
      ok: false,
      reason: 'denied',
      message: 'Powiadomienia są zablokowane w ustawieniach witryny przeglądarki.'
    };
  }
  if (perm !== 'granted') {
    return {
      ok: false,
      reason: 'dismissed',
      message: 'Nie udzielono zgody na powiadomienia w oknie przeglądarki.'
    };
  }

  if (!swRegistration) {
    try {
      swRegistration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 4000))
      ]);
    } catch (e) {}
  }
  if (!swRegistration) {
    return {
      ok: false,
      reason: 'sw-missing',
      message: 'Service Worker nie jest gotowy. Odśwież stronę i upewnij się, że używasz HTTPS.'
    };
  }

  if (!state.vapidPublicKey) {
    try {
      const res = await fetch('/api/push/vapid-public-key');
      if (res.ok) {
        const kd = await res.json();
        state.vapidPublicKey = kd.publicKey;
      }
    } catch (e) {}
  }
  if (!state.vapidPublicKey) {
    return {
      ok: false,
      reason: 'vapid-missing',
      message: 'Brak klucza VAPID po stronie serwera Push.'
    };
  }

  try {
    let sub = await swRegistration.pushManager.getSubscription();
    if (!sub) {
      const convertedKey = urlBase64ToUint8Array(state.vapidPublicKey);
      sub = await swRegistration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey
      });
    }
    state.pushSubscription = sub;
    await savePushToServer();
    if (elements.pushToggle) elements.pushToggle.checked = true;
    if (elements.testPushBtn) elements.testPushBtn.style.display = 'block';
    updateNotifyBadge(true);
    return { ok: true, subscription: sub };
  } catch (err) {
    console.error('Push subscription error:', err);
    return {
      ok: false,
      reason: 'subscribe-error',
      message: `Nie udało się zarejestrować kanału Push (${err && err.message ? err.message : 'błąd przeglądarki'}).`
    };
  }
}

async function sendTestPushAlert(onStatus) {
  if (!state.pushSubscription) {
    if (onStatus) onStatus('Brak aktywnej subskrypcji Push na tym urządzeniu.', 'error');
    return false;
  }
  try {
    if (onStatus) onStatus('Wysyłanie testowego alertu...', 'info');
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: state.pushSubscription })
    });
    if (res.ok) {
      if (onStatus) onStatus('Wysłano testowy alert na to urządzenie!', 'success');
      return true;
    }
    if (onStatus) onStatus('Serwer odrzucił testowy alert Push.', 'error');
    return false;
  } catch (err) {
    if (onStatus) onStatus('Błąd połączenia z serwerem.', 'error');
    return false;
  }
}

async function handlePushToggle(enable) {
  if (enable) {
    const result = await requestAndSubscribePush();
    if (!result.ok) {
      showPushStatus(result.message || 'Wymagane jest zezwolenie na powiadomienia w przeglądarce.', 'error');
      if (elements.pushToggle) elements.pushToggle.checked = false;
      return;
    }
    showPushStatus('Powiadomienia zostały włączone pomyślnie!', 'success');
  } else {
    try {
      if (state.pushSubscription) {
        const endpoint = state.pushSubscription.endpoint;
        await state.pushSubscription.unsubscribe();
        state.pushSubscription = null;
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint })
        });
      }
      if (elements.testPushBtn) elements.testPushBtn.style.display = 'none';
      showPushStatus('Powiadomienia push zostały wyłączone.', 'info');
      updateNotifyBadge(false);
    } catch (err) {
      console.log('Unsubscribe error:', err);
    }
  }
}

async function savePushToServer() {
  localStorage.setItem('kolej_observed_lines', JSON.stringify(state.observedLines));

  if (state.pushSubscription) {
    await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: state.pushSubscription,
        lines: state.observedLines
      })
    });
  }
}

function showPushStatus(message, type) {
  if (!elements.pushStatusText) return;
  elements.pushStatusText.style.display = 'block';
  elements.pushStatusText.textContent = message;
  if (type === 'error') {
    elements.pushStatusText.style.color = 'var(--status-delayed)';
    elements.pushStatusText.style.background = 'rgba(239, 68, 68, 0.1)';
  } else if (type === 'success') {
    elements.pushStatusText.style.color = 'var(--status-on-time)';
    elements.pushStatusText.style.background = 'rgba(16, 185, 129, 0.1)';
  } else {
    elements.pushStatusText.style.color = 'var(--status-warning)';
    elements.pushStatusText.style.background = 'rgba(245, 158, 11, 0.1)';
  }
}

// 7. Disruptions & Delays Modal Controller
function openDisruptionsModal(targetTab = null) {
  if (targetTab) {
    state.disruptionsActiveTab = targetTab;
  } else if (!state.disruptionsActiveTab) {
    state.disruptionsActiveTab = (state.disruptions && state.disruptions.length > 0) ? 'notices' : 'delays';
  }
  if (elements.disruptionsModalTitleText) {
    elements.disruptionsModalTitleText.textContent = state.disruptionsActiveTab === 'delays'
      ? 'Bieżące opóźnienia pociągów'
      : 'Komunikaty i utrudnienia w ruchu';
  }
  if (elements.disruptionsModalTabs) {
    elements.disruptionsModalTabs.style.display = 'none';
  }
  updateDisruptionsTabsUI();
  renderDisruptionsModalContent();
  if (elements.disruptionsModal) {
    navHistory.pushModal('disruptions');
    elements.disruptionsModal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
}

function updateDisruptionsTabsUI() {
  const isNotices = state.disruptionsActiveTab === 'notices';
  if (elements.tabBtnNotices) elements.tabBtnNotices.classList.toggle('active', isNotices);
  if (elements.tabBtnDelays) elements.tabBtnDelays.classList.toggle('active', !isNotices);
  if (elements.disruptionsNoticesTabBadge) {
    elements.disruptionsNoticesTabBadge.textContent = (state.disruptions || []).length;
  }
  if (elements.disruptionsDelaysTabBadge) {
    const totalDelays = state.delaysData ? (state.delaysData.total_delayed_trains || state.delayedLines.length) : state.delayedLines.length;
    elements.disruptionsDelaysTabBadge.textContent = totalDelays;
  }
}

function closeDisruptionsModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.disruptionsModal) {
    elements.disruptionsModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}


// Polish Plural Formatter for Alerts (1 alert, 2-4 alerty, 5+ alertów)

// Polish Plural Formatter for Home Disruptions Banner

// Helper to extract lines affected by delays from disruptions array
function extractDelayedLinesFromDisruptions(disruptions, departures) {
  if (!disruptions && !departures && typeof state === 'undefined') return [];
  const lineMap = new Map();

  function addDelayedTrain(line, op, trainData) {
    if (!line || line === 'KM' || line === 'SKM' || line === 'ALL') return;
    const dm = trainData.delay_minutes || 0;
    const dt = trainData.delay_text || (dm > 0 ? `+${dm} min` : 'opóźnienie');
    const operator = op || (line.startsWith('S') ? 'skm' : (line.startsWith('R') || line === 'RL' ? 'km' : 'other'));

    if (!lineMap.has(line)) {
      lineMap.set(line, {
        line: line,
        operator: operator,
        delay_text: dt,
        delay_minutes: dm,
        trains_count: 0,
        trains: [],
        title: trainData.title || `Utrudnienia na linii ${line}`,
        description: trainData.description || '',
        source: trainData.source || 'Live PKP PLK',
        time_ago: trainData.time_ago || 'na żywo',
        url: trainData.url || '',
        published_formatted: trainData.published_formatted || ''
      });
    }

    const entry = lineMap.get(line);
    if (dm > (entry.delay_minutes || 0)) {
      entry.delay_minutes = dm;
      entry.delay_text = dt;
    }
    if (trainData.title && !entry.title.includes(trainData.title)) {
      if (!entry.title || entry.title.startsWith('Utrudnienia na linii')) {
        entry.title = trainData.title;
      }
    }
    if (trainData.description && !entry.description.includes(trainData.description)) {
      entry.description = entry.description ? `${entry.description}\n${trainData.description}` : trainData.description;
    }

    // Add individual train if it has train info
    if (trainData.train_number || trainData.direction || trainData.scheduled_time) {
      const trainKey = `${trainData.train_number || ''}_${trainData.scheduled_time || ''}_${trainData.direction || ''}`;
      const existingIdx = entry.trains.findIndex(t => `${t.train_number || ''}_${t.scheduled_time || ''}_${t.direction || ''}` === trainKey);
      const trainObj = {
        train_number: trainData.train_number || '',
        carrier: trainData.carrier || (operator === 'skm' ? 'SKM' : 'KM'),
        direction: trainData.direction || '',
        scheduled_time: trainData.scheduled_time || '',
        estimated_time: trainData.estimated_time || trainData.scheduled_time || '',
        delay_minutes: dm,
        delay_text: dt,
        station_name: trainData.station_name || '',
        platform: trainData.platform || '',
        track: trainData.track || ''
      };
      if (existingIdx >= 0) {
        if (dm > (entry.trains[existingIdx].delay_minutes || 0)) {
          entry.trains[existingIdx] = trainObj;
        }
      } else {
        entry.trains.push(trainObj);
      }
      entry.trains_count = entry.trains.length;
    }
  }

  // 1. Process disruptions array
  if (disruptions && Array.isArray(disruptions)) {
    disruptions.forEach(d => {
      if (!d.has_delay) return;
      const lines = d.lines || [];
      const delayMin = d.delay_minutes || 0;
      const delayText = d.delay_text || (delayMin > 0 ? `+${delayMin} min` : 'opóźnienie');

      lines.forEach(l => {
        if (l === 'KM' || l === 'SKM' || l === 'ALL') return;
        const op = l.startsWith('S') ? 'skm' : (l.startsWith('R') || l === 'RL' ? 'km' : 'other');
        addDelayedTrain(l, op, {
          title: d.title,
          description: d.description,
          source: d.source,
          time_ago: d.time_ago,
          url: d.url,
          published_formatted: d.published_formatted || d.published,
          delay_minutes: delayMin,
          delay_text: delayText,
          train_number: d.train_number,
          carrier: d.carrier,
          direction: d.direction,
          scheduled_time: d.scheduled_time,
          estimated_time: d.estimated_time,
          station_name: d.station_name,
          platform: d.platform
        });
      });
    });
  }

  // 2. Also process current station departures if available
  const deps = departures || (typeof state !== 'undefined' ? state.departures : null);
  if (deps && Array.isArray(deps)) {
    deps.forEach(dep => {
      if (dep.operator !== 'KM' && dep.operator !== 'SKM') return;
      const dm = dep.delay_minutes || 0;
      const isLate = dep.is_late || (dm > 0);
      if (!isLate || dm <= 0) return;

      const l = dep.line || dep.operator;
      const op = dep.operator.toLowerCase();
      const currentStName = (typeof state !== 'undefined' && state.currentStation) ? state.currentStation.name : 'Stacja';
      addDelayedTrain(l, op, {
        title: `Pociąg ${dep.carrier || dep.operator} ${dep.train_number || ''} – opóźnienie +${dm} min`.trim(),
        description: `Pociąg do stacji ${dep.direction} opóźniony o +${dm} min (plan: ${dep.scheduled_time}, szac.: ${dep.estimated_time}).`,
        source: `Live • ${currentStName}`,
        time_ago: 'na żywo',
        delay_minutes: dm,
        delay_text: `+${dm} min`,
        train_number: dep.train_number,
        carrier: dep.carrier || dep.operator,
        direction: dep.direction,
        scheduled_time: dep.scheduled_time,
        estimated_time: dep.estimated_time,
        station_name: currentStName,
        platform: dep.platform,
        track: dep.track
      });
    });
  }

  // Sort trains inside each line by delay_minutes descending
  lineMap.forEach(item => {
    if (item.trains && item.trains.length > 1) {
      item.trains.sort((a, b) => (b.delay_minutes || 0) - (a.delay_minutes || 0));
    }
  });

  // Handle network-wide SKM/KM alerts if no specific line was found
  const hasSpecificSkm = Array.from(lineMap.keys()).some(k => k.startsWith('S'));
  const hasSpecificKm = Array.from(lineMap.keys()).some(k => k.startsWith('R') || k === 'RL');

  if (disruptions && Array.isArray(disruptions)) {
    disruptions.forEach(d => {
      if (!d.has_delay) return;
      const lines = d.lines || [];
      const delayText = d.delay_text || 'opóźnienie';
      const delayMin = d.delay_minutes || 0;

      if (lines.includes('SKM') && !hasSpecificSkm && !lineMap.has('SKM')) {
        lineMap.set('SKM', {
          line: 'SKM (sieć)',
          operator: 'skm',
          delay_text: delayText,
          delay_minutes: delayMin,
          trains_count: 0,
          trains: [],
          title: d.title,
          description: d.description,
          source: d.source,
          time_ago: d.time_ago,
          url: d.url,
          published_formatted: d.published_formatted || d.published || ''
        });
      }
      if (lines.includes('KM') && !hasSpecificKm && !lineMap.has('KM')) {
        lineMap.set('KM', {
          line: 'KM (sieć)',
          operator: 'km',
          delay_text: delayText,
          delay_minutes: delayMin,
          trains_count: 0,
          trains: [],
          title: d.title,
          description: d.description,
          source: d.source,
          time_ago: d.time_ago,
          url: d.url,
          published_formatted: d.published_formatted || d.published || ''
        });
      }
    });
  }

  const list = Array.from(lineMap.values());
  list.sort((a, b) => {
    const aS = a.line.startsWith('S') ? 0 : 1;
    const bS = b.line.startsWith('S') ? 0 : 1;
    if (aS !== bS) return aS - bS;
    const aNum = parseInt((a.line.match(/\d+/) || [99])[0], 10);
    const bNum = parseInt((b.line.match(/\d+/) || [99])[0], 10);
    return aNum - bNum;
  });
  return list;
}

function formatDisruptionsNotice(count) {
  const n = Math.abs(parseInt(count, 10)) || 0;
  if (n === 1) return '1 aktywne utrudnienie w ruchu';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} aktywne utrudnienia w ruchu`;
  }
  return `${n} aktywnych utrudnień w ruchu`;
}

function formatAlertCount(count) {
  const n = Math.abs(parseInt(count, 10)) || 0;
  if (n === 1) return '1 alert';
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${n} alerty`;
  }
  return `${n} alertów`;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function showDisruptionDetail(d) {
  if (!d || !elements.disruptionDetailModal) return;

  if (elements.disruptionDetailSourceBadge) {
    elements.disruptionDetailSourceBadge.textContent = d.source || 'Przewoźnik';
  }
  if (elements.disruptionDetailTime) {
    elements.disruptionDetailTime.textContent = d.published_formatted || d.time_ago || '';
  }
  if (elements.disruptionDetailTitle) {
    elements.disruptionDetailTitle.textContent = d.title || 'Komunikat o utrudnieniach';
  }
  if (elements.disruptionDetailLines) {
    elements.disruptionDetailLines.innerHTML = '';
    if (d.lines && d.lines.length > 0) {
      d.lines.forEach((l) => {
        const badge = document.createElement('span');
        const isSkm = l.startsWith('S');
        badge.className = `sip-line-plate line-badge ${isSkm ? 'skm' : 'km'}`;
        badge.textContent = l;
        elements.disruptionDetailLines.appendChild(badge);
      });
    }
  }
  if (elements.disruptionDetailDesc) {
    elements.disruptionDetailDesc.textContent = d.description || 'Brak dodatkowego opisu.';
  }
  if (elements.disruptionDetailExtLink) {
    if (d.url) {
      elements.disruptionDetailExtLink.href = d.url;
      elements.disruptionDetailExtLink.style.display = 'inline-flex';
    } else {
      elements.disruptionDetailExtLink.style.display = 'none';
    }
  }

  navHistory.pushModal('disruption_detail');
  elements.disruptionDetailModal.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeDisruptionDetailModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.disruptionDetailModal) {
    elements.disruptionDetailModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}


// Daily Trains Statistics
async function fetchDailyTrainsStats() {
  try {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const clientTime = `${hh}:${mm}`;
    
    const res = await fetch(`/api/stats/trains-summary?time=${clientTime}`);
    if (res.ok) {
      const data = await res.json();
      if (data && data.status === 'ok') {
        state.statsTrainsData = data;
        renderDailyTrainsStats();
        return;
      }
    }
  } catch (err) {
    console.warn('Error fetching trains summary stats:', err);
  }
}

function renderDailyTrainsStats() {
  if (!state.statsTrainsData) return;
  const op = state.statsTrainsOperator || 'all';
  const group = state.statsTrainsData[op] || state.statsTrainsData.all;
  if (!group) return;

  if (elements.homeStatsTime && state.statsTrainsData.time) {
    elements.homeStatsTime.textContent = state.statsTrainsData.time;
  }

  if (elements.statNumTotal) elements.statNumTotal.textContent = group.total.toLocaleString('pl-PL');
  if (elements.statNumCompleted) elements.statNumCompleted.textContent = group.completed.toLocaleString('pl-PL');
  if (elements.statNumTransit) elements.statNumTransit.textContent = group.in_transit.toLocaleString('pl-PL');
  if (elements.statNumUpcoming) elements.statNumUpcoming.textContent = group.upcoming.toLocaleString('pl-PL');

  if (elements.statDescCompleted) elements.statDescCompleted.textContent = `${group.completed_pct}% ukończonych`;
  if (elements.statDescTransit) elements.statDescTransit.textContent = `${group.in_transit_pct}% w trasie`;
  if (elements.statDescUpcoming) elements.statDescUpcoming.textContent = `${group.upcoming_pct}% przed odjazdem`;

  // Bars
  if (elements.statBarCompleted) elements.statBarCompleted.style.width = `${group.completed_pct}%`;
  if (elements.statBarTransit) elements.statBarTransit.style.width = `${group.in_transit_pct}%`;
  if (elements.statBarUpcoming) elements.statBarUpcoming.style.width = `${group.upcoming_pct}%`;

  // Legend
  if (elements.legendPctCompleted) elements.legendPctCompleted.textContent = group.completed_pct;
  if (elements.legendPctTransit) elements.legendPctTransit.textContent = group.in_transit_pct;
  if (elements.legendPctUpcoming) elements.legendPctUpcoming.textContent = group.upcoming_pct;



  // Toggle buttons active state
  if (elements.statsOpBtns) {
    elements.statsOpBtns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.statsOp === op);
    });
  }
}

async function fetchDisruptions() {
  try {
    const res = await fetch('/api/disruptions');
    if (!res.ok) return;
    const disruptions = await res.json();
    state.disruptions = disruptions || [];
    renderDisruptions();
  } catch (err) {
    console.log('Disruptions fetch note:', err);
  }
}

async function fetchDelays(stationFilter = null) {
  try {
    const url = stationFilter ? `/api/delays?station=${encodeURIComponent(stationFilter)}` : '/api/delays';
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (!stationFilter) {
      state.delaysData = data;
      state.delayedLines = data.delayed_lines || [];
      renderDisruptions();
    }
    return data;
  } catch (err) {
    console.log('Delays fetch note:', err);
    return null;
  }
}

let delaysPollInterval = null;
function startDelaysPolling() {
  if (delaysPollInterval) clearInterval(delaysPollInterval);
  delaysPollInterval = setInterval(() => {
    if (document.visibilityState === 'visible') {
      fetchDelays().catch(() => {});
    }
  }, 60000); // 60s live interval (1 minute)
}

function renderDisruptions(disruptions = null) {
  if (disruptions && Array.isArray(disruptions)) {
    state.disruptions = disruptions;
  }
  const count = (state.disruptions || []).length;
  // If delayed lines not yet populated from /api/delays, extract fallback from disruptions or departures
  if (!state.delayedLines || state.delayedLines.length === 0) {
    state.delayedLines = extractDelayedLinesFromDisruptions(state.disruptions, state.departures);
  }
  const delayedLines = state.delayedLines || [];
  const delaysData = state.delaysData || {};
  const generalNotices = (state.disruptions || []).filter(d => !d.has_delay || d.category === 'notice');

  updateDisruptionsTabsUI();

  // 1. Render Home Screen Disruption Pill & Delayed Lines Badges
  if (elements.homeDisruptionsNotice) {
    elements.homeDisruptionsNotice.style.display = 'flex';
    if (count > 0) {
      elements.homeDisruptionsNotice.classList.remove('all-clear');
      if (elements.homeDisruptionsIcon) {
        elements.homeDisruptionsIcon.innerHTML = `
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
        `;
      }
      if (elements.homeDisruptionsText) {
        elements.homeDisruptionsText.textContent = formatDisruptionsNotice(count);
      }
      if (elements.homeDisruptionsBtnLabel) {
        elements.homeDisruptionsBtnLabel.textContent = 'Sprawdź komunikaty ▾';
      }
    } else {
      elements.homeDisruptionsNotice.classList.add('all-clear');
      if (elements.homeDisruptionsIcon) {
        elements.homeDisruptionsIcon.innerHTML = `
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
            <polyline points="22 4 12 14.01 9 11.01"/>
          </svg>
        `;
      }
      if (elements.homeDisruptionsText) {
        elements.homeDisruptionsText.textContent = 'Brak utrudnień w ruchu – pociągi KM i SKM kursują płynnie';
      }
      if (elements.homeDisruptionsBtnLabel) {
        elements.homeDisruptionsBtnLabel.textContent = 'Szczegóły ▾';
      }
    }

    if (elements.homeDelaysRow) {
      elements.homeDelaysRow.style.display = 'none';
      elements.homeDelaysRow.innerHTML = '';
    }
  }

  // 1b. Render Dedicated Delays Card on Home Screen
  renderHomeDelays();

  // 2. Render Modal Content
  renderDisruptionsModalContent();

  // 3. Populate Disruption Banner (Station view / Route search)
  if (!elements.disruptionCard) return;

  if (count === 0 && delayedLines.length === 0) {
    elements.disruptionCard.style.display = 'none';
    return;
  }

  if (state.activeView !== 'home') {
    elements.disruptionCard.style.display = 'block';
  } else {
    elements.disruptionCard.style.display = 'none';
  }

  if (elements.disruptionBadge) {
    elements.disruptionBadge.textContent = count > 0 ? formatAlertCount(count) : (delayedLines.length > 0 ? `${delayedLines.length} opóźnień` : '0 alertów');
  }

  if (elements.disruptionList) {
    let bannerHtml = '';
    if (delayedLines.length > 0) {
      bannerHtml += `
        <div class="disruption-banner-delays-row">
          <span class="disruption-banner-delays-label">Opóźnienia na liniach:</span>
          ${delayedLines.map(dl => `
            <span class="banner-delay-pill">
              <span class="sip-line-plate line-badge ${dl.operator}">${dl.line}</span>
              <span class="banner-delay-val">${dl.delay_text}</span>
            </span>
          `).join('')}
        </div>
      `;
    }

    generalNotices.forEach((d) => {
      const isYesterday = !!d.is_yesterday;
      const dayTag = `<span class="disruptions-day-tag ${isYesterday ? 'tag-yesterday' : 'tag-today'}" style="margin-left: 4px; font-size: 0.65rem;">${d.day_label || (isYesterday ? 'Wczoraj' : 'Dzisiaj')}</span>`;
      const timeAgoHtml = d.time_ago ? `<span class="disruptions-time-ago" style="margin-left: 5px; font-size: 0.65rem;">${d.time_ago}</span>` : '';
      const pubDate = d.published_formatted || d.published || '';

      bannerHtml += `
        <div class="disruption-item ${isYesterday ? 'yesterday' : ''}">
          <div class="disruption-item-source">
            <span>${d.source}</span>
            ${timeAgoHtml}
            ${dayTag}
            ${pubDate ? `<span style="margin-left: auto; font-size: 0.72rem; opacity: 0.75;">${pubDate}</span>` : ''}
          </div>
          <div class="disruption-item-heading">${d.title}</div>
          <div class="disruption-item-text">${d.description}</div>
        </div>
      `;
    });
    elements.disruptionList.innerHTML = bannerHtml;
  }
}

// In-memory cache for train stops to prevent redundant network requests
const trainStopsCache = new Map();

// Helper to safely format train carrier + number without duplication (e.g. avoid "KM 91410 91410")
function formatTrainName(carrier, trainNumber, fallbackOperator = 'KM') {
  const num = (trainNumber || '').toString().trim();
  let c = (carrier || '').toString().trim();
  const fb = (fallbackOperator || 'KM').toString().trim().toUpperCase();

  if (!c && !num) return fb;
  if (!c) return `${fb} ${num}`.trim();
  if (!num) return c;

  if (c.includes(num)) {
    // Strip duplicate occurrences of the same word (e.g. "KM 91410 91410")
    const words = c.split(/\s+/);
    const seen = new Set();
    const clean = [];
    for (const w of words) {
      if (!seen.has(w)) {
        seen.add(w);
        clean.push(w);
      }
    }
    return clean.join(' ');
  }

  return `${c} ${num}`.trim();
}

function renderHomeDelays() {
  if (!elements.homeDelaysCard || !elements.homeDelaysCardBody) return;

  const delaysData = state.delaysData || {};
  let delayedTrains = delaysData.delayed_trains || [];
  const stationsList = delaysData.stations || [];
  const delayedLines = delaysData.delayed_lines || state.delayedLines || [];

  // Fallback: if delayed_trains is empty, gather from delayed_lines
  if (delayedTrains.length === 0 && delayedLines.length > 0) {
    delayedLines.forEach(dl => {
      if (dl.trains && dl.trains.length > 0) {
        dl.trains.forEach(t => delayedTrains.push(t));
      }
    });
  }

  // Deduplikacja pociągów (jeden wpis z najgorszym opóźnieniem i listą stacji)
  const uniqueDelayedTrains = deduplicateDelayedTrains(delayedTrains);
  const totalDelayedTrains = uniqueDelayedTrains.length;
  const totalDelayMinutes = uniqueDelayedTrains.reduce((sum, tr) => sum + (Number(tr.delay_minutes) || 0), 0);
  const maxDelayMinutes = uniqueDelayedTrains.reduce((mx, tr) => Math.max(mx, Number(tr.delay_minutes) || 0), 0);
  const updatedAt = delaysData.updated_at || '';
  const top3Trains = uniqueDelayedTrains.slice(0, 3);
  const top3Stations = stationsList.filter(s => s.trains_count > 0).slice(0, 4);

  if (totalDelayedTrains > 0) {
    elements.homeDelaysCard.classList.remove('all-clear');
    if (elements.homeDelaysCardIcon) {
      elements.homeDelaysCardIcon.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
          <circle cx="12" cy="12" r="10"/>
          <polyline points="12 6 12 12 16 14"/>
        </svg>
      `;
    }
    if (elements.homeDelaysCardTitle) {
      elements.homeDelaysCardTitle.textContent = 'Bieżące opóźnienia';
    }
    if (elements.homeDelaysCardBadge) {
      const trainWord = totalDelayedTrains === 1 ? 'opóźniony' : (totalDelayedTrains < 5 ? 'opóźnione' : 'opóźnionych');
      elements.homeDelaysCardBadge.innerHTML = `<span class="badge-num">${totalDelayedTrains}</span><span class="badge-text"> ${trainWord}</span>`;
    }
    if (elements.homeDelaysCardBtnLabel) {
      elements.homeDelaysCardBtnLabel.textContent = 'Szczegóły ▾';
    }

    const totalDelayFormatted = totalDelayMinutes >= 60
      ? `+${totalDelayMinutes} min (${Math.floor(totalDelayMinutes / 60)}h ${totalDelayMinutes % 60}m)`
      : `+${totalDelayMinutes} min`;

    let bodyHtml = `
      <div class="delays-total-summary-bar">
        <span class="delays-total-label">Aktualne, łączne opóźnienie na monitorowanych stacjach:</span>
        <span class="delays-total-value tabular-num">${totalDelayFormatted}</span>
        <span class="delays-total-meta tabular-num">(${totalDelayedTrains} poc. • maks. +${maxDelayMinutes} min)</span>
      </div>
      <div class="home-delays-grid">
    `;

    // Sekcja 1: Największe opóźnienia (bez duplikatów)
    bodyHtml += `
      <div class="home-delays-col">
        <div class="home-delays-col-header">
          <span>Największe opóźnienia (${top3Trains.length})</span>
        </div>
    `;
    if (top3Trains.length > 0) {
      top3Trains.forEach(tr => {
        const line = tr.line || 'KM';
        const op = tr.operator || (line.startsWith('S') ? 'skm' : (line.startsWith('R') || line === 'RL' ? 'km' : 'other'));
        const trainDisplayNum = tr.train_number ? tr.train_number : formatTrainName(tr.carrier, '', op);
        const dest = escapeHtml(tr.direction || 'stacja docelowa');
        const tier = getDelayTierInfo(tr.delay_minutes);

        let stationMetaHtml = '';
        if (tr._stationsList && tr._stationsList.length > 1) {
          const joined = tr._stationsList
            .map(s => s.time ? `${escapeHtml(s.name)} (${escapeHtml(s.time)})` : escapeHtml(s.name))
            .join(' • ');
          stationMetaHtml = `<span class="home-delays-st-tag">stacje: ${joined}</span>`;
        } else {
          const stName = tr.station ? escapeHtml(tr.station) : '';
          const schedTime = tr.scheduled_time || '';
          stationMetaHtml = `
            ${stName ? `<span class="home-delays-st-tag">stacja: ${stName}</span>` : ''}
            ${(stName && schedTime) ? `<span class="home-delays-sub-dot">•</span>` : ''}
            ${schedTime ? `<span class="home-delays-sched-tag">planowo ${escapeHtml(schedTime)}</span>` : ''}
          `;
        }

        bodyHtml += `
          <div class="home-delays-train-item">
            <div class="home-delays-train-row1">
              <div class="home-delays-train-primary">
                <span class="sip-line-plate line-badge ${op.toLowerCase()}">${escapeHtml(line)}</span>
                <span class="home-delays-train-name">${escapeHtml(trainDisplayNum)}</span>
                <span class="home-delays-train-arrow">➔</span>
                <span class="home-delays-train-dest" title="${dest}">${dest}</span>
              </div>
              <span class="home-delays-time-badge ${tier.cls}">${escapeHtml(tier.label)}</span>
            </div>
            ${stationMetaHtml ? `<div class="home-delays-train-row2">${stationMetaHtml}</div>` : ''}
          </div>
        `;
      });
    } else {
      bodyHtml += `<div class="home-delays-empty-note">Brak opóźnionych pociągów</div>`;
    }
    bodyHtml += `</div>`;

    // Sekcja 2: Stacje z opóźnieniami (w zwartym układzie bez pustej przestrzeni)
    bodyHtml += `
      <div class="home-delays-col home-delays-col-stations" role="button" title="Kliknij, aby otworzyć opóźnienia wg stacji">
        <div class="home-delays-col-header">
          <span>Węzły z opóźnieniami (${top3Stations.length})</span>
          <span class="home-delays-col-action">zobacz stacje ➔</span>
        </div>
    `;
    if (top3Stations.length > 0) {
      top3Stations.forEach(st => {
        const countWord = st.trains_count === 1 ? 'pociąg' : (st.trains_count < 5 ? 'pociągi' : 'pociągów');
        const stTier = getDelayTierInfo(st.max_delay_minutes);
        bodyHtml += `
          <div class="home-delays-station-item" data-station="${escapeHtml(st.station_name)}" title="${st.is_projected ? 'Prognoza opóźnienia na trasie dla stacji ' : 'Sprawdź opóźnienia na stacji '}${escapeHtml(st.station_name)}">
            <div class="home-delays-station-left">
              <span class="home-delays-station-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                  <path d="M3 20h18M5 20V8l7-4 7 4v12M9 20v-6h6v6"/>
                </svg>
              </span>
              <span class="home-delays-station-name" title="${escapeHtml(st.station_name)}">${escapeHtml(st.station_name)}</span>
              ${st.is_projected ? '<span class="delays-projected-badge" title="Prognoza z biegu pociągów">prognoza</span>' : ''}
            </div>
            <div class="home-delays-station-meta">
              <span class="home-delays-station-count">${st.trains_count} ${countWord}</span>
              <span class="home-delays-time-badge ${stTier.cls}">maks. +${st.max_delay_minutes || 0} min</span>
            </div>
          </div>
        `;
      });
    } else {
      bodyHtml += `<div class="home-delays-empty-note">Wszystkie węzły bez większych opóźnień</div>`;
    }
    bodyHtml += `</div></div>`;

    bodyHtml += `
      <div class="home-delays-footer-info">
        <div class="home-delays-footer-left">
          <span class="home-delays-footer-dot"></span>
          <span>${updatedAt ? `Pomiar: <strong>${updatedAt}</strong> • ` : ''}odświeżanie co 60 s</span>
        </div>
        <div class="home-delays-footer-right">
          <span>Wszystkie linie i stacje ➔</span>
        </div>
      </div>
    `;
    elements.homeDelaysCardBody.innerHTML = bodyHtml;
  } else {
    // All clear state
    elements.homeDelaysCard.classList.add('all-clear');
    if (elements.homeDelaysCardIcon) {
      elements.homeDelaysCardIcon.innerHTML = `
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
          <polyline points="22 4 12 14.01 9 11.01"/>
        </svg>
      `;
    }
    if (elements.homeDelaysCardTitle) {
      elements.homeDelaysCardTitle.textContent = 'Bieżące opóźnienia';
    }
    if (elements.homeDelaysCardBadge) {
      elements.homeDelaysCardBadge.textContent = 'Punktualnie';
    }
    if (elements.homeDelaysCardBtnLabel) {
      elements.homeDelaysCardBtnLabel.textContent = 'Szczegóły ▾';
    }
    elements.homeDelaysCardBody.innerHTML = `
      <div class="home-delays-allclear-row">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
        <span>Monitorowane pociągi KM i SKM kursują punktualnie</span>
      </div>
      <div class="home-delays-footer-info">
        <span>${updatedAt ? `Pomiar z: ${updatedAt} • ` : ''}Monitoring 4 głównych węzłów (co 60 s)</span>
      </div>
    `;
  }
}

function renderDelayedTrainPillWithStops(tr, key, opFallback = 'km') {
  const dest = escapeHtml(tr.direction || 'stacja docelowa');
  const line = tr.line || 'KM';
  const op = (tr.operator || (line.startsWith('S') ? 'skm' : (line.startsWith('R') || line === 'RL' ? 'km' : opFallback))).toLowerCase();
  const trainLabel = formatTrainName(tr.carrier, tr.train_number, op);
  const platRaw = (tr.platform || '').toString().trim();
  const platText = platRaw ? (/peron/i.test(platRaw) ? platRaw.toLowerCase() : `peron ${platRaw}`) : '';
  const platLabel = platText ? `<span class="delayed-train-plat">${escapeHtml(platText)}</span>` : '';
  const stationName = tr.station || tr.station_name || '';
  const stLabel = (tr._stationsList && tr._stationsList.length > 1)
    ? `<span class="delayed-train-station">(${tr._stationsList.map(s => escapeHtml(s.name)).join(' • ')})</span>`
    : (stationName ? `<span class="delayed-train-station">(${escapeHtml(stationName)})</span>` : '');
  const detailsUrl = tr.details_link || '';
  const delayMin = tr.delay_minutes || 0;
  const tier = getDelayTierInfo(delayMin);

  return `
    <div class="delayed-train-pill" style="display: flex; flex-direction: column; align-items: stretch; gap: 6px;">
      <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
        <div class="delayed-train-pill-info">
          <span class="sip-line-plate line-badge ${op}">${escapeHtml(line)}</span>
          <span class="delayed-train-name">${escapeHtml(trainLabel)}</span>
          <span class="delayed-train-arrow">➔</span>
          <span class="delayed-train-dest" title="${dest}">${dest}</span>
          ${platLabel}
          ${stLabel}
        </div>
        <div class="delayed-train-pill-timing">
          <span class="delayed-train-sched">${tr.scheduled_time || ''}</span>
          ${tr.estimated_time && tr.estimated_time !== tr.scheduled_time ? `<span class="delayed-train-est">➔ ${tr.estimated_time}</span>` : ''}
          <span class="delayed-train-badge ${tier.cls}">${escapeHtml(tier.label)}</span>
        </div>
      </div>

      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 2px;">
        ${detailsUrl ? `
          <button type="button" class="train-stops-accordion-toggle" data-key="${key}" data-url="${escapeHtml(detailsUrl)}" data-delay="${delayMin}" data-station="${escapeHtml(stationName)}">
            Trasa i stacje na żywo ▾
          </button>
        ` : `
          <span style="font-size: 0.7rem; color: #94a3b8;">${stationName ? `Stacja pomiaru: ${escapeHtml(stationName)} • ` : ''}opóźnienie ${tr.delay_text}</span>
        `}
      </div>

      ${detailsUrl ? `
        <div class="train-stops-accordion" id="accordion-${key}" style="display: none;"></div>
      ` : ''}
    </div>
  `;
}

function renderDisruptionsModalContent() {
  if (!elements.disruptionsModalList) return;

  updateDisruptionsTabsUI();

  if (state.disruptionsActiveTab === 'notices') {
    // TAB 1: Zdarzenia i komunikaty (Official WTP & KM alerts)
    const notices = state.disruptions || [];
    if (notices.length === 0) {
      elements.disruptionsModalList.innerHTML = `
        <div class="state-container" style="padding: 28px 0; text-align: center;">
          <div style="color: var(--status-ontime); margin-bottom: 10px;">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
          </div>
          <div class="state-title" style="color: var(--status-ontime); font-size: 1.15rem; font-weight: 700;">Brak aktywnych zdarzeń i awarii</div>
          <div class="state-desc" style="font-size: 0.85rem; color: var(--text-muted); margin-top: 6px; max-width: 440px; margin-left: auto; margin-right: auto;">
            Pociągi SKM i Kolei Mazowieckich kursują bez zgłoszonych awarii infrastrukturalnych, uszkodzeń sieci trakcyjnej czy zmian organizacji ruchu.
          </div>
        </div>
      `;
      return;
    }

    let html = `
      <div class="disruptions-category-section notices-section sip-notices-section">
        <div class="disruptions-category-header">
          <div class="disruptions-category-title-wrap">
            <span class="disruptions-category-title">Komunikaty dyspozytorskie WTP / KM</span>
            <span class="disruptions-badge-pill notice-badge tabular-num">${notices.length}</span>
          </div>
          <span class="disruptions-category-sub">Oficjalne komunikaty przewoźników: awarie, honorowanie biletów i prace torowe</span>
        </div>
        <div class="notices-container">
    `;

    notices.forEach(d => {
      const isYesterday = !!d.is_yesterday;
      const linesHtml = (d.lines && d.lines.length > 0)
        ? d.lines.map((l) => `<span class="sip-line-plate line-badge ${l.startsWith('S') ? 'skm' : (l.startsWith('R') || l === 'KM' || l === 'RL' ? 'km' : 'other')}">${l}</span>`).join(' ')
        : '';
      const dayLabel = d.day_label || (isYesterday ? 'Wczoraj' : 'Dzisiaj');
      const timeAgoText = d.time_ago ? `${escapeHtml(d.time_ago)}` : '';
      const pubDateText = d.published_formatted || d.published || '';
      const timeMetaParts = [];
      if (pubDateText) timeMetaParts.push(`<span class="sip-notice-clock">${escapeHtml(pubDateText)}</span>`);
      if (timeAgoText) timeMetaParts.push(`<span class="sip-notice-ago">${timeAgoText}</span>`);

      html += `
        <article class="disruptions-modal-item sip-notice-item ${isYesterday ? 'yesterday' : ''}">
          <div class="disruptions-modal-meta">
            <div class="sip-notice-source-group">
              <span class="disruptions-modal-source">${escapeHtml(d.source)}</span>
              <span class="disruptions-day-tag ${isYesterday ? 'tag-yesterday' : 'tag-today'}">${escapeHtml(dayLabel)}</span>
            </div>
            ${timeMetaParts.length > 0 ? `<div class="disruptions-modal-date tabular-num">${timeMetaParts.join('<span class="sip-meta-sep">•</span>')}</div>` : ''}
          </div>
          <h4 class="disruptions-modal-title">${escapeHtml(d.title)}</h4>
          ${linesHtml ? `<div class="sip-notice-lines">${linesHtml}</div>` : ''}
          <div class="disruptions-modal-desc">${escapeHtml(d.description)}</div>
          ${d.url ? `
            <div class="disruptions-modal-footer">
              <a href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer" class="disruptions-modal-link">
                <span>Otwórz oficjalny komunikat źródłowy</span>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M7 17L17 7M7 7h10v10"/></svg>
              </a>
            </div>
          ` : ''}
        </article>
      `;
    });

    html += `</div></div>`;
    elements.disruptionsModalList.innerHTML = html;
    return;
  }

  // TAB 2: Bieżące opóźnienia (Live Delays)
  const delayedLines = state.delayedLines || [];
  const delaysData = state.delaysData || {};
  const stationsList = delaysData.stations || [];
  const uniqueAllTrains = deduplicateDelayedTrains(delaysData.delayed_trains || []);
  const totalDelayedTrains = uniqueAllTrains.length > 0 ? uniqueAllTrains.length : (delaysData.total_delayed_trains || delayedLines.reduce((acc, l) => acc + (l.trains_count || 1), 0));
  const modalTotalDelayMin = uniqueAllTrains.reduce((sum, tr) => sum + (Number(tr.delay_minutes) || 0), 0);
  const modalMaxDelayMin = uniqueAllTrains.reduce((mx, tr) => Math.max(mx, Number(tr.delay_minutes) || 0), 0);
  const modalTotalFormatted = modalTotalDelayMin >= 60
    ? `+${modalTotalDelayMin} min (${Math.floor(modalTotalDelayMin / 60)}h ${modalTotalDelayMin % 60}m)`
    : `+${modalTotalDelayMin} min`;

  let html = `
    ${totalDelayedTrains > 0 && modalTotalDelayMin > 0 ? `
      <div class="delays-total-summary-bar delays-total-summary-modal">
        <span class="delays-total-label">Aktualne, łączne opóźnienie na monitorowanych stacjach:</span>
        <span class="delays-total-value tabular-num">${modalTotalFormatted}</span>
        <span class="delays-total-meta tabular-num">(${totalDelayedTrains} poc. • maks. +${modalMaxDelayMin} min)</span>
      </div>
    ` : ''}
    <div class="delays-view-controls">
      <div class="delays-subview-toggle">
        <button type="button" class="delays-subview-btn ${state.delaysSubView === 'lines' ? 'active' : ''}" id="delaysSubViewLinesBtn">
          Opóźnienia linii (${delayedLines.length})
        </button>
        <button type="button" class="delays-subview-btn ${state.delaysSubView === 'stations' ? 'active' : ''}" id="delaysSubViewStationsBtn">
          Opóźnienia stacji
        </button>
      </div>
    </div>
  `;

  if (state.delaysSubView === 'lines') {
    // Subview: Według linii (Opóźnienia na liniach)
    const lineQuery = (state.delaysLineFilterQuery || '').trim().toUpperCase();
    let displayedLines = delayedLines;
    if (lineQuery) {
      displayedLines = delayedLines.filter(dl => {
        const lCode = (dl.line || '').toUpperCase();
        const lTitle = (dl.title || '').toUpperCase();
        const trMatch = (dl.trains || []).some(t =>
          (t.train_number && t.train_number.toUpperCase().includes(lineQuery)) ||
          (t.direction && t.direction.toUpperCase().includes(lineQuery)) ||
          (t.carrier && t.carrier.toUpperCase().includes(lineQuery))
        );
        return lCode.includes(lineQuery) || lTitle.includes(lineQuery) || trMatch;
      });
    }

    html += `
      <div class="disruptions-category-section delays-section">
        <div class="disruptions-category-header">
          <div class="disruptions-category-title-wrap">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            <span class="disruptions-category-title">Opóźnienie linii</span>
            <span class="disruptions-badge-pill delay-badge ${delayedLines.length > 0 ? 'active' : 'zero'}">
              ${delayedLines.length > 0 ? `${delayedLines.length} ${delayedLines.length === 1 ? 'linia' : (delayedLines.length < 5 ? 'linie' : 'linii')}` : 'Brak'}
            </span>
          </div>
          <span class="disruptions-category-sub">Zestawienie pociągów z opóźnieniami na poszczególnych liniach</span>
        </div>

        <!-- Line search input -->
        <div class="delays-station-search-box" style="margin-bottom: 14px;">
          <input type="text" id="delaysLineSearchInput" class="delays-station-search-input" placeholder="Wpisz lub wyszukaj linię (np. R1, S1, RL, R8)..." autocomplete="off" value="${escapeHtml(state.delaysLineFilterQuery || '')}">
        </div>
    `;

    if (displayedLines.length > 0) {
      html += `<div class="delayed-lines-container">`;
      displayedLines.forEach((dl) => {
        const uniqueLineTrains = deduplicateDelayedTrains(dl.trains || []);
        const lineCount = uniqueLineTrains.length > 0 ? uniqueLineTrains.length : (dl.trains_count || 0);
        let trainsHtml = '';
        if (uniqueLineTrains.length > 0) {
          trainsHtml = `
            <div class="delayed-trains-sublist">
              <div class="delayed-trains-sublist-header">
                <span class="delayed-trains-sublist-title">Opóźnione pociągi na linii (${uniqueLineTrains.length}):</span>
              </div>
              <div class="delayed-trains-sublist-items">
                ${uniqueLineTrains.map((tr, trIdx) => renderDelayedTrainPillWithStops(tr, `line_${dl.line}_${trIdx}`, dl.operator)).join('')}
              </div>
            </div>
          `;
        }

        html += `
          <div class="delayed-line-card">
            <div class="delayed-line-card-header">
              <div class="delayed-line-badge-group">
                <span class="sip-line-plate line-badge ${dl.operator}">${dl.line}</span>
                <span class="delayed-line-val">+Δ ${dl.delay_text}</span>
                ${lineCount > 0 ? `<span class="delayed-trains-count-badge">${lineCount} ${lineCount === 1 ? 'pociąg' : (lineCount < 5 ? 'pociągi' : 'pociągów')}</span>` : ''}
              </div>
              ${dl.time_ago ? `<span class="delayed-line-time">${dl.time_ago}</span>` : ''}
            </div>
            <div class="delayed-line-title">${dl.title}</div>
            ${dl.description ? `<div class="delayed-line-desc">${dl.description}</div>` : ''}
            ${trainsHtml}
            ${dl.url ? `
              <div class="delayed-line-footer">
                <a href="${dl.url}" target="_blank" rel="noopener noreferrer" class="disruptions-modal-link">Szczegóły komunikatu ↗</a>
              </div>
            ` : ''}
          </div>
        `;
      });
      html += `</div>`;
    } else if (lineQuery) {
      html += `
        <div class="delays-all-clear-box" style="margin-top: 8px;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          <span>Linia <strong>${escapeHtml(lineQuery)}</strong>: pociągi kursują punktualnie – brak zarejestrowanych opóźnień</span>
        </div>
      `;
    } else {
      html += `
        <div class="delays-all-clear-box">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
          <span>Brak zgłoszonych opóźnień na liniach — pociągi kursują punktualnie</span>
        </div>
      `;
    }
    html += `</div>`;
  } else {
    // Subview: Według stacji
    const curStName = state.currentStation ? state.currentStation.name : 'Warszawa Zachodnia';
    const selStation = state.delaysSelectedStation || 'all';
    const measuredHubsList = stationsList.filter(st => !st.is_projected);
    const projectedStationsList = stationsList.filter(st => st.is_projected);
    const pillProjectedList = projectedStationsList.slice(0, 6);

    html += `
      <div class="disruptions-category-section delays-section">
        <div class="disruptions-category-header">
          <div class="disruptions-category-title-wrap">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#f59e0b" stroke-width="2.2">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
            <span class="disruptions-category-title">Opóźnienia na stacji kolejowej</span>
          </div>
          <span class="disruptions-category-sub">Węzły mierzone na żywo oraz prognozy dla kolejnych stacji na trasach opóźnionych pociągów</span>
        </div>

        <!-- Quick Station Selector Pills -->
        <div class="delays-stations-pills">
          <button type="button" class="delays-station-pill ${selStation === 'all' ? 'active' : ''}" data-station="all">
            Wszystkie (${totalDelayedTrains})
          </button>
          <button type="button" class="delays-station-pill ${selStation === curStName ? 'active' : ''}" data-station="${escapeHtml(curStName)}">
            ${escapeHtml(curStName)}
          </button>
          ${measuredHubsList.map(st => `
            <button type="button" class="delays-station-pill ${selStation === st.station_name ? 'active' : ''}" data-station="${escapeHtml(st.station_name)}">
              ${escapeHtml(st.station_name)} (${st.trains_count})
            </button>
          `).join('')}
          ${pillProjectedList.map(st => `
            <button type="button" class="delays-station-pill ${selStation === st.station_name ? 'active' : ''}" data-station="${escapeHtml(st.station_name)}" title="Prognoza z biegu opóźnionych pociągów">
              ~ ${escapeHtml(st.station_name)} (${st.trains_count})
            </button>
          `).join('')}
        </div>

        <!-- Search input for any other station -->
        <div class="delays-station-search-box">
          <input type="text" id="delaysStationSearchInput" class="delays-station-search-input" placeholder="Wpisz dowolną stację KM / SKM (np. Pruszków, Otwock, Grodzisk)..." autocomplete="off" value="${selStation !== 'all' ? escapeHtml(selStation) : ''}">
          <div id="delaysStationDropdown" class="autocomplete-dropdown"></div>
        </div>
    `;

    // Render station delayed trains
    if (selStation === 'all') {
      const delayedHubs = measuredHubsList.filter(st => (st.trains_count > 0) || (st.trains && st.trains.length > 0));
      const delayedProjected = projectedStationsList.filter(st => (st.trains_count > 0) || (st.trains && st.trains.length > 0));
      const renderStationDelayCard = (st, keyPrefix) => {
        const trList = Array.isArray(st.trains) ? st.trains : [];
        return `
          <div class="delayed-line-card">
            <div class="delayed-line-card-header">
              <div class="delayed-line-badge-group">
                <span style="font-weight: 800; font-size: 0.95rem; color: var(--text-primary);">${escapeHtml(st.station_name)}</span>
                ${st.is_projected ? '<span class="delays-projected-badge" title="Prognoza na podstawie opóźnień wykrytych na węzłach">Prognoza</span>' : ''}
                <span class="delayed-line-val">maks. ${escapeHtml(st.max_delay_text || '')}</span>
                <span class="delayed-trains-count-badge">${st.trains_count} ${st.trains_count === 1 ? 'pociąg' : (st.trains_count < 5 ? 'pociągi' : 'pociągów')}</span>
              </div>
            </div>
            ${trList.length > 0 ? `
              <div class="delayed-trains-sublist" style="margin-top: 4px;">
                <div class="delayed-trains-sublist-items">
                  ${trList.map((tr, trIdx) => renderDelayedTrainPillWithStops(tr, `${keyPrefix}_${st.station_name}_${trIdx}`, tr.operator || 'km')).join('')}
                </div>
              </div>
            ` : ''}
          </div>
        `;
      };

      if (delayedHubs.length > 0 || delayedProjected.length > 0) {
        if (delayedHubs.length > 0) {
          html += `<div class="delays-section-subtitle"><span>Węzły mierzone na żywo (${delayedHubs.length})</span></div>`;
          html += `<div style="display: flex; flex-direction: column; gap: 12px; margin-top: 8px;">`;
          delayedHubs.forEach(st => { html += renderStationDelayCard(st, 'hub'); });
          html += `</div>`;
        }
        if (delayedProjected.length > 0) {
          html += `<div class="delays-section-subtitle"><span>Stacje na trasie opóźnionych pociągów (${delayedProjected.length})</span></div>`;
          html += `<div style="display: flex; flex-direction: column; gap: 12px; margin-top: 8px;">`;
          delayedProjected.forEach(st => { html += renderStationDelayCard(st, 'proj'); });
          html += `</div>`;
        }
      } else {
        html += `
          <div class="delays-all-clear-box" style="margin-top: 12px;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            <span>Brak zgłoszonych opóźnień na stacjach aglomeracji warszawskiej.</span>
          </div>
        `;
      }
    } else {
      // Specific station selected
      const cachedProjSt = delaysData.by_station ? delaysData.by_station[selStation] : null;
      const stData = (state.delaysStationData && Array.isArray(state.delaysStationData.trains) && state.delaysStationData.trains.length > 0)
        ? state.delaysStationData
        : (cachedProjSt || state.delaysStationData);
      const selTrains = (stData && Array.isArray(stData.trains)) ? stData.trains : [];
      if (stData && selTrains.length > 0) {
        html += `
          <div style="margin-top: 12px;">
            <div class="delayed-line-card">
              <div class="delayed-line-card-header">
                <div class="delayed-line-badge-group">
                  <span style="font-weight: 800; font-size: 1rem; color: var(--text-primary);">Stacja ${escapeHtml(selStation)}</span>
                  ${stData.is_projected ? '<span class="delays-projected-badge" title="Prognoza na podstawie opóźnień wykrytych na węzłach">Prognoza z trasy</span>' : ''}
                  <span class="delayed-line-val">maks. ${escapeHtml(stData.max_delay_text || '')}</span>
                  <span class="delayed-trains-count-badge">${selTrains.length} ${selTrains.length === 1 ? 'pociąg' : (selTrains.length < 5 ? 'pociągi' : 'pociągów')}</span>
                </div>
              </div>
              <div class="delayed-trains-sublist" style="margin-top: 8px;">
                <div class="delayed-trains-sublist-items">
                  ${selTrains.map((tr, trIdx) => renderDelayedTrainPillWithStops(tr, `selst_${selStation}_${trIdx}`, tr.operator || 'km')).join('')}
                </div>
              </div>
            </div>
          </div>
        `;
      } else {
        html += `
          <div class="delays-all-clear-box" style="margin-top: 12px;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            <span>Stacja <strong>${escapeHtml(selStation)}</strong>: brak opóźnień — pociągi KM i SKM odjeżdżają punktualnie!</span>
          </div>
        `;
      }
    }

    html += `</div>`; // end delays section
  }

  elements.disruptionsModalList.innerHTML = html;
  attachDelaysModalHandlers();
}

function attachDelaysModalHandlers() {
  const linesBtn = document.getElementById('delaysSubViewLinesBtn');
  const stationsBtn = document.getElementById('delaysSubViewStationsBtn');
  if (linesBtn) {
    linesBtn.onclick = () => {
      state.delaysSubView = 'lines';
      renderDisruptionsModalContent();
    };
  }
  if (stationsBtn) {
    stationsBtn.onclick = () => {
      state.delaysSubView = 'stations';
      renderDisruptionsModalContent();
    };
  }

  // Line search filter input
  const lineInputEl = document.getElementById('delaysLineSearchInput');
  if (lineInputEl) {
    lineInputEl.addEventListener('input', (e) => {
      state.delaysLineFilterQuery = e.target.value;
      renderDisruptionsModalContent();
      const updatedInput = document.getElementById('delaysLineSearchInput');
      if (updatedInput) {
        updatedInput.focus();
        updatedInput.setSelectionRange(updatedInput.value.length, updatedInput.value.length);
      }
    });
  }

  // Station pills
  document.querySelectorAll('.delays-station-pill').forEach(btn => {
    btn.onclick = async () => {
      const stName = btn.dataset.station;
      state.delaysSelectedStation = stName;
      if (stName !== 'all') {
        const data = await fetchDelays(stName);
        state.delaysStationData = data;
      }
      renderDisruptionsModalContent();
    };
  });

  // Autocomplete for search input in delays modal
  const inputEl = document.getElementById('delaysStationSearchInput');
  const dropdownEl = document.getElementById('delaysStationDropdown');
  if (inputEl && dropdownEl) {
    setupAutocomplete(inputEl, dropdownEl, async (s) => {
      state.delaysSelectedStation = s.name;
      const data = await fetchDelays(s.name);
      state.delaysStationData = data;
      renderDisruptionsModalContent();
    });
  }

  // Interactive Train Stops Accordion (Full Route Station by Station)
  document.querySelectorAll('.train-stops-accordion-toggle').forEach(btn => {
    btn.onclick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const key = btn.dataset.key;
      const url = btn.dataset.url;
      const delayMin = parseInt(btn.dataset.delay || '0', 10);
      const measuredStation = btn.dataset.station || '';
      const accordion = document.getElementById(`accordion-${key}`);
      if (!accordion) return;

      const isHidden = accordion.style.display === 'none' || accordion.style.display === '';
      if (!isHidden) {
        accordion.style.display = 'none';
        btn.textContent = 'Trasa i stacje na żywo ▾';
        return;
      }

      accordion.style.display = 'block';
      btn.textContent = 'Zwiń trasę ▴';

      if (accordion.getAttribute('data-loaded') === 'true') {
        return;
      }

      accordion.innerHTML = `
        <div style="display: flex; align-items: center; gap: 6px; padding: 6px; color: #94a3b8; font-size: 0.75rem;">
          <svg class="spin-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
          <span>Pobieranie stacji na trasie pociągu...</span>
        </div>
      `;

      try {
        let stops = trainStopsCache.get(url);
        if (!stops) {
          const res = await fetch(`/api/train-stops?url=${encodeURIComponent(url)}`);
          if (!res.ok) throw new Error('Błąd pobierania stacji');
          stops = await res.json();
          if (stops && stops.length > 0) {
            trainStopsCache.set(url, stops);
          }
        }

        if (!stops || stops.length === 0) {
          accordion.innerHTML = `<div style="padding: 6px; color: #94a3b8; font-size: 0.75rem;">Brak szczegółowego rozkładu stacji pośrednich dla tego pociągu.</div>`;
          return;
        }

        let stopsHtml = `
          <div class="train-stops-accordion-header">
            <span class="train-stops-accordion-header-col">Stacja pośrednia</span>
            <span class="train-stops-accordion-header-col-timing">Plan ➔ Na żywo (${delayMin > 0 ? `+${delayMin} min` : 'o czasie'})</span>
          </div>
          <div class="train-stops-timeline-list">
        `;

        stops.forEach(st => {
          const stName = st.station_name || st.name || '';
          const isMeasured = measuredStation && stName.toLowerCase().includes(measuredStation.toLowerCase());
          
          // Robust parsing: extract clean single HH:MM time
          const rawTime = st.departure_time || st.arrival_time || st.time || '';
          const mTime = String(rawTime).match(/\b\d{1,2}:\d{2}\b/);
          const timePlan = mTime ? mTime[0] : (rawTime || '--:--');

          let timeEst = timePlan;
          if (delayMin > 0 && mTime) {
            const [hh, mm] = timePlan.split(':').map(Number);
            if (!isNaN(hh) && !isNaN(mm)) {
              const totalM = hh * 60 + mm + delayMin;
              const estH = Math.floor(totalM / 60) % 24;
              const estM = totalM % 60;
              timeEst = `${String(estH).padStart(2, '0')}:${String(estM).padStart(2, '0')}`;
            }
          }

          const platTrack = (st.platform || st.track) ? `[peron ${st.platform || '-'}${st.track ? `, tor ${st.track}` : ''}]` : '';
          const stTitle = escapeHtml(stName);

          stopsHtml += `
            <div class="train-stops-timeline-row ${isMeasured ? 'measured' : ''}">
              <div class="train-stop-station-col">
                <span class="train-stop-dot ${isMeasured ? 'measured' : ''}">●</span>
                <span class="train-stop-name" title="${stTitle}">${stTitle}</span>
                ${platTrack ? `<span class="train-stop-plat">${platTrack}</span>` : ''}
                ${isMeasured ? `<span class="train-stop-measured-badge">Tu zmierzono</span>` : ''}
              </div>
              <div class="train-stop-time-col">
                <span class="train-stop-time-plan ${delayMin > 0 ? 'delayed' : ''}">${timePlan}</span>
                ${delayMin > 0 ? `<span class="train-stop-time-arrow">➔</span><span class="train-stop-time-est">${timeEst}</span>` : ''}
              </div>
            </div>
          `;
        });

        stopsHtml += `</div>`;
        accordion.innerHTML = stopsHtml;
        accordion.setAttribute('data-loaded', 'true');
      } catch (err) {
        accordion.innerHTML = `<div style="padding: 6px; color: #f87171; font-size: 0.75rem;">Nie udało się pobrać stacji: ${escapeHtml(err.message)}</div>`;
      }
    };
  });
}

// 8. Autocomplete System (for Station Search & Route A/B Inputs)
function setupAutocomplete(inputEl, dropdownEl, onSelect) {
  if (!inputEl || !dropdownEl) return;
  let debounceTimer = null;

  inputEl.addEventListener('input', (e) => {
    const query = e.target.value.trim();
    clearTimeout(debounceTimer);
    if (query.length < 2) {
      closeAutocomplete(dropdownEl);
      return;
    }

    debounceTimer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/stations?q=${encodeURIComponent(query)}`);
        const stations = await res.json();
        renderAutocompleteList(stations, dropdownEl, (s) => {
          inputEl.value = s.name;
          closeAutocomplete(dropdownEl);
          onSelect(s);
        });
      } catch (err) {
        console.log('Autocomplete error:', err);
      }
    }, 220);
  });
}

function renderAutocompleteList(stations, dropdownEl, onSelect) {
  dropdownEl.innerHTML = '';
  if (!stations || stations.length === 0) {
    closeAutocomplete(dropdownEl);
    return;
  }

  stations.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'autocomplete-item';
    row.innerHTML = `<span class="autocomplete-item-name">${s.name}</span>`;
    row.addEventListener('click', () => {
      onSelect(s);
    });
    dropdownEl.appendChild(row);
  });

  dropdownEl.classList.add('open');
}

function closeAutocomplete(dropdownEl) {
  if (!dropdownEl) return;
  dropdownEl.classList.remove('open');
  dropdownEl.innerHTML = '';
}

document.addEventListener('click', (e) => {
  if (elements.autocompleteDropdown && !elements.stationInput.contains(e.target)) {
    closeAutocomplete(elements.autocompleteDropdown);
  }
  if (elements.autocompleteFromDropdown && !elements.routeFromInput.contains(e.target)) {
    closeAutocomplete(elements.autocompleteFromDropdown);
  }
  if (elements.autocompleteToDropdown && !elements.routeToInput.contains(e.target)) {
    closeAutocomplete(elements.autocompleteToDropdown);
  }
});

// 9. Auto-refresh & Countdown Ticker
function startAutoRefresh() {
  clearInterval(state.refreshTimer);
  if (state.autoRefreshInterval <= 0) {
    if (elements.refreshBar) elements.refreshBar.style.width = '100%';
    return;
  }
  state.timerRemaining = state.autoRefreshInterval;

  state.refreshTimer = setInterval(() => {
    if (state.activeView !== 'station' && state.activeView !== 'home') return;

    // Do not auto-advance when inspecting future schedule (tomorrow/calendar) on station board
    if (state.activeView === 'station' && state.scheduleFilter && state.scheduleFilter.mode !== 'now') {
      if (elements.refreshBar) elements.refreshBar.style.width = '100%';
      return;
    }

    // Check if user is actively interacting with the view
    const hasOpenDrawer = !!document.querySelector('.dep-stops-drawer:not([style*="display: none"])');
    const isAutocompleteOpen = (elements.autocompleteDropdown && elements.autocompleteDropdown.classList.contains('open')) ||
                               (elements.autocompleteFromDropdown && elements.autocompleteFromDropdown.classList.contains('open')) ||
                               (elements.autocompleteToDropdown && elements.autocompleteToDropdown.classList.contains('open'));
    const isInputFocused = document.activeElement && (document.activeElement.tagName === 'INPUT');
    const isModalOpen = !!document.querySelector('.modal-overlay.open');

    // While user is inspecting train stops, typing in search, or viewing a modal, postpone auto-refresh
    if (hasOpenDrawer || isAutocompleteOpen || isInputFocused || isModalOpen) {
      state.timerRemaining = Math.max(state.timerRemaining, 10);
      return;
    }

    state.timerRemaining -= 1;
    const progress = Math.max(0, (state.timerRemaining / state.autoRefreshInterval) * 100);
    if (elements.refreshBar) elements.refreshBar.style.width = `${progress}%`;

    if (state.timerRemaining <= 0) {
      resetRefreshTimer();
      if (state.activeView === 'station') {
        fetchDepartures(true); // background silent refresh without wiping DOM
      } else if (state.activeView === 'home') {
        renderHomeFavorites();
      }
      fetchDisruptions();
      fetchDelays();
      fetchDailyTrainsStats();
    }
  }, 1000);
}

function resetRefreshTimer() {
  state.timerRemaining = state.autoRefreshInterval;
  if (elements.refreshBar) elements.refreshBar.style.width = '100%';
}

function startCountdownTicker() {
  clearInterval(state.countdownInterval);
  state.countdownInterval = setInterval(() => {
    const badges = document.querySelectorAll('.countdown-badge[data-time]');
    badges.forEach((b) => {
      const targetTime = b.dataset.time;
      if (!targetTime) return;

      const trainTotalMin = parseTimeToMinutes(targetTime);
      if (trainTotalMin === null) return;

      const isLate = b.dataset.isLate === 'true';
      const now = new Date();
      const currentTotalMin = now.getHours() * 60 + now.getMinutes();
      let diff = trainTotalMin - currentTotalMin;
      if (now.getHours() >= 21 && (trainTotalMin / 60) <= 5) diff += 1440;
      else if (now.getHours() <= 4 && (trainTotalMin / 60) >= 22) diff -= 1440;

      if (isLate) {
        if (diff < -15) {
          b.className = 'countdown-badge departed';
          b.textContent = 'odjechał';
        } else if (diff <= 0) {
          b.className = 'countdown-badge urgent-red';
          b.textContent = 'opóźniony';
        } else if (diff < 2) {
          b.className = 'countdown-badge urgent-red';
          b.textContent = 'za 1 min';
        } else if (diff < 5) {
          b.className = 'countdown-badge warning-yellow';
          b.textContent = `za ${diff} min`;
        } else {
          b.className = 'countdown-badge normal-white';
          if (diff < 60) {
            b.textContent = `za ${diff} min`;
          } else {
            const hours = Math.floor(diff / 60);
            const mins = diff % 60;
            b.textContent = mins === 0 ? `za ${hours}h` : `za ${hours}h ${mins}m`;
          }
        }
      } else {
        if (diff < -2) {
          b.className = 'countdown-badge departed';
          b.textContent = 'odjechał';
        } else if (diff < 2) {
          b.className = 'countdown-badge departing-cyan';
          b.textContent = diff <= 0 ? 'odjazd teraz' : 'za 1 min';
        } else if (diff < 5) {
          b.className = 'countdown-badge warning-yellow';
          b.textContent = `za ${diff} min`;
        } else {
          b.className = 'countdown-badge normal-white';
          if (diff < 60) {
            b.textContent = `za ${diff} min`;
          } else {
            const hours = Math.floor(diff / 60);
            const mins = diff % 60;
            b.textContent = mins === 0 ? `za ${hours}h` : `za ${hours}h ${mins}m`;
          }
        }
      }
    });
  }, 10000);
}

// =========================================================================
// 9b. Railway Lines Search Module (Linie SKM & KM)
// =========================================================================

// Embedded fallback data ensuring 100% offline & instantaneous PWA load
let FALLBACK_LINES_DATA = [];

async function loadFallbackLinesData() {
  if (FALLBACK_LINES_DATA && FALLBACK_LINES_DATA.length > 0) return FALLBACK_LINES_DATA;
  try {
    const res = await fetch('/static/lines_data.json');
    if (res.ok) {
      FALLBACK_LINES_DATA = await res.json();
    }
  } catch (e) {
    console.warn('Fallback lines data fetch note:', e);
  }
  return FALLBACK_LINES_DATA || [];
}

async function fetchLines() {
  if (state.linesList && state.linesList.length > 0) return;
  try {
    const res = await fetch('/api/lines');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data) && data.length > 0) {
        state.linesList = data;
        return;
      }
    }
  } catch (err) {
    console.warn('Network lines fetch note:', err);
  }
  if (!FALLBACK_LINES_DATA || FALLBACK_LINES_DATA.length === 0) {
    await loadFallbackLinesData();
  }
  state.linesList = FALLBACK_LINES_DATA || [];
}

function getStationTags(stationName, index, total) {
  const tags = [];
  if (index === 0) tags.push({ text: 'Początkowa', cls: 'start' });
  else if (index === total - 1) tags.push({ text: 'Końcowa', cls: 'end' });

  const s = stationName.toLowerCase();
  if (s === 'warszawa gdańska' || s === 'warszawa śródmieście' || s === 'warszawa centralna') {
    tags.push({ text: 'Metro M1', cls: 'm1' });
  }
  if (s === 'warszawa młynów' || s === 'warszawa stadion' || s === 'warszawa wileńska') {
    tags.push({ text: 'Metro M2', cls: 'm2' });
  }
  if (s.includes('lotnisko chopina') || s === 'modlin') {
    tags.push({ text: 'Lotnisko Chopina', cls: 'airport' });
  }
  if (s === 'warszawa zachodnia' || s === 'warszawa wschodnia' || s === 'warszawa centralna') {
    tags.push({ text: 'Węzeł PKP', cls: 'hub' });
  }
  return tags;
}

function renderLinesListStep() {
  if (elements.linesListStep) elements.linesListStep.style.display = 'block';
  if (elements.lineDirectionsStep) elements.lineDirectionsStep.style.display = 'none';
  if (elements.lineStationsStep) elements.lineStationsStep.style.display = 'none';

  if (!elements.linesCardsGrid) return;
  elements.linesCardsGrid.innerHTML = '';

  const opFilter = state.linesOperatorFilter || 'all';
  const query = (elements.lineFilterInput ? elements.lineFilterInput.value : '').trim().toLowerCase();

  const lines = (state.linesList && state.linesList.length > 0) ? state.linesList : FALLBACK_LINES_DATA;

  const filtered = lines.filter((l) => {
    if (opFilter === 'skm' && l.operator.toLowerCase() !== 'skm') return false;
    if (opFilter === 'km' && l.operator.toLowerCase() !== 'km') return false;
    if (query) {
      const matchId = l.id.toLowerCase().includes(query);
      const matchName = l.name.toLowerCase().includes(query);
      const matchRoute = l.route.toLowerCase().includes(query);
      const matchVia = (l.via || '').toLowerCase().includes(query);
      return matchId || matchName || matchRoute || matchVia;
    }
    return true;
  });

  if (filtered.length === 0) {
    elements.linesCardsGrid.innerHTML = `
      <div class="state-container" style="grid-column: 1 / -1; padding: 30px 16px;">
        <div class="state-title">Brak pasujących linii</div>
        <div class="state-desc">Nie znaleziono linii kolejowej dla wybranego filtra lub wpisanej frazy.</div>
      </div>
    `;
    return;
  }

  filtered.forEach((line) => {
    const card = document.createElement('div');
    card.className = 'line-card';
    const isSkm = line.operator.toUpperCase() === 'SKM';
    const isRe = line.id.startsWith('RE');
    const isRl = line.id === 'RL';
    const badgeClass = isSkm ? 'skm' : (isRe ? 're' : (isRl ? 'rl' : 'km'));
    const opTitle = isSkm ? 'SKM Warszawa' : (isRe ? 'KM • Pociąg przyspieszony' : (isRl ? 'KM • Linia lotniskowa' : 'Koleje Mazowieckie'));
    const fastTag = isRe ? '<span class="line-fast-pill">Przyspieszony</span>' : '';

    // Disruption and delay status chip
    let disHtml = '';
    const dlInfo = (state.delayedLines || []).find(dl => dl.line === line.id);
    if (dlInfo || line.has_delay) {
      const dVal = (dlInfo && dlInfo.delay_text) || line.delay_text || 'opóźnienie';
      disHtml = `<span class="line-disruption-chip has-delay">+Δ ${dVal}</span>`;
    } else if (line.has_disruptions && line.disruptions_count > 0) {
      disHtml = `<span class="line-disruption-chip has-alert">Alert: ${formatAlertCount(line.disruptions_count)}</span>`;
    } else {
      disHtml = `<span class="line-disruption-chip ok">Ruch płynny</span>`;
    }

    card.innerHTML = `
      <div class="line-card-header">
        <div class="line-card-left">
          <span class="line-badge-lg ${badgeClass}">${line.id}</span>
          <div style="display: flex; flex-direction: column; gap: 2px;">
            <span class="line-operator-text">${opTitle}</span>
            ${fastTag}
          </div>
        </div>
        ${disHtml}
      </div>
      <div class="line-card-route">${line.route}</div>
      <div class="line-card-via">${line.via || ''}</div>
      <div class="line-card-footer">
        <span>Sprawdź kierunki i stacje</span>
        <span>➔</span>
      </div>
    `;

    card.addEventListener('click', () => {
      selectLine(line.id);
    });

    elements.linesCardsGrid.appendChild(card);
  });
}

function selectLine(lineId) {
  const lines = (state.linesList && state.linesList.length > 0) ? state.linesList : FALLBACK_LINES_DATA;
  const line = lines.find((l) => l.id.toLowerCase() === lineId.toLowerCase());
  if (!line) return;

  state.selectedLine = line;

  if (elements.linesListStep) elements.linesListStep.style.display = 'none';
  if (elements.lineDirectionsStep) elements.lineDirectionsStep.style.display = 'block';
  if (elements.lineStationsStep) elements.lineStationsStep.style.display = 'none';

  const isSkm = line.operator.toUpperCase() === 'SKM';
  const isRe = line.id.startsWith('RE');
  const isRl = line.id === 'RL';
  const badgeClass = isSkm ? 'skm' : (isRe ? 're' : (isRl ? 'rl' : 'km'));
  const opTitle = isSkm ? 'SKM Warszawa' : (isRe ? 'Koleje Mazowieckie • Pociąg Przyspieszony' : (isRl ? 'Koleje Mazowieckie • Pociąg Lotniskowy' : 'Koleje Mazowieckie'));

  // Disruptions alert box inside hero card (v0.93)
  let alertBoxHtml = '';
  if (line.has_disruptions && line.disruptions && line.disruptions.length > 0) {
    const itemsHtml = line.disruptions.map((d, dIdx) => `
      <div class="line-hero-alert-entry">
        <div class="line-hero-alert-text">
          <div class="line-hero-alert-title">${escapeHtml(d.title)}</div>
          <div class="line-hero-alert-sub">
            <span class="line-hero-alert-tag">${escapeHtml(d.source || 'KM')}</span>
            ${d.time_ago ? `<span>• ${escapeHtml(d.time_ago)}</span>` : ''}
            ${d.published_formatted ? `<span>• ${escapeHtml(d.published_formatted)}</span>` : ''}
          </div>
        </div>
        <div class="line-hero-alert-btns">
          <button type="button" class="btn-line-alert-full" data-didx="${dIdx}" title="Wyświetl pełną treść komunikatu w okienku">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
              <circle cx="12" cy="12" r="3"/>
            </svg>
            <span>Pełna treść</span>
          </button>
          ${d.url ? `
            <a href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer" class="btn-line-alert-link" title="Przejdź do oficjalnego komunikatu na stronie www" onclick="event.stopPropagation();">
              <span>Strona www</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                <polyline points="15 3 21 3 21 9"/>
                <line x1="10" y1="14" x2="21" y2="3"/>
              </svg>
            </a>
          ` : ''}
        </div>
      </div>
    `).join('');

    alertBoxHtml = `
      <div class="line-hero-alerts-wrap">
        <div class="line-hero-alerts-header">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2.2">
            <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/>
            <line x1="12" y1="9" x2="12" y2="13"/>
            <line x1="12" y1="17" x2="12.01" y2="17"/>
          </svg>
          <strong>Utrudnienia na linii (${line.disruptions.length}):</strong>
        </div>
        <div class="line-hero-alerts-items">
          ${itemsHtml}
        </div>
      </div>
    `;
  }

  if (elements.lineHeroCard) {
    elements.lineHeroCard.innerHTML = `
      <div class="line-hero-top">
        <span class="line-badge-lg ${badgeClass}">${line.id}</span>
        <div class="line-hero-titles">
          <h2>${line.name}</h2>
          <span>${opTitle}</span>
        </div>
      </div>
      <div class="line-hero-route-box">
        <div class="line-hero-route-title">${line.route}</div>
        <div class="line-hero-via-text">${line.via || ''}</div>
      </div>
      ${line.description ? `<p class="line-hero-desc">${line.description}</p>` : ''}
      ${alertBoxHtml}
    `;

    // Wire buttons to open full disruption details
    const fullBtns = elements.lineHeroCard.querySelectorAll('.btn-line-alert-full');
    fullBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const didx = parseInt(btn.dataset.didx, 10);
        const dis = line.disruptions && line.disruptions[didx];
        if (dis) {
          showDisruptionDetail(dis);
        }
      });
    });
  }

  if (elements.lineDirectionsGrid) {
    elements.lineDirectionsGrid.innerHTML = '';
    (line.directions || []).forEach((dir, idx) => {
      const dirCard = document.createElement('div');
      dirCard.className = 'line-dir-card';
      const stCount = dir.stations ? dir.stations.length : 0;

      dirCard.innerHTML = `
        <div class="line-dir-header">
          <span class="line-dir-badge">Kierunek ${idx + 1}</span>
          <span class="line-dir-stations-count">${stCount} stacji</span>
        </div>
        <div class="line-dir-name">
          <span class="line-dir-arrow-symbol">➔</span>
          <span>${dir.direction}</span>
        </div>
        <div class="line-dir-summary">${dir.summary || `${dir.from} ➔ ${dir.to}`}</div>
        <div class="line-dir-action">
          <span>Wybierz ten kierunek</span>
          <span>➔</span>
        </div>
      `;

      dirCard.addEventListener('click', () => {
        selectDirection(dir.id);
      });

      elements.lineDirectionsGrid.appendChild(dirCard);
    });
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function selectDirection(dirId) {
  if (!state.selectedLine) return;
  const dir = (state.selectedLine.directions || []).find((d) => d.id === dirId) || (state.selectedLine.directions || [])[0];
  if (!dir) return;

  state.selectedDirection = dir;

  if (elements.linesListStep) elements.linesListStep.style.display = 'none';
  if (elements.lineDirectionsStep) elements.lineDirectionsStep.style.display = 'none';
  if (elements.lineStationsStep) elements.lineStationsStep.style.display = 'block';

  const isSkm = state.selectedLine.operator.toUpperCase() === 'SKM';
  const lineId = String(state.selectedLine.id || '').toUpperCase();
  const isRe = lineId.startsWith('RE');
  const isRl = lineId === 'RL';
  const badgeClass = isSkm ? 'skm' : (isRe ? 're' : (isRl ? 'rl' : 'km'));

  if (elements.lineDirectionSummaryCard) {
    elements.lineDirectionSummaryCard.innerHTML = `
      <div class="summary-left-group">
        <span class="line-badge-lg ${badgeClass}">${state.selectedLine.id}</span>
        <div class="summary-details">
          <h3>➔ ${dir.direction}</h3>
          <p>${dir.from} ➔ ${dir.to} • ${dir.stations ? dir.stations.length : 0} stacji</p>
        </div>
      </div>
    `;
  }

  if (elements.lineStationsTimeline) {
    elements.lineStationsTimeline.innerHTML = '';
    const stations = dir.stations || [];
    const total = stations.length;

    stations.forEach((stName, idx) => {
      const row = document.createElement('div');
      const isStart = idx === 0;
      const isEnd = idx === total - 1;
      const sLower = stName.toLowerCase();
      const isHub = sLower.includes('zachodnia') || sLower.includes('wschodnia') || sLower.includes('centralna') || sLower.includes('gdańska') || sLower.includes('młynów') || sLower.includes('służewiec');

      row.className = `timeline-station-row ${isStart ? 'start-station' : ''} ${isEnd ? 'end-station' : ''} ${isHub ? 'hub-station' : ''}`;

      const tags = getStationTags(stName, idx, total);
      const tagsHtml = tags.map(t => `<span class="timeline-chip ${t.cls}">${t.text}</span>`).join('');
      const isFav = isStationFavorite(stName);
      const favBadgeHtml = isFav ? `<span class="train-fav-badge timeline-station-fav" role="button" tabindex="0" title="Stacja w Twoich ulubionych (${escapeHtml(stName)}) - kliknij, aby usunąć">★</span>` : '';

      row.innerHTML = `
        <div class="timeline-track-col">
          <div class="timeline-v-line-top" style="${isStart ? 'visibility: hidden;' : ''}"></div>
          <div class="timeline-track-dot"></div>
          <div class="timeline-v-line-bottom" style="${isEnd ? 'visibility: hidden;' : ''}"></div>
        </div>
        <div class="timeline-station-content">
          <div class="timeline-station-info">
            <div class="timeline-station-name-wrap">
              <span class="timeline-station-index">${idx + 1}.</span>
              <span class="timeline-station-name">${stName}</span>
              ${favBadgeHtml}
            </div>
            ${tagsHtml ? `<div class="timeline-tags-row">${tagsHtml}</div>` : ''}
          </div>
          <div class="timeline-open-pill">
            <span>Rozkład</span>
            <span>➔</span>
          </div>
        </div>
      `;

      const favBadge = row.querySelector('.timeline-station-fav');
      if (favBadge) {
        favBadge.addEventListener('click', (e) => {
          e.stopPropagation();
          e.preventDefault();
          toggleFavoriteStation(stName);
          renderLineStationsStep(state.selectedDirection);
        });
      }

      row.addEventListener('click', () => {
        selectStationFromLine(stName);
      });

      elements.lineStationsTimeline.appendChild(row);
    });
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function selectStationFromLine(stationName) {
  if (!state.selectedLine || !state.selectedDirection) return;
  state.lineContextStation = {
    lineId: state.selectedLine.id,
    dirName: state.selectedDirection.direction,
    stationName: stationName
  };
  await setStation(stationName);
  switchView('station');
}

function returnToLineStations() {
  switchView('lines');
  // Ensure step 3 (timeline) is shown
  if (elements.linesListStep) elements.linesListStep.style.display = 'none';
  if (elements.lineDirectionsStep) elements.lineDirectionsStep.style.display = 'none';
  if (elements.lineStationsStep) elements.lineStationsStep.style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// 10. Event Listeners Setup
function setupEventListeners() {
  // Primary Navigation (Desktop top nav + Mobile bottom nav)
  document.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const targetView = btn.dataset.navView;
      if (targetView) {
        closeAllModals();
        switchView(targetView);
      }
    });
  });

  // Brand Logo -> Go to Home Choice Screen
  if (elements.brandBtn) {
    elements.brandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeAllModals();
      switchView('home');
      triggerHalloweenSpook();
    });
  }

  // Home Choice Card 1: Przejazd ze stacji A do B
  if (elements.btnChooseRoute) {
    elements.btnChooseRoute.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('route');
    });
  }

  // Home Choice Card 2: Szukaj linii kolejowej
  if (elements.btnChooseLine) {
    elements.btnChooseLine.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('lines');
    });
  }

  // Home Choice Card 3: Rozkład stacji kolejowej
  if (elements.btnChooseStation) {
    elements.btnChooseStation.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('station');
    });
  }

  // Home Choice Card 4: Radar trasy A -> B
  if (elements.btnChooseRouteWatch) {
    elements.btnChooseRouteWatch.addEventListener('click', (e) => {
      e.preventDefault();
      openRouteWatchModal();
    });
  }

  // Przycisk "Śledź" w widoku Planera A -> B
  if (elements.routeWatchFromPlannerBtn) {
    elements.routeWatchFromPlannerBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const fromVal = elements.routeFromInput ? elements.routeFromInput.value.trim() : '';
      const toVal = elements.routeToInput ? elements.routeToInput.value.trim() : '';
      openRouteWatchModal(fromVal, toVal, state.routeFrom?.id || '', state.routeTo?.id || '');
    });
  }

  // Manage favorites button on Home dominant board
  if (elements.homeFavManageBtn) {
    elements.homeFavManageBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openFavoritesModal();
    });
  }

  // Daily stats operator switcher
  if (elements.statsOpBtns) {
    elements.statsOpBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        state.statsTrainsOperator = btn.dataset.statsOp || 'all';
        renderDailyTrainsStats();
      });
    });
  }

  // 11. Auto-powrót do ekranu głównego po nieobecności dłuższej niż 5 minut
  const INACTIVITY_RETURN_TIMEOUT_MS = 5 * 60 * 1000; // 5 minut
  let lastTabHiddenTime = parseInt(sessionStorage.getItem('kolej_tab_hidden_time') || '0', 10);

  function markTabHidden() {
    lastTabHiddenTime = Date.now();
    sessionStorage.setItem('kolej_tab_hidden_time', String(lastTabHiddenTime));
  }

  function handleTabReturned() {
    const hiddenAt = lastTabHiddenTime || parseInt(sessionStorage.getItem('kolej_tab_hidden_time') || '0', 10);
    if (hiddenAt > 0) {
      const elapsed = Date.now() - hiddenAt;
      if (elapsed >= INACTIVITY_RETURN_TIMEOUT_MS) {
        // Zamknij ewentualnie otwarte modale
        closeSettingsModal();
        closeChangelogModal();
        closeTechSpecModal(false);
        closeDisruptionsModal();
        closeDisruptionDetailModal();
        closeMapModal();
        if (elements.notifyModal) elements.notifyModal.classList.remove('open');

        // Powrót do ekranu głównego
        switchView('home');

        // Odśwież dane utrudnień i statystyk w tle
        fetchDisruptions().catch(() => {});
  fetchDelays().catch(() => {});
  startDelaysPolling();
        syncServerTime().catch(() => {});
  fetchDailyTrainsStats().catch(() => {});
      }
    }
    lastTabHiddenTime = 0;
    sessionStorage.removeItem('kolej_tab_hidden_time');
  }

  function pauseBackgroundTimers() {
    if (state.refreshTimer) {
      clearInterval(state.refreshTimer);
      state.refreshTimer = null;
    }
    if (state.countdownInterval) {
      clearInterval(state.countdownInterval);
      state.countdownInterval = null;
    }
    if (liveTrainInterval) {
      clearInterval(liveTrainInterval);
      liveTrainInterval = null;
    }
  }

  function resumeBackgroundTimers() {
    if (state.theme === 'halloween' && !isHalloweenActive()) {
      applyTheme(localStorage.getItem('kolej_theme_saved_pre_halloween') || 'cyber-dark');
    }
    startCountdownTicker();
    if (state.activeView === 'station' && state.currentStation && state.currentStation.name) {
      fetchDepartures(true);
      startAutoRefresh();
    } else if (state.activeView === 'home') {
      renderHomeFavorites();
      fetchDisruptions().catch(() => {});
      fetchDelays().catch(() => {});
      startDelaysPolling();
      fetchDailyTrainsStats().catch(() => {});
      startAutoRefresh();
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      markTabHidden();
      pauseBackgroundTimers();
    } else if (document.visibilityState === 'visible') {
      handleTabReturned();
      resumeBackgroundTimers();
    }
  });

  window.addEventListener('blur', () => {
    if (!lastTabHiddenTime) markTabHidden();
  });

  window.addEventListener('focus', () => {
    if (document.visibilityState === 'visible') {
      handleTabReturned();
    }
  });

  // Disruption Detail Modal Listeners (v0.93)
  if (elements.closeDisruptionDetailModalBtn) {
    elements.closeDisruptionDetailModalBtn.addEventListener('click', closeDisruptionDetailModal);
  }
  if (elements.closeDisruptionDetailActionBtn) {
    elements.closeDisruptionDetailActionBtn.addEventListener('click', closeDisruptionDetailModal);
  }
  if (elements.disruptionDetailModal) {
    elements.disruptionDetailModal.addEventListener('click', (e) => {
      if (e.target === elements.disruptionDetailModal) {
        closeDisruptionDetailModal();
      }
    });
  }

  // Home disruption notice banner (Komunikaty i zdarzenia w ruchu)
  if (elements.homeDisruptionsNotice) {
    elements.homeDisruptionsNotice.addEventListener('click', (e) => {
      e.preventDefault();
      openDisruptionsModal('notices');
    });
  }

  // Home delays card (Bieżące opóźnienia pociągów)
  if (elements.homeDelaysCard) {
    elements.homeDelaysCard.addEventListener('click', (e) => {
      e.preventDefault();

      // If user clicked on a specific station item
      const stItem = e.target.closest('.home-delays-station-item');
      if (stItem && stItem.dataset.station) {
        state.delaysSubView = 'stations';
        state.delaysSelectedStation = stItem.dataset.station;
        openDisruptionsModal('delays');
        return;
      }

      // If user clicked on the station column
      const stCol = e.target.closest('.home-delays-col-stations');
      if (stCol) {
        state.delaysSubView = 'stations';
        state.delaysSelectedStation = 'all';
        openDisruptionsModal('delays');
        return;
      }

      // If user clicked on a train item
      const trItem = e.target.closest('.home-delays-train-item');
      if (trItem) {
        state.delaysSubView = 'lines';
        openDisruptionsModal('delays');
        return;
      }

      state.delaysSubView = state.delaysSubView || 'lines';
      openDisruptionsModal('delays');
    });
  }

  // Modal tab button click listeners
  if (elements.tabBtnNotices) {
    elements.tabBtnNotices.addEventListener('click', (e) => {
      e.preventDefault();
      state.disruptionsActiveTab = 'notices';
      updateDisruptionsTabsUI();
      renderDisruptionsModalContent();
    });
  }
  if (elements.tabBtnDelays) {
    elements.tabBtnDelays.addEventListener('click', (e) => {
      e.preventDefault();
      state.disruptionsActiveTab = 'delays';
      updateDisruptionsTabsUI();
      renderDisruptionsModalContent();
    });
  }

  // Station View Navigation
  if (elements.stationBackHomeBtn) {
    elements.stationBackHomeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('home');
    });
  }

  if (elements.stationSwitchToRouteBtn) {
    elements.stationSwitchToRouteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('route');
    });
  }

  if (elements.stationSwitchToLinesBtn) {
    elements.stationSwitchToLinesBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('lines');
    });
  }

  // Contextual back to line timeline button in station view
  if (elements.stationBackToLineBtn) {
    elements.stationBackToLineBtn.addEventListener('click', (e) => {
      e.preventDefault();
      returnToLineStations();
    });
  }

  // Route View Navigation
  if (elements.routeBackHomeBtn) {
    elements.routeBackHomeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('home');
    });
  }

  if (elements.routeSwitchToStationBtn) {
    elements.routeSwitchToStationBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('station');
    });
  }

  if (elements.routeSwitchToLinesBtn) {
    elements.routeSwitchToLinesBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('lines');
    });
  }

  // Lines View Navigation
  if (elements.linesBackHomeBtn) {
    elements.linesBackHomeBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('home');
    });
  }

  if (elements.linesSwitchToStationBtn) {
    elements.linesSwitchToStationBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('station');
    });
  }

  if (elements.linesSwitchToRouteBtn) {
    elements.linesSwitchToRouteBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('route');
    });
  }

  // Step 2 & 3 back buttons inside lines view
  if (elements.lineBackToListBtn) {
    elements.lineBackToListBtn.addEventListener('click', (e) => {
      e.preventDefault();
      renderLinesListStep();
    });
  }

  if (elements.lineBackToDirsBtn) {
    elements.lineBackToDirsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (state.selectedLine) {
        selectLine(state.selectedLine.id);
      } else {
        renderLinesListStep();
      }
    });
  }

  // Lines View Operator Toggle Pills
  if (elements.linesOpPills && elements.linesOpPills.length > 0) {
    elements.linesOpPills.forEach((pill) => {
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        elements.linesOpPills.forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        state.linesOperatorFilter = pill.dataset.op || 'all';
        renderLinesListStep();
      });
    });
  }

  // Lines View Filter Search Input
  if (elements.lineFilterInput) {
    elements.lineFilterInput.addEventListener('input', () => {
      renderLinesListStep();
    });
  }

  if (elements.routeSwitchToStationBtn) {
    elements.routeSwitchToStationBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('station');
    });
  }

  // Route Favorite Button
  if (elements.routeFavBtn) {
    elements.routeFavBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const fromSt = elements.routeFromInput ? elements.routeFromInput.value.trim() : '';
      const toSt = elements.routeToInput ? elements.routeToInput.value.trim() : '';
      toggleFavoriteRoute(fromSt, toSt);
    });
  }

  // Swap Stations in Route Form
  if (elements.routeSwapBtn) {
    elements.routeSwapBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const currentFrom = elements.routeFromInput.value;
      const currentTo = elements.routeToInput.value;
      elements.routeFromInput.value = currentTo;
      elements.routeToInput.value = currentFrom;

      const tempRoute = { ...state.routeFrom };
      state.routeFrom = { ...state.routeTo };
      state.routeTo = tempRoute;

      localStorage.setItem('kolej_route_from_name', elements.routeFromInput.value);
      localStorage.setItem('kolej_route_to_name', elements.routeToInput.value);

      if (elements.routeFromInput.value && elements.routeToInput.value) {
        fetchRouteConnections();
      }
    });
  }

  // Route Search Button
  if (elements.routeSearchBtn) {
    elements.routeSearchBtn.addEventListener('click', (e) => {
      e.preventDefault();
      fetchRouteConnections();
    });
  }

  // Route Sample Pills
  elements.routeSamplePills.forEach((pill) => {
    pill.addEventListener('click', (e) => {
      e.preventDefault();
      const fromSt = pill.dataset.from;
      const toSt = pill.dataset.to;
      if (elements.routeFromInput) elements.routeFromInput.value = fromSt;
      if (elements.routeToInput) elements.routeToInput.value = toSt;
      state.routeFrom.name = fromSt;
      state.routeTo.name = toSt;
      localStorage.setItem('kolej_route_from_name', fromSt);
      localStorage.setItem('kolej_route_to_name', toSt);
      fetchRouteConnections();
    });
  });

  // Autocomplete setup for Station View
  setupAutocomplete(elements.stationInput, elements.autocompleteDropdown, (s) => {
    setStation(s.name, s.id);
  });

  // Autocomplete setup for Route View (From)
  setupAutocomplete(elements.routeFromInput, elements.autocompleteFromDropdown, (s) => {
    state.routeFrom = { name: s.name, id: s.id };
    localStorage.setItem('kolej_route_from_name', s.name);
    localStorage.setItem('kolej_route_from_id', s.id);
  });

  // Autocomplete setup for Route View (To)
  setupAutocomplete(elements.routeToInput, elements.autocompleteToDropdown, (s) => {
    state.routeTo = { name: s.name, id: s.id };
    localStorage.setItem('kolej_route_to_name', s.name);
    localStorage.setItem('kolej_route_to_id', s.id);
  });

  // Operator Filters in Station View
  elements.filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      elements.filterButtons.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.operatorFilter = btn.dataset.filter;
      localStorage.setItem('kolej_operator_filter', state.operatorFilter);
      fetchDepartures();
    });
  });

  // Refresh Button
  if (elements.refreshBtn) {
    elements.refreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      resetRefreshTimer();
      if (state.activeView === 'station') {
        fetchDepartures();
      } else if (state.activeView === 'route') {
        fetchRouteConnections();
      }
      fetchDisruptions();
      fetchDelays();
    });
  }

  // Disruptions Banner Click to open modal
  if (elements.disruptionCard) {
    elements.disruptionCard.addEventListener('click', (e) => {
      e.preventDefault();
      openDisruptionsModal();
    });
  }

  // Disruptions Modal Close handlers
  if (elements.closeDisruptionsModalBtn) {
    elements.closeDisruptionsModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeDisruptionsModal();
    });
  }

  if (elements.disruptionsModal) {
    elements.disruptionsModal.addEventListener('click', (e) => {
      if (e.target === elements.disruptionsModal) {
        closeDisruptionsModal();
      }
    });
  }

  // Modal Open/Close (Notify Modal)
  if (elements.notifyBtn) {
    elements.notifyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openNotifyModal();
    });
  }

  if (elements.closeModalBtn) {
    elements.closeModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeNotifyModal();
    });
  }

  if (elements.notifyModal) {
    elements.notifyModal.addEventListener('click', (e) => {
      if (e.target === elements.notifyModal) {
        closeNotifyModal();
      }
    });
  }

  // Favorites Modal Open/Close (Header Quick Access)
  if (elements.favHeaderBtn) {
    elements.favHeaderBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openFavoritesModal();
    });
  }

  if (elements.closeFavoritesModalBtn) {
    elements.closeFavoritesModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeFavoritesModal();
    });
  }

  if (elements.favoritesModal) {
    elements.favoritesModal.addEventListener('click', (e) => {
      if (e.target === elements.favoritesModal) closeFavoritesModal();
    });
  }

  // Settings Modal Open/Close
  if (elements.settingsBtn) {
    elements.settingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openSettingsModal();
    });
  }

  if (elements.closeSettingsModalBtn) {
    elements.closeSettingsModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeSettingsModal();
    });
  }

  if (elements.settingsModal) {
    elements.settingsModal.addEventListener('click', (e) => {
      if (e.target === elements.settingsModal) closeSettingsModal();
    });
  }

  // Changelog Modal Open/Close
  if (elements.versionBadge) {
    elements.versionBadge.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openChangelogModal();
    });
  }

  if (elements.footerVersionBtn) {
    elements.footerVersionBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openChangelogModal();
    });
  }

  if (elements.openChangelogBtn) {
    elements.openChangelogBtn.addEventListener('click', (e) => {
      e.preventDefault();
      openChangelogModal();
    });
  }

  if (elements.openChangelogFromSettingsBtn) {
    elements.openChangelogFromSettingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeSettingsModal(false);
      openChangelogModal();
    });
  }

  if (elements.openTechSpecFromSettingsBtn) {
    elements.openTechSpecFromSettingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeSettingsModal(false);
      openTechSpecModal();
    });
  }

  const btnForceAppUpdate = document.getElementById('btnForceAppUpdate');
  if (btnForceAppUpdate) {
    btnForceAppUpdate.addEventListener('click', async (e) => {
      e.preventDefault();
      btnForceAppUpdate.disabled = true;
      btnForceAppUpdate.textContent = 'Czyszczenie pamięci...'
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const registrations = await navigator.serviceWorker.getRegistrations();
          for (let r of registrations) {
            await r.unregister();
          }
        }
      } catch (err) {
        console.error('Błąd czyszczenia cache:', err);
      }
      showToast('Pamięć podręczna wyczyszczona. Przeładowywanie...', 'info');
      setTimeout(() => {
        window.location.href = window.location.pathname + '?reload=' + Date.now();
      }, 500);
    });
  }

  if (elements.openNotifyFromSettingsBtn) {
    elements.openNotifyFromSettingsBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeSettingsModal(false);
      openNotifyModal();
    });
  }

  if (elements.closeChangelogModalBtn) {
    elements.closeChangelogModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeChangelogModal();
    });
  }

  if (elements.changelogModal) {
    elements.changelogModal.addEventListener('click', (e) => {
      if (e.target === elements.changelogModal) closeChangelogModal();
    });
  }

  // Tech Spec Modal
  if (elements.closeTechSpecModalBtn) {
    elements.closeTechSpecModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeTechSpecModal();
    });
  }

  if (elements.techSpecModal) {
    elements.techSpecModal.addEventListener('click', (e) => {
      if (e.target === elements.techSpecModal) closeTechSpecModal();
    });
  }

  // Map Modal
  if (elements.closeMapModalBtn) {
    elements.closeMapModalBtn.addEventListener('click', (e) => {
      e.preventDefault();
      closeMapModal();
    });
  }

  if (elements.mapModal) {
    elements.mapModal.addEventListener('click', (e) => {
      if (e.target === elements.mapModal) closeMapModal();
    });
  }

  // Update Splash Skip
  if (elements.updateSkipBtn) {
    elements.updateSkipBtn.addEventListener('click', (e) => {
      e.preventDefault();
      finishUpdateSplash();
    });
  }

  // Route A -> B Header Map button
  if (elements.routeMapAllBtn) {
    elements.routeMapAllBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const f = elements.routeFromInput ? elements.routeFromInput.value.trim() : state.routeFrom.name;
      const t = elements.routeToInput ? elements.routeToInput.value.trim() : state.routeTo.name;
      let stops = [];
      let firstConn = null;
      if (state.connections && state.connections.length > 0) {
        firstConn = state.connections[0];
        if (firstConn.stops && firstConn.stops.length > 0) {
          stops = firstConn.stops;
        }
      }
      openInAppMapModal(stops, `Trasa pociągu: ${f} ➔ ${t}`, {
        operator: (firstConn && firstConn.operator) || 'KM',
        line: (firstConn && firstConn.line) || '',
        delay: (firstConn && firstConn.delay_minutes) || 0,
        carrier: (firstConn && firstConn.carrier) || '',
        from: f,
        to: t,
        details_link: firstConn && firstConn.details_link,
        fullStops: (firstConn && firstConn.fullStops) || null
      });
    });
  }

  // Theme selector cards
  const themeCardElements = document.querySelectorAll('.theme-card');
  themeCardElements.forEach((c) => {
    c.addEventListener('click', () => {
      if (isHalloweenActive()) {
        showToast('Motyw Halloween jest aktywny w sezonie do 2 listopada 23:59!');
        return;
      }
      if (c.dataset.theme === 'halloween') return;
      applyTheme(c.dataset.theme);
    });
  });

  // Global Escape key closes any open modal without reopening changelog
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (elements.updateSplashModal && elements.updateSplashModal.classList.contains('open')) {
        if (splashInterval) {
          clearInterval(splashInterval);
          splashInterval = null;
        }
        elements.updateSplashModal.classList.remove('open');
        document.body.style.overflow = '';
        localStorage.setItem('kolej_last_seen_version', CURRENT_APP_VERSION);
      }
      if (isAnyModalOpen()) {
        closeTopModal();
      }
    }
  });

  // Mobile & PWA System Back Button Handling (History API)
  window.addEventListener('popstate', async (e) => {
    if (isAnyModalOpen()) {
      closeTopModal();
      return;
    }
    if (e.state && e.state.type === 'view') {
      if (e.state.view === 'station' && e.state.stationName && e.state.stationName !== state.currentStation.name) {
        state.lineContextStation = null;
        await setStation(e.state.stationName);
      }
      switchView(e.state.view, false);
    } else {
      switchView('home', false);
    }
  });

  // Push Toggle
  if (elements.pushToggle) {
    elements.pushToggle.addEventListener('change', (e) => {
      handlePushToggle(e.target.checked);
    });
  }

  // Save Observed Lines
  if (elements.saveLinesBtn) {
    elements.saveLinesBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      await savePushToServer();
      showPushStatus('Zapisano obserwowane linie!', 'success');
      updateNotifyBadge(elements.pushToggle ? elements.pushToggle.checked : false);
      setTimeout(() => {
        if (elements.notifyModal) elements.notifyModal.classList.remove('open');
      }, 700);
    });
  }

  // Test Push
  if (elements.testPushBtn) {
    elements.testPushBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      await sendTestPushAlert(showPushStatus);
    });
  }

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    if (elements.installBanner) elements.installBanner.classList.add('visible');
  });

  if (elements.installBtn) {
    elements.installBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      if (state.deferredPrompt) {
        state.deferredPrompt.prompt();
        await state.deferredPrompt.userChoice;
        state.deferredPrompt = null;
        if (elements.installBanner) elements.installBanner.classList.remove('visible');
      }
    });
  }

  // Initial Filter State
  elements.filterButtons.forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === state.operatorFilter);
  });

  // Initialize DateTime Widget & Favorites Modal Search & Onboarding Wizard
  initDateTimeWidget();
  initFavoritesModalSearch();
  initOnboardingWizard();
}

// =========================================
// DATETIME PICKER WIDGET LOGIC (STATION)
// =========================================

function init24hTimePicker(prefix = 'dt') {
  const hSel = document.getElementById(`${prefix}HourSelect`);
  const mSel = document.getElementById(`${prefix}MinuteSelect`);
  const tInput = document.getElementById(`${prefix}TimeInput`);
  if (!hSel || !mSel || !tInput) return;

  if (hSel.options.length === 0) {
    for (let h = 0; h < 24; h++) {
      const opt = document.createElement('option');
      const val = String(h).padStart(2, '0');
      opt.value = val;
      opt.textContent = val;
      hSel.appendChild(opt);
    }
  }

  if (mSel.options.length === 0) {
    for (let m = 0; m < 60; m++) {
      const opt = document.createElement('option');
      const val = String(m).padStart(2, '0');
      opt.value = val;
      opt.textContent = val;
      mSel.appendChild(opt);
    }
  }

  const syncHidden = () => {
    const h = hSel.value || '12';
    const m = mSel.value || '00';
    tInput.value = `${h}:${m}`;
  };

  hSel.addEventListener('change', syncHidden);
  mSel.addEventListener('change', syncHidden);
}

function set24hTime(timeStr, prefix = 'dt') {
  const hSel = document.getElementById(`${prefix}HourSelect`);
  const mSel = document.getElementById(`${prefix}MinuteSelect`);
  const tInput = document.getElementById(`${prefix}TimeInput`);
  if (!timeStr || !timeStr.includes(':')) return;
  const parts = timeStr.split(':');
  const h = String(parseInt(parts[0], 10) || 0).padStart(2, '0');
  const m = String(parseInt(parts[1], 10) || 0).padStart(2, '0');
  if (hSel) hSel.value = h;
  if (mSel) mSel.value = m;
  if (tInput) tInput.value = `${h}:${m}`;
}

function initDateTimeWidget() {
  const configs = [
    { prefix: 'dt', kind: 'station', labelPrefix: 'Odjazdy' },
    { prefix: 'routeDt', kind: 'route', labelPrefix: 'Połączenia' }
  ];

  configs.forEach(cfg => init24hTimePicker(cfg.prefix));

  const getCurrentTimeStr = () => {
    const d = getPolandNow();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const getEls = (prefix) => ({
    btnNow: document.getElementById(`${prefix}BtnNow`),
    btnToday: document.getElementById(`${prefix}BtnToday`),
    btnTomorrow: document.getElementById(`${prefix}BtnTomorrow`),
    btnCustom: document.getElementById(`${prefix}BtnCustom`),
    inputsPanel: document.getElementById(`${prefix}InputsPanel`),
    dateInput: document.getElementById(`${prefix}DateInput`),
    timeInput: document.getElementById(`${prefix}TimeInput`),
    applyBtn: document.getElementById(`${prefix}ApplyBtn`),
    cancelBtn: document.getElementById(`${prefix}CancelBtn`),
    activeBanner: document.getElementById(`${prefix}ActiveBanner`),
    bannerText: document.getElementById(`${prefix}BannerText`),
    bannerResetBtn: document.getElementById(`${prefix}BannerResetBtn`)
  });

  const updateAllWidgetsUI = () => {
    const mode = state.scheduleFilter.mode;
    const isCustom = mode !== 'now';

    configs.forEach((cfg) => {
      const ui = getEls(cfg.prefix);
      if (ui.btnNow) ui.btnNow.classList.toggle('active', mode === 'now');
      if (ui.btnToday) ui.btnToday.classList.toggle('active', mode === 'today');
      if (ui.btnTomorrow) ui.btnTomorrow.classList.toggle('active', mode === 'tomorrow');
      if (ui.btnCustom) ui.btnCustom.classList.toggle('active', mode === 'custom');

      if (isCustom && state.scheduleFilter.date && state.scheduleFilter.time) {
        if (ui.dateInput) ui.dateInput.value = state.scheduleFilter.date;
        if (ui.timeInput) ui.timeInput.value = state.scheduleFilter.time;
        set24hTime(state.scheduleFilter.time, cfg.prefix);
      }

      if (ui.activeBanner && ui.bannerText) {
        if (isCustom) {
          ui.activeBanner.style.display = 'flex';
          let dayLabel = state.scheduleFilter.date;
          if (mode === 'tomorrow') {
            dayLabel = `Jutro (${state.scheduleFilter.date})`;
          } else if (mode === 'today') {
            dayLabel = `Dziś (${state.scheduleFilter.date})`;
          }
          ui.bannerText.textContent = `${cfg.labelPrefix}: ${dayLabel} od godz. ${state.scheduleFilter.time}`;
        } else {
          ui.activeBanner.style.display = 'none';
        }
      }
    });
  };

  const setFilterMode = (mode, date, time, sourceKind) => {
    state.scheduleFilter = { mode, date, time };
    updateAllWidgetsUI();
    configs.forEach((cfg) => {
      const ui = getEls(cfg.prefix);
      if (ui.inputsPanel) ui.inputsPanel.style.display = 'none';
    });

    if (sourceKind === 'route') {
      const fromVal = elements.routeFromInput ? elements.routeFromInput.value.trim() : '';
      const toVal = elements.routeToInput ? elements.routeToInput.value.trim() : '';
      if (fromVal && toVal) {
        fetchRouteConnections();
      }
    } else {
      fetchDepartures();
    }
  };

  configs.forEach((cfg) => {
    const ui = getEls(cfg.prefix);
    if (!ui.btnNow && !ui.btnCustom) return;

    if (ui.btnNow) {
      ui.btnNow.addEventListener('click', () => setFilterMode('now', null, null, cfg.kind));
    }

    if (ui.btnToday) {
      ui.btnToday.addEventListener('click', () => {
        const today = getPolandDateStr(0);
        const curTime = getCurrentTimeStr();
        if (ui.dateInput) ui.dateInput.value = today;
        if (ui.timeInput) ui.timeInput.value = curTime;
        set24hTime(curTime, cfg.prefix);
        setFilterMode('today', today, curTime, cfg.kind);
      });
    }

    if (ui.btnTomorrow) {
      ui.btnTomorrow.addEventListener('click', () => {
        const tomorrow = getPolandDateStr(1);
        const defaultTime = getCurrentTimeStr();
        if (ui.dateInput) ui.dateInput.value = tomorrow;
        if (ui.timeInput) ui.timeInput.value = defaultTime;
        set24hTime(defaultTime, cfg.prefix);
        setFilterMode('tomorrow', tomorrow, defaultTime, cfg.kind);
      });
    }

    if (ui.btnCustom) {
      ui.btnCustom.addEventListener('click', () => {
        if (ui.inputsPanel) {
          const isOpen = ui.inputsPanel.style.display !== 'none';
          ui.inputsPanel.style.display = isOpen ? 'none' : 'flex';
        }
        if (ui.dateInput && !ui.dateInput.value) ui.dateInput.value = getPolandDateStr(1);
        if (ui.timeInput && !ui.timeInput.value) ui.timeInput.value = getCurrentTimeStr();
        set24hTime(ui.timeInput ? ui.timeInput.value : getCurrentTimeStr(), cfg.prefix);
      });
    }

    if (ui.applyBtn) {
      ui.applyBtn.addEventListener('click', () => {
        const dVal = ui.dateInput ? ui.dateInput.value : '';
        const tVal = ui.timeInput ? ui.timeInput.value : '';
        if (!dVal || !tVal) {
          alert('Podaj datę i godzinę.');
          return;
        }
        const today = getPolandDateStr(0);
        const tomorrow = getPolandDateStr(1);
        let m = 'custom';
        if (dVal === today) m = 'today';
        else if (dVal === tomorrow) m = 'tomorrow';

        setFilterMode(m, dVal, tVal, cfg.kind);
      });
    }

    if (ui.cancelBtn) {
      ui.cancelBtn.addEventListener('click', () => {
        if (ui.inputsPanel) ui.inputsPanel.style.display = 'none';
      });
    }

    if (ui.bannerResetBtn) {
      ui.bannerResetBtn.addEventListener('click', () => {
        setFilterMode('now', null, null, cfg.kind);
      });
    }
  });
}

// =========================================
// FAVORITES MODAL STATION SEARCH LOGIC
// =========================================
function initFavoritesModalSearch() {
  if (!elements.favModalStationSearch) return;

  let searchTimeout = null;

  elements.favModalStationSearch.addEventListener('input', (e) => {
    const q = e.target.value.trim();
    if (elements.favModalClearSearch) {
      elements.favModalClearSearch.style.display = q.length > 0 ? 'block' : 'none';
    }

    if (searchTimeout) clearTimeout(searchTimeout);

    if (q.length < 2) {
      if (elements.favModalSearchResults) {
        elements.favModalSearchResults.style.display = 'none';
        elements.favModalSearchResults.innerHTML = '';
      }
      return;
    }

    searchTimeout = setTimeout(async () => {
      try {
        const resp = await fetch(`/api/stations?q=${encodeURIComponent(q)}`);
        if (!resp.ok) return;
        const stations = await resp.json();
        renderFavSearchResults(stations, q);
      } catch (err) {
        console.warn('Favorite station search error:', err);
      }
    }, 180);
  });

  if (elements.favModalClearSearch) {
    elements.favModalClearSearch.addEventListener('click', () => {
      elements.favModalStationSearch.value = '';
      elements.favModalClearSearch.style.display = 'none';
      if (elements.favModalSearchResults) {
        elements.favModalSearchResults.style.display = 'none';
        elements.favModalSearchResults.innerHTML = '';
      }
      elements.favModalStationSearch.focus();
    });
  }
}

function renderFavSearchResults(stations, query) {
  if (!elements.favModalSearchResults) return;

  if (!stations || stations.length === 0) {
    elements.favModalSearchResults.style.display = 'block';
    elements.favModalSearchResults.innerHTML = `
      <div style="padding: 10px 12px; font-size: 0.84rem; color: var(--text-muted); text-align: center;">
        Nie znaleziono stacji dla „${escapeHtml(query)}”
      </div>
    `;
    return;
  }

  elements.favModalSearchResults.style.display = 'flex';
  elements.favModalSearchResults.innerHTML = '';

  stations.slice(0, 8).forEach((st) => {
    const isFav = isStationFavorite(st.name);
    const row = document.createElement('div');
    row.className = 'fav-search-result-item';
    row.innerHTML = `
      <span class="fav-search-st-name">${escapeHtml(st.name)}</span>
      <button type="button" class="btn-fav-toggle ${isFav ? 'is-fav' : ''}" data-name="${escapeHtml(st.name)}" data-id="${escapeHtml(st.id || '')}">
        ${isFav ? 'Zapisana' : '+ Dodaj'}
      </button>
    `;

    const btn = row.querySelector('.btn-fav-toggle');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      toggleFavoriteStation(st.name, st.id);
      const nowFav = isStationFavorite(st.name);
      btn.classList.toggle('is-fav', nowFav);
      btn.innerHTML = nowFav ? 'Zapisana' : '+ Dodaj';
    });

    elements.favModalSearchResults.appendChild(row);
  });
}


// =========================================
// ONBOARDING WIZARD LOGIC (v0.99)
// =========================================
let wizardCurrentStep = 1;

const WIZARD_THEMES = [
  { id: "cyber-dark", title: "Ciemny Granat", sub: "Cyber Neon", swatchClass: "cyber-dark-swatch" },
  { id: "rail-classic", title: "Klasyk Kolejowy", sub: "PKP Granat & Złoto", swatchClass: "rail-classic-swatch" },
  { id: "mazovia-green", title: "Mazowiecki", sub: "Zieleń KM", swatchClass: "mazovia-green-swatch" },
  { id: "warsaw-red", title: "Warszawski SKM", sub: "Czerwień i Żółty", swatchClass: "warsaw-red-swatch" },
  { id: "oled-contrast", title: "Wysoki Kontrast", sub: "Czerń OLED", swatchClass: "oled-contrast-swatch" },
  { id: "matrix", title: "Matrix", sub: "Zielony terminal", swatchClass: "matrix-swatch" },
  { id: "light-clean", title: "Jasny Czysty", sub: "Minimalizm dzienny", swatchClass: "light-clean-swatch" }
];

const WIZARD_SKM_LINES = (new Date().toISOString().slice(0, 10) >= '2027-01-17')
  ? ["S1", "S2", "S3", "S30", "S4", "S40"]
  : ["S1", "S2", "S3", "S4", "S40"];
const WIZARD_KM_LINES = [
  "R1", "R2", "R3", "R6", "R7", "R8", "R9", "RL",
  "R21", "R31", "R60", "R61", "R62", "R80", "R81", "R82", "R90", "R91"
];
const WIZARD_RE_LINES = [
  "RE1", "RE2", "RE3", "RE6", "RE7", "RE8", "RE9",
  "RE21", "RE31", "RE61", "RE80", "RE90", "RE91"
];

const WIZARD_QUICK_STATIONS = [
  "Warszawa Śródmieście",
  "Warszawa Zachodnia",
  "Warszawa Centralna",
  "Warszawa Gdańska",
  "Warszawa Służewiec",
  "Pruszków",
  "Otwock",
  "Legionowo",
  "Grodzisk Mazowiecki"
];

function initOnboardingWizard() {
  if (!elements.onboardingModal) return;

  // Skip button
  if (elements.skipOnboardingBtn) {
    elements.skipOnboardingBtn.addEventListener("click", () => {
      closeOnboardingWizard();
    });
  }

  // Previous button
  if (elements.wizardPrevBtn) {
    elements.wizardPrevBtn.addEventListener("click", () => {
      if (wizardCurrentStep > 1) {
        renderWizardStep(wizardCurrentStep - 1);
      }
    });
  }

  // Next button
  if (elements.wizardNextBtn) {
    elements.wizardNextBtn.addEventListener("click", () => {
      if (wizardCurrentStep < 4) {
        renderWizardStep(wizardCurrentStep + 1);
      }
    });
  }

  // Finish button
  if (elements.wizardFinishBtn) {
    elements.wizardFinishBtn.addEventListener("click", () => {
      closeOnboardingWizard();
    });
  }

  // Step item click navigation
  const stepItems = document.querySelectorAll(".wizard-step-item");
  stepItems.forEach((item) => {
    item.addEventListener("click", () => {
      const targetStep = parseInt(item.dataset.step, 10);
      if (targetStep >= 1 && targetStep <= 4) {
        renderWizardStep(targetStep);
      }
    });
  });

  // Settings re-run button
  if (elements.openWizardFromSettingsBtn) {
    elements.openWizardFromSettingsBtn.addEventListener("click", () => {
      closeSettingsModal(false);
      openOnboardingWizard(1);
    });
  }

  // Step 3 Station search input
  if (elements.wizardStationInput) {
    let wizardSearchTimer = null;
    elements.wizardStationInput.addEventListener("input", (e) => {
      const q = e.target.value.trim();
      if (elements.wizardStationClearBtn) {
        elements.wizardStationClearBtn.style.display = q.length > 0 ? "block" : "none";
      }
      if (wizardSearchTimer) clearTimeout(wizardSearchTimer);
      if (q.length < 2) {
        if (elements.wizardStationResults) {
          elements.wizardStationResults.style.display = "none";
          elements.wizardStationResults.innerHTML = "";
        }
        return;
      }
      wizardSearchTimer = setTimeout(async () => {
        try {
          const resp = await fetch(`/api/stations?q=${encodeURIComponent(q)}`);
          if (!resp.ok) return;
          const stations = await resp.json();
          renderWizardStationSearchResults(stations, q);
        } catch (err) {
          console.warn("Wizard station search error:", err);
        }
      }, 180);
    });
  }

  if (elements.wizardStationClearBtn) {
    elements.wizardStationClearBtn.addEventListener("click", () => {
      if (elements.wizardStationInput) {
        elements.wizardStationInput.value = "";
        elements.wizardStationInput.focus();
      }
      elements.wizardStationClearBtn.style.display = "none";
      if (elements.wizardStationResults) {
        elements.wizardStationResults.style.display = "none";
        elements.wizardStationResults.innerHTML = "";
      }
    });
  }
}

function openOnboardingWizard(step = 1) {
  const modal = elements.onboardingModal || document.getElementById("onboardingModal");
  if (!modal) return;
  wizardCurrentStep = step || 1;
  renderWizardStep(wizardCurrentStep);
  navHistory.pushModal('wizard');
  modal.classList.add("open");
  modal.classList.add("active");
  document.body.style.overflow = "hidden";
}

function closeOnboardingWizard(syncHistory = true) {
  try { localStorage.setItem("kolej_onboarding_completed", "1"); } catch (e) {}
  setCookie("kolej_onboarding_completed", "1", 365);
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  const modal = elements.onboardingModal || document.getElementById("onboardingModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.classList.remove("active");
  if (!isAnyModalOpen()) document.body.style.overflow = "";
  renderHomeFavorites();
  updateHeaderFavBadge();
  setTimeout(() => checkRadarPromoPopup(), 250);
}

function renderWizardStep(step) {
  wizardCurrentStep = step;

  // Toggle step view panels
  for (let s = 1; s <= 4; s++) {
    const el = document.getElementById(`wizardStep${s}`);
    if (el) el.style.display = s === step ? "block" : "none";
  }

  // Update track indicators
  const stepItems = document.querySelectorAll(".wizard-step-item");
  stepItems.forEach((item) => {
    const s = parseInt(item.dataset.step, 10);
    item.classList.toggle("active", s === step);
    item.classList.toggle("completed", s < step);
  });

  // Footer buttons
  if (elements.wizardPrevBtn) {
    elements.wizardPrevBtn.style.display = step > 1 ? "inline-block" : "none";
  }
  if (elements.wizardNextBtn) {
    elements.wizardNextBtn.style.display = step < 4 ? "inline-block" : "none";
  }
  if (elements.wizardFinishBtn) {
    elements.wizardFinishBtn.style.display = step === 4 ? "inline-block" : "none";
  }

  // Render specific content
  if (step === 1) renderWizardThemes();
  else if (step === 2) renderWizardLines();
  else if (step === 3) renderWizardStation();
  else if (step === 4) renderWizardIntervals();
}

function renderWizardThemes() {
  if (!elements.wizardThemeGrid) return;
  elements.wizardThemeGrid.innerHTML = "";

  if (isHalloweenActive()) {
    const card = document.createElement("div");
    card.className = "wizard-theme-card active";
    card.innerHTML = `
      <div class="theme-swatch halloween-swatch">
        <span class="swatch-bubble b1"></span>
        <span class="swatch-bubble b2"></span>
      </div>
      <div>
        <div style="font-weight: 700; font-size: 0.88rem; color: #ff7518;">Motyw Halloween (Sezonowy)</div>
        <div style="font-size: 0.74rem; color: var(--text-muted);">Domyślny do 2.11 23:59 (zablokowany)</div>
      </div>
    `;
    card.addEventListener("click", () => {
      showToast("Motyw Halloween jest zablokowany jako domyślny do 2 listopada 23:59!");
    });
    elements.wizardThemeGrid.appendChild(card);
    return;
  }

  WIZARD_THEMES.forEach((t) => {
    const isAct = state.theme === t.id;
    const card = document.createElement("div");
    card.className = `wizard-theme-card ${isAct ? "active" : ""}`;
    card.innerHTML = `
      <div class="theme-swatch ${t.swatchClass}">
        <span class="swatch-bubble b1"></span>
        <span class="swatch-bubble b2"></span>
      </div>
      <div>
        <div style="font-weight: 700; font-size: 0.88rem; color: var(--text-primary);">${t.title}</div>
        <div style="font-size: 0.74rem; color: var(--text-muted);">${t.sub}</div>
      </div>
    `;
    card.addEventListener("click", () => {
      applyTheme(t.id);
      renderWizardThemes();
    });
    elements.wizardThemeGrid.appendChild(card);
  });
}

function renderWizardMaps() {
  const cards = document.querySelectorAll(".wizard-choice-card");
  cards.forEach((c) => {
    const mapVal = c.dataset.map;
    const isAct = (state.mapProvider || "osm") === mapVal;
    c.classList.toggle("active", isAct);
    const rad = c.querySelector('input[type="radio"]');
    if (rad) rad.checked = isAct;
    c.onclick = () => {
      setMapProvider(mapVal);
      renderWizardMaps();
    };
  });
}

function renderWizardLines() {
  if (elements.wizardSkmPills) {
    elements.wizardSkmPills.innerHTML = "";
    WIZARD_SKM_LINES.forEach((line) => {
      const isSel = state.observedLines.includes(line);
      const pill = document.createElement("div");
      pill.className = `wizard-line-pill ${isSel ? "selected" : ""}`;
      pill.innerHTML = `<span>${line}</span> <span>${isSel ? "✓" : "+"}</span>`;
      pill.addEventListener("click", () => {
        toggleWizardLine(line);
        renderWizardLines();
      });
      elements.wizardSkmPills.appendChild(pill);
    });
  }

  if (elements.wizardKmPills) {
    elements.wizardKmPills.innerHTML = "";
    WIZARD_KM_LINES.forEach((line) => {
      const isSel = state.observedLines.includes(line);
      const pill = document.createElement("div");
      pill.className = `wizard-line-pill ${isSel ? "selected" : ""}`;
      pill.innerHTML = `<span>${line}</span> <span>${isSel ? "✓" : "+"}</span>`;
      pill.addEventListener("click", () => {
        toggleWizardLine(line);
        renderWizardLines();
      });
      elements.wizardKmPills.appendChild(pill);
    });
  }

  if (elements.wizardRePills) {
    elements.wizardRePills.innerHTML = "";
    WIZARD_RE_LINES.forEach((line) => {
      const isSel = state.observedLines.includes(line);
      const pill = document.createElement("div");
      pill.className = `wizard-line-pill re-pill ${isSel ? "selected" : ""}`;
      pill.innerHTML = `<span>${line}</span> <span>${isSel ? "✓" : "+"}</span>`;
      pill.addEventListener("click", () => {
        toggleWizardLine(line);
        renderWizardLines();
      });
      elements.wizardRePills.appendChild(pill);
    });
  }

  if (elements.wizardLinesSummary) {
    const filtered = state.observedLines.filter(l => l !== "ALL");
    if (filtered.length > 0) {
      elements.wizardLinesSummary.innerHTML = `Wybrane linie: <strong>${filtered.join(", ")}</strong> (${filtered.length})`;
    } else {
      elements.wizardLinesSummary.innerHTML = "Brak wybranych linii (alerty dla wszystkich linii KM i SKM).";
    }
  }
}

function toggleWizardLine(lineId) {
  if (state.observedLines.includes(lineId)) {
    state.observedLines = state.observedLines.filter((id) => id !== lineId);
  } else {
    state.observedLines.push(lineId);
  }
  const linesJson = JSON.stringify(state.observedLines);
  localStorage.setItem("kolej_observed_lines", linesJson);
  setCookie("kolej_observed_lines", linesJson, 365);
  if (typeof renderLinesList === "function") {
    renderLinesList();
  }
  if (state.pushSubscription) {
    savePushToServer().catch(() => {});
  }
}

function renderWizardStation() {
  if (elements.wizardQuickChips) {
    elements.wizardQuickChips.innerHTML = "";
    WIZARD_QUICK_STATIONS.forEach((stName) => {
      const isFav = isStationFavorite(stName);
      const chip = document.createElement("div");
      chip.className = `wizard-quick-chip ${isFav ? "is-fav" : ""}`;
      chip.textContent = `${isFav ? "★ " : "＋ "}${stName}`;
      chip.addEventListener("click", () => {
        toggleFavoriteStation(stName);
        renderWizardStation();
        updateWizardFavBanner();
      });
      elements.wizardQuickChips.appendChild(chip);
    });
  }
  updateWizardFavBanner();
}

function updateWizardFavBanner() {
  if (!elements.wizardSavedFavsBanner) return;
  const count = (state.favorites && state.favorites.stations) ? state.favorites.stations.length : 0;
  if (count > 0) {
    elements.wizardSavedFavsBanner.style.display = "flex";
    const names = state.favorites.stations.map(s => s.name).join(", ");
    elements.wizardSavedFavsBanner.innerHTML = `
      <span>Zapisane stacje (${count}): <strong>${escapeHtml(names)}</strong></span>
    `;
  } else {
    elements.wizardSavedFavsBanner.style.display = "none";
  }
}

function renderWizardStationSearchResults(stations, query) {
  if (!elements.wizardStationResults) return;
  if (!stations || stations.length === 0) {
    elements.wizardStationResults.style.display = "block";
    elements.wizardStationResults.innerHTML = `
      <div style="padding: 10px 12px; font-size: 0.84rem; color: var(--text-muted); text-align: center;">
        Nie znaleziono stacji dla „${escapeHtml(query)}”
      </div>
    `;
    return;
  }

  elements.wizardStationResults.style.display = "flex";
  elements.wizardStationResults.innerHTML = "";
  stations.slice(0, 6).forEach((st) => {
    const isFav = isStationFavorite(st.name);
    const row = document.createElement("div");
    row.className = "fav-search-result-item";
    row.innerHTML = `
      <span class="fav-search-st-name">${escapeHtml(st.name)}</span>
      <button type="button" class="btn-fav-toggle ${isFav ? "is-fav" : ""}" data-name="${escapeHtml(st.name)}">
        ${isFav ? "Zapisana" : "+ Dodaj"}
      </button>
    `;
    const btn = row.querySelector(".btn-fav-toggle");
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      toggleFavoriteStation(st.name, st.id);
      renderWizardStation();
      const nowFav = isStationFavorite(st.name);
      btn.classList.toggle("is-fav", nowFav);
      btn.innerHTML = nowFav ? "Zapisana" : "+ Dodaj";
    });
    elements.wizardStationResults.appendChild(row);
  });
}

function renderWizardIntervals() {
  const items = document.querySelectorAll(".wizard-interval-item");
  items.forEach((item) => {
    const interval = parseInt(item.dataset.interval, 10);
    const isAct = state.autoRefreshInterval === interval;
    item.classList.toggle("active", isAct);
    item.onclick = () => {
      setRefreshInterval(interval);
      renderWizardIntervals();
    };
  });
}

function checkOnboardingWizard() {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get("nowizard") === "1") return;
  if (urlParams.get("wizard") === "1" || urlParams.get("onboarding") === "1") {
    const step = parseInt(urlParams.get("wizard_step") || "1", 10);
    openOnboardingWizard(step);
    return;
  }
  const completedLocal = localStorage.getItem("kolej_onboarding_completed");
  const completedCookie = getCookie("kolej_onboarding_completed");
  if (!completedLocal && !completedCookie) {
    localStorage.setItem("kolej_last_seen_version", CURRENT_APP_VERSION);
    setCookie("kolej_last_seen_version", CURRENT_APP_VERSION, 365);
    openOnboardingWizard(1);
  }
}

// =========================================================================
// RADAR TRASY A -> B (JEDNORAZOWE ŚLEDZENIE OPÓŹNIEŃ + KONTROLA PUSH)
// =========================================================================
let rwMinDelaySelected = 5;
let rwInitialized = false;

function formatDateYMD(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function populateRouteWatchTimeSelects() {
  const sH = document.getElementById('rwStartHour');
  const sM = document.getElementById('rwStartMin');
  const eH = document.getElementById('rwEndHour');
  const eM = document.getElementById('rwEndMin');
  if (!sH || !sM || !eH || !eM || sH.options.length > 0) return;

  for (let h = 0; h < 24; h++) {
    const val = String(h).padStart(2, '0');
    sH.add(new Option(val, val));
    eH.add(new Option(val, val));
  }
  for (let m = 0; m < 60; m += 5) {
    const val = String(m).padStart(2, '0');
    sM.add(new Option(val, val));
    eM.add(new Option(val, val));
  }
}

function setRouteWatchDefaultWindow(durationHours = 2) {
  const dateInput = document.getElementById('rwDateInput');
  const sH = document.getElementById('rwStartHour');
  const sM = document.getElementById('rwStartMin');
  const eH = document.getElementById('rwEndHour');
  const eM = document.getElementById('rwEndMin');
  const todayBtn = document.getElementById('rwDateTodayBtn');
  const tomorrowBtn = document.getElementById('rwDateTomorrowBtn');
  if (!dateInput || !sH || !sM || !eH || !eM) return;

  const now = new Date();
  const roundedMin = Math.floor(now.getMinutes() / 5) * 5;
  const startDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), roundedMin);
  const endDt = new Date(startDt.getTime() + durationHours * 60 * 60 * 1000);

  dateInput.value = formatDateYMD(startDt);
  dateInput.min = formatDateYMD(now);
  if (todayBtn) todayBtn.classList.add('active');
  if (tomorrowBtn) tomorrowBtn.classList.remove('active');

  sH.value = String(startDt.getHours()).padStart(2, '0');
  sM.value = String(startDt.getMinutes()).padStart(2, '0');
  eH.value = String(endDt.getHours()).padStart(2, '0');
  eM.value = String(endDt.getMinutes()).padStart(2, '0');
}

function applyRouteWatchPresetHours(hoursAdd) {
  const sH = document.getElementById('rwStartHour');
  const sM = document.getElementById('rwStartMin');
  const eH = document.getElementById('rwEndHour');
  const eM = document.getElementById('rwEndMin');
  if (!sH || !sM || !eH || !eM) return;

  const startHour = parseInt(sH.value || '0', 10);
  const startMin = parseInt(sM.value || '0', 10);
  const totalEndMin = (startHour * 60 + startMin + hoursAdd * 60) % 1440;
  eH.value = String(Math.floor(totalEndMin / 60)).padStart(2, '0');
  eM.value = String(totalEndMin % 60).padStart(2, '0');
}

async function checkRouteWatchPushAccess() {
  const banner = document.getElementById('rwPermBanner');
  const titleEl = document.getElementById('rwPermTitle');
  const descEl = document.getElementById('rwPermDesc');
  const enableBtn = document.getElementById('rwEnablePushBtn');
  const testBtn = document.getElementById('rwTestPushBtn');
  const recheckBtn = document.getElementById('rwRecheckPushBtn');
  const submitBtn = document.getElementById('rwSubmitBtn');
  if (!banner || !titleEl || !descEl) return false;

  const setBannerState = (cls, title, desc, showEnable, showRecheck, canSubmit, showTest = false) => {
    banner.className = `rw-perm-banner ${cls}`;
    titleEl.textContent = title;
    descEl.textContent = desc;
    if (enableBtn) enableBtn.style.display = showEnable ? 'inline-flex' : 'none';
    if (testBtn) testBtn.style.display = showTest ? 'inline-flex' : 'none';
    if (recheckBtn) recheckBtn.style.display = showRecheck ? 'inline-flex' : 'none';
    if (submitBtn) submitBtn.disabled = !canSubmit;
  };

  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent || '');
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    if (isIOS && !isStandalone) {
      setBannerState(
        'state-unsupported',
        'Wymagane dodanie aplikacji do ekranu (iOS)',
        'Na iPhonie/iPadzie powiadomienia Push działają dopiero po dodaniu Kolej Live do Ekranu początkowego (Udostępnij ➔ Do ekranu początkowego).',
        false,
        true,
        false
      );
    } else {
      setBannerState(
        'state-unsupported',
        'Brak dostępu do powiadomień Web Push',
        'Twoja przeglądarka nie obsługuje powiadomień Push lub połączenie nie używa szyfrowanego protokołu HTTPS.',
        false,
        true,
        false
      );
    }
    return false;
  }

  const perm = Notification.permission;
  if (perm === 'denied') {
    setBannerState(
      'state-denied',
      'Powiadomienia są zablokowane w przeglądarce',
      'Przeglądarka blokuje automatyczne pytanie przy statusie „Blokuj”. Kliknij ikonę obok paska adresu URL ➔ Powiadomienia: Zezwól, a następnie „Sprawdź ponownie”.',
      false,
      true,
      false
    );
    return false;
  }

  if (!swRegistration) {
    try {
      swRegistration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((resolve) => setTimeout(() => resolve(null), 1500))
      ]);
    } catch (e) {}
  }

  if (swRegistration && !state.pushSubscription) {
    try {
      state.pushSubscription = await swRegistration.pushManager.getSubscription();
    } catch (e) {}
  }

  if (perm === 'granted' && state.pushSubscription) {
    setBannerState(
      'state-granted',
      'Dostęp do powiadomień Push aktywny',
      'Urządzenie jest gotowe – otrzymasz alert, gdy pociąg na wybranej trasie złapie opóźnienie.',
      false,
      false,
      true,
      true
    );
    return true;
  }

  if (perm === 'granted' && !state.pushSubscription) {
    setBannerState(
      'state-prompt',
      'Zgoda przyznana – aktywuj kanał Push',
      'Kliknij „Włącz powiadomienia”, aby zarejestrować subskrypcję Push dla tego urządzenia.',
      true,
      false,
      true
    );
    return false;
  }

  setBannerState(
    'state-prompt',
    'Wymagane włączenie powiadomień Push',
    'Aby otrzymywać alerty o opóźnieniach w wybranym przedziale godzin, udziel zgody na powiadomienia dla tej aplikacji.',
    true,
    false,
    true
  );
  return false;
}

async function enablePushForRouteWatch() {
  const enableBtn = document.getElementById('rwEnablePushBtn');
  if (enableBtn) {
    enableBtn.disabled = true;
    enableBtn.textContent = 'Aktywowanie...';
  }

  // requestAndSubscribePush wywołuje Notification.requestPermission() synchronicznie przed await
  const result = await requestAndSubscribePush();

  if (enableBtn) {
    enableBtn.disabled = false;
    enableBtn.textContent = 'Włącz powiadomienia';
  }

  await checkRouteWatchPushAccess();

  if (!result.ok) {
    showRouteWatchFormStatus(result.message || 'Nie udało się włączyć powiadomień Push.', 'error');
    if (result.reason === 'subscribe-error' || result.reason === 'sw-missing' || result.reason === 'vapid-missing') {
      const descEl = document.getElementById('rwPermDesc');
      if (descEl && result.message) descEl.textContent = result.message;
    }
    return false;
  }

  showRouteWatchFormStatus('Powiadomienia Push aktywne! Możesz wysłać alert testowy lub zapisać radar.', 'success');
  return true;
}

function showRouteWatchFormStatus(msg, type) {
  const el = document.getElementById('rwFormStatus');
  if (!el) return;
  if (!msg) {
    el.style.display = 'none';
    el.textContent = '';
    return;
  }
  el.style.display = 'block';
  el.className = `rw-form-status ${type}`;
  el.textContent = msg;
}

function updateRouteWatchHomeMeta(count) {
  if (!elements.routeWatchHomeMeta) return;
  if (count > 0) {
    elements.routeWatchHomeMeta.textContent = `Aktywne śledzenie: ${count}`;
    elements.routeWatchHomeMeta.style.color = 'var(--sip-amber)';
  } else {
    elements.routeWatchHomeMeta.textContent = 'Alerty opóźnień • Jednorazowe';
    elements.routeWatchHomeMeta.style.color = '';
  }
}

async function loadRouteWatchesSummary() {
  if (!state.pushSubscription && swRegistration) {
    try {
      state.pushSubscription = await swRegistration.pushManager.getSubscription();
    } catch (e) {}
  }
  if (!state.pushSubscription || !state.pushSubscription.endpoint) {
    updateRouteWatchHomeMeta(0);
    return [];
  }
  try {
    const res = await fetch(`/api/push/route-watches?endpoint=${encodeURIComponent(state.pushSubscription.endpoint)}`);
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.watches) ? data.watches : [];
    updateRouteWatchHomeMeta(list.length);
    return list;
  } catch (e) {
    return [];
  }
}

async function renderRouteWatchActiveList() {
  const section = document.getElementById('rwActiveSection');
  const listEl = document.getElementById('rwActiveList');
  const badgeEl = document.getElementById('rwActiveCountBadge');
  if (!section || !listEl || !badgeEl) return;

  const watches = await loadRouteWatchesSummary();
  if (watches.length === 0) {
    section.style.display = 'none';
    listEl.innerHTML = '';
    return;
  }

  section.style.display = 'flex';
  badgeEl.textContent = watches.length;
  listEl.innerHTML = watches.map(w => `
    <div class="rw-active-item">
      <div>
        <div class="rw-active-route">${escapeHtml(w.from_station)} ➔ ${escapeHtml(w.to_station)}</div>
        <div class="rw-active-meta">${escapeHtml(w.watch_date)} • ${escapeHtml(w.start_time)}–${escapeHtml(w.end_time)} • próg +${w.min_delay} min</div>
      </div>
      <button type="button" class="rw-cancel-btn" data-watch-id="${w.id}">Anuluj</button>
    </div>
  `).join('');

  listEl.querySelectorAll('.rw-cancel-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = parseInt(btn.dataset.watchId, 10);
      if (!id || !state.pushSubscription) return;
      btn.disabled = true;
      try {
        await fetch('/api/push/route-watches/delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, endpoint: state.pushSubscription.endpoint })
        });
        await renderRouteWatchActiveList();
      } catch (e) {
        btn.disabled = false;
      }
    });
  });
}

function renderRouteWatchQuickRoutes() {
  const wrap = document.getElementById('rwQuickRoutesWrap');
  const listEl = document.getElementById('rwQuickRoutesList');
  if (!wrap || !listEl) return;

  const candidates = [];
  (state.favorites?.routes || []).forEach(rt => {
    if (rt.from && rt.to) candidates.push({ from: rt.from, to: rt.to });
  });
  if (state.routeFrom?.name && state.routeTo?.name) {
    const exists = candidates.some(c => c.from.toLowerCase() === state.routeFrom.name.toLowerCase() && c.to.toLowerCase() === state.routeTo.name.toLowerCase());
    if (!exists) candidates.unshift({ from: state.routeFrom.name, to: state.routeTo.name });
  }

  if (candidates.length === 0) {
    wrap.style.display = 'none';
    listEl.innerHTML = '';
    return;
  }

  wrap.style.display = 'flex';
  listEl.innerHTML = '';
  candidates.slice(0, 4).forEach(rt => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rw-quick-chip';
    btn.textContent = `${rt.from} ➔ ${rt.to}`;
    btn.addEventListener('click', () => {
      const fromInp = document.getElementById('rwFromInput');
      const toInp = document.getElementById('rwToInput');
      if (fromInp) {
        fromInp.value = rt.from;
        fromInp.dataset.stationId = '';
      }
      if (toInp) {
        toInp.value = rt.to;
        toInp.dataset.stationId = '';
      }
    });
    listEl.appendChild(btn);
  });
}

async function openRouteWatchModal(prefillFrom = '', prefillTo = '', prefillFromId = '', prefillToId = '') {
  if (!elements.routeWatchModal) return;
  initRouteWatchUI();
  showRouteWatchFormStatus('', 'info');
  setRouteWatchDefaultWindow(2);
  renderRouteWatchQuickRoutes();

  const fromInp = document.getElementById('rwFromInput');
  const toInp = document.getElementById('rwToInput');
  if (fromInp && prefillFrom) {
    fromInp.value = prefillFrom;
    fromInp.dataset.stationId = prefillFromId || '';
  }
  if (toInp && prefillTo) {
    toInp.value = prefillTo;
    toInp.dataset.stationId = prefillToId || '';
  }

  navHistory.pushModal('routeWatch');
  elements.routeWatchModal.classList.add('open');
  document.body.style.overflow = 'hidden';

  await checkRouteWatchPushAccess();
  await renderRouteWatchActiveList();
}

function closeRouteWatchModal(syncHistory = true) {
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  if (elements.routeWatchModal) {
    elements.routeWatchModal.classList.remove('open');
  }
  if (!isAnyModalOpen()) {
    document.body.style.overflow = '';
  }
}

function initRouteWatchUI() {
  if (rwInitialized) return;
  rwInitialized = true;

  populateRouteWatchTimeSelects();

  const fromInp = document.getElementById('rwFromInput');
  const fromDrop = document.getElementById('rwFromDropdown');
  const toInp = document.getElementById('rwToInput');
  const toDrop = document.getElementById('rwToDropdown');

  if (fromInp && fromDrop) {
    setupAutocomplete(fromInp, fromDrop, (st) => {
      fromInp.value = st.name;
      fromInp.dataset.stationId = st.id || '';
    });
  }
  if (toInp && toDrop) {
    setupAutocomplete(toInp, toDrop, (st) => {
      toInp.value = st.name;
      toInp.dataset.stationId = st.id || '';
    });
  }

  const swapBtn = document.getElementById('rwSwapBtn');
  if (swapBtn && fromInp && toInp) {
    swapBtn.addEventListener('click', () => {
      const tmpName = fromInp.value;
      const tmpId = fromInp.dataset.stationId || '';
      fromInp.value = toInp.value;
      fromInp.dataset.stationId = toInp.dataset.stationId || '';
      toInp.value = tmpName;
      toInp.dataset.stationId = tmpId;
    });
  }

  const dateInput = document.getElementById('rwDateInput');
  const todayBtn = document.getElementById('rwDateTodayBtn');
  const tomorrowBtn = document.getElementById('rwDateTomorrowBtn');

  if (todayBtn && tomorrowBtn && dateInput) {
    todayBtn.addEventListener('click', () => {
      dateInput.value = formatDateYMD(new Date());
      todayBtn.classList.add('active');
      tomorrowBtn.classList.remove('active');
    });
    tomorrowBtn.addEventListener('click', () => {
      const tmr = new Date();
      tmr.setDate(tmr.getDate() + 1);
      dateInput.value = formatDateYMD(tmr);
      tomorrowBtn.classList.add('active');
      todayBtn.classList.remove('active');
    });
    dateInput.addEventListener('change', () => {
      const todayStr = formatDateYMD(new Date());
      const tmr = new Date();
      tmr.setDate(tmr.getDate() + 1);
      const tmrStr = formatDateYMD(tmr);
      todayBtn.classList.toggle('active', dateInput.value === todayStr);
      tomorrowBtn.classList.toggle('active', dateInput.value === tmrStr);
    });
  }

  document.querySelectorAll('.rw-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const hrs = parseInt(btn.dataset.preset, 10) || 2;
      applyRouteWatchPresetHours(hrs);
    });
  });

  document.querySelectorAll('.rw-threshold-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      rwMinDelaySelected = parseInt(btn.dataset.delay, 10) || 5;
      document.querySelectorAll('.rw-threshold-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  const enableBtn = document.getElementById('rwEnablePushBtn');
  const testBtn = document.getElementById('rwTestPushBtn');
  const recheckBtn = document.getElementById('rwRecheckPushBtn');
  if (enableBtn) {
    enableBtn.addEventListener('click', () => enablePushForRouteWatch());
  }
  if (testBtn) {
    testBtn.addEventListener('click', () => sendTestPushAlert(showRouteWatchFormStatus));
  }
  if (recheckBtn) {
    recheckBtn.addEventListener('click', () => checkRouteWatchPushAccess());
  }

  // Automatyczne odświeżenie statusu uprawnień po zmianie w ustawieniach przeglądarki lub powrocie na kartę
  window.addEventListener('focus', () => {
    if (elements.routeWatchModal && elements.routeWatchModal.classList.contains('open')) {
      checkRouteWatchPushAccess();
    }
  });
  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    navigator.permissions.query({ name: 'notifications' }).then((status) => {
      status.onchange = () => {
        if (elements.routeWatchModal && elements.routeWatchModal.classList.contains('open')) {
          checkRouteWatchPushAccess();
        }
      };
    }).catch(() => {});
  }

  if (elements.closeRouteWatchModalBtn) {
    elements.closeRouteWatchModalBtn.addEventListener('click', () => closeRouteWatchModal());
  }
  if (elements.routeWatchModal) {
    elements.routeWatchModal.addEventListener('click', (e) => {
      if (e.target === elements.routeWatchModal) closeRouteWatchModal();
    });
  }

  const form = document.getElementById('rwForm');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showRouteWatchFormStatus('', 'info');

      const fromVal = fromInp ? fromInp.value.trim() : '';
      const toVal = toInp ? toInp.value.trim() : '';
      if (!fromVal || !toVal) {
        showRouteWatchFormStatus('Podaj stację początkową i docelową.', 'error');
        return;
      }
      if (fromVal.toLowerCase() === toVal.toLowerCase()) {
        showRouteWatchFormStatus('Stacja początkowa i docelowa muszą się różnić.', 'error');
        return;
      }

      if (!('Notification' in window) || Notification.permission === 'denied') {
        await checkRouteWatchPushAccess();
        showRouteWatchFormStatus('Brak aktywnego dostępu do powiadomień Push na tym urządzeniu.', 'error');
        return;
      }

      if (Notification.permission !== 'granted' || !state.pushSubscription) {
        const enabledNow = await enablePushForRouteWatch();
        if (!enabledNow) {
          return;
        }
      }

      if (!state.pushSubscription) {
        showRouteWatchFormStatus('Nie udało się pobrać tokena subskrypcji Push.', 'error');
        return;
      }

      const watchDate = dateInput ? dateInput.value : formatDateYMD(new Date());
      const startTime = `${document.getElementById('rwStartHour').value}:${document.getElementById('rwStartMin').value}`;
      const endTime = `${document.getElementById('rwEndHour').value}:${document.getElementById('rwEndMin').value}`;

      const submitBtn = document.getElementById('rwSubmitBtn');
      if (submitBtn) submitBtn.disabled = true;

      try {
        const res = await fetch('/api/push/route-watches', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subscription: state.pushSubscription,
            from_station: fromVal,
            from_id: fromInp ? (fromInp.dataset.stationId || '') : '',
            to_station: toVal,
            to_id: toInp ? (toInp.dataset.stationId || '') : '',
            watch_date: watchDate,
            start_time: startTime,
            end_time: endTime,
            min_delay: rwMinDelaySelected
          })
        });
        const data = await res.json();
        if (!res.ok) {
          showRouteWatchFormStatus(data.error || 'Nie udało się zapisać śledzenia.', 'error');
        } else {
          showRouteWatchFormStatus(`Radar uruchomiony dla ${fromVal} ➔ ${toVal} (${watchDate}, ${startTime}–${endTime}).`, 'success');
          await renderRouteWatchActiveList();
        }
      } catch (err) {
        showRouteWatchFormStatus('Błąd połączenia z serwerem.', 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
}

// =========================================================================
// JEDNORAZOWY POPUP INFORMACYJNY O RADARZE TRASY A -> B (1x NA UŻYTKOWNIKA)
// =========================================================================
const RADAR_PROMO_SEEN_KEY = 'kolej_seen_radar_promo_v1';
let radarPromoInitialized = false;

function hasSeenRadarPromo() {
  try {
    if (localStorage.getItem(RADAR_PROMO_SEEN_KEY) === '1') return true;
  } catch (e) {}
  return getCookie(RADAR_PROMO_SEEN_KEY) === '1';
}

function markRadarPromoSeen() {
  try {
    localStorage.setItem(RADAR_PROMO_SEEN_KEY, '1');
  } catch (e) {}
  setCookie(RADAR_PROMO_SEEN_KEY, '1', 365);
}

function openRadarPromoModal() {
  const modal = elements.radarPromoModal || document.getElementById('radarPromoModal');
  if (!modal) return;
  initRadarPromoUI();
  navHistory.pushModal('radarPromo');
  modal.classList.add('open');
  document.body.style.overflow = 'hidden';
}

function closeRadarPromoModal(syncHistory = true) {
  markRadarPromoSeen();
  if (syncHistory && history.state && history.state.type === 'modal' && history.state.name === 'radarPromo') {
    history.back();
    return;
  }
  const modal = elements.radarPromoModal || document.getElementById('radarPromoModal');
  if (modal) modal.classList.remove('open');
  if (!isAnyModalOpen()) document.body.style.overflow = '';
}

function checkRadarPromoPopup() {
  if (hasSeenRadarPromo()) return;
  // Nie pokazuj w trakcie otwartego innego modala (splash, kreator, historia, ustawienia)
  if (isAnyModalOpen() || (elements.updateSplashModal && elements.updateSplashModal.classList.contains('open'))) {
    return;
  }
  openRadarPromoModal();
}

function initRadarPromoUI() {
  if (radarPromoInitialized) return;
  radarPromoInitialized = true;

  const modal = elements.radarPromoModal || document.getElementById('radarPromoModal');
  const closeBtn = elements.closeRadarPromoBtn || document.getElementById('closeRadarPromoBtn');
  const dismissBtn = elements.radarPromoDismissBtn || document.getElementById('radarPromoDismissBtn');
  const tryBtn = elements.radarPromoTryBtn || document.getElementById('radarPromoTryBtn');

  if (closeBtn) {
    closeBtn.addEventListener('click', () => closeRadarPromoModal());
  }
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => closeRadarPromoModal());
  }
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeRadarPromoModal();
    });
  }
  if (tryBtn) {
    tryBtn.addEventListener('click', () => {
      closeRadarPromoModal(false);
      openRouteWatchModal();
    });
  }
}

// Start
bootstrap();
