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

const state = {
  activeView: localStorage.getItem('kolej_active_view') || 'home',
  guiMode: localStorage.getItem('kolej_gui_mode') || 'standard',
  theme: (function () {
    const t = localStorage.getItem('kolej_theme') || getCookie('kolej_theme') || 'cyber-dark';
    return t === 'ios-glass' ? 'glass' : t;
  })(),
  mapProvider: localStorage.getItem('kolej_map_provider') || getCookie('kolej_map_provider') || 'osm',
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
  homeFavoritesSection: document.getElementById('homeFavoritesSection'),
  homeFavoritesList: document.getElementById('homeFavoritesList'),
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
  homeDisruptionsText: document.getElementById('homeDisruptionsText'),
  homeDisruptionsIcon: document.getElementById('homeDisruptionsIcon'),
  homeDisruptionsBtnLabel: document.getElementById('homeDisruptionsBtnLabel'),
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
  closeDisruptionsModalBtn: document.getElementById('closeDisruptionsModalBtn'),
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
  // Onboarding Wizard Modal (v0.97)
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
const CURRENT_APP_VERSION = 'v0.97';

const CHANGELOG = [
  {
    version: 'v0.97',
    date: '25 października 2026',
    title: 'Wydanie 0.97: Czysta oś stacji linii, obsługa gestu Wstecz w PWA i rozkład stacji z odjazdów',
    current: true,
    changes: [
      'Precyzyjna geometria torowisk na mapie (Wariant A): Wdrożono wektorowy model trasowania oparty na bazie OpenStreetMap dla magistrali kolejowych Mazowsza (LK1, LK2, LK3, LK6, LK7, LK8, LK9). Trasa pociągu oraz znacznik Live nie przecinają już lasów w linii prostej, lecz precyzyjnie odwzorowują łuki, zakręty i realny przebieg torów. Ujednolicono również oznaczenie „Twój odcinek” w legendzie i nagłówku na kolor czerwony (#ef4444).',
      'Czerwona i cieńsza linia trasy na mapie (Live): Zmieniono kolor aktywnej trasy pociągu na mapie na wyrazisty czerwony (#ef4444) oraz zmniejszono o połowę jej grubość (wraz z podkładem podsypki), zapewniając subtelniejszy i czytelniejszy podgląd ruchu pociągu w czasie rzeczywistym.',
      'Specyfikacja techniczna i biblioteki w Ustawieniach: Nowy dedykowany panel z podsumowaniem architektury aplikacji, wykorzystanych technologii (FastAPI, Python 3.12, Uvicorn, HTTPX, PyWebPush, SQLite, Vanilla JS ES2022+, PWA W3C, Service Worker API, History API, Leaflet.js, OpenStreetMap, Główny Urząd Miar NTP, Alpine Linux, Docker) oraz bezpośrednimi odnośnikami do ich oficjalnych stron.',
      'Czysta lista stacji na trasie linii (usunięcie pustych serduszek): Zgodnie z wytycznymi na osi czasu stacji linii nie są już wyświetlane puste obrysy serduszek (♡) zaśmiecające widok; czerwone serduszko (❤️) pojawia się wyłącznie przy stacjach wcześniej dodanych do ulubionych.',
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
      'Inteligentne oznaczanie pociągów serduszkiem (❤️): Zgodnie z preferencjami usunięto puste serduszka zaśmiecające widok stacji; serduszko pojawia się na karcie pociągu wyłącznie wtedy, gdy pociąg jedzie do Twojej ulubionej stacji lub ma ją na swojej trasie.',
      'Nowy kreator pierwszego uruchomienia (Onboarding Wizard): 5-krokowy przewodnik pozwalający wybrać motyw, dostawcę map, obserwowane linie, ulubione stacje oraz czas odświeżania, z opcją ponownego wywołania w Ustawieniach.',
      'Nowy czysty ekran startowy: Usunięto zbędny napis „Jak chcesz sprawdzić pociągi?”, eksponując kafelki wyboru i najważniejsze alerty.',
      'Wybór daty i godziny odjazdów (np. jutro): Widżet kalendarza pozwala łatwo sprawdzić odjazdy na jutro lub dowolny inny dzień z pełnym rozróżnianiem dni roboczych i weekendów.',
      'Trwały zapis ulubionych w plikach cookies na urządzeniu: Stacje i trasy zapamiętywane są w plikach cookies na 365 dni, dzięki czemu nie trzeba ich ponownie dodawać.',
      'Wyszukiwarka stacji w oknie ulubionych (❤️ w górnym pasku): Szybkie dodawanie i usuwanie stacji z ulubionych z poziomu podręcznego panelu.',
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
      'Serduszka ulubionych bezpośrednio na liście odjazdów: Każda stacja docelowa pociągu (np. Wieliszew, Nasielsk, Lotnisko Chopina) posiada teraz wygodny przycisk serduszka (♡ / ❤️) obok swojej nazwy.',
      'Szybkie dodawanie i usuwanie stacji z ulubionych: Jedno kliknięcie w serduszko natychmiast zapisuje daną stację w ulubionych w plikach cookies oraz pamięci urządzenia.',
      'Czysty i przejrzysty nagłówek stacji: Usunięto pojedyncze serduszko z górnego nagłówka stacji, przenosząc interaktywne oznaczanie wprost na poszczególne pociągi i stacje docelowe.',
      'Błyskawiczna synchronizacja stanu: Polubienie stacji natychmiast aktualizuje wszystkie pociągi zmierzające w tym samym kierunku oraz licznik w górnym menu.'
    ]
  },
  {
    version: 'v0.94',
    title: 'Wydanie 0.94: Ulubione z serduszkiem (❤️), Cookies i szybki dostęp w nagłówku',
    date: '23 października 2026',
    current: false,
    changes: [
      'Symbol serduszka (❤️) dla ulubionych: Wprowadzono czytelny i nowoczesny motyw serca (zamiast dotychczasowej gwiazdki) przy stacjach kolejowych i trasach połączeń.',
      'Lokalizacja obok nazwy stacji: Przycisk dodawania do ulubionych umieszczono bezpośrednio obok nagłówka stacji kolejowej na tablicy odjazdów, z zachowaniem estetycznego i przestronnego układu.',
      'Naprawa pola wyszukiwania na telefonie: Całkowicie wyeliminowano problem nakładania się na siebie ikonek lupy i gwiazdki w polu wpisywania stacji na wąskich ekranach smartfonów.',
      'Trwały zapis w Cookies na urządzeniu: Ulubione stacje i trasy są zapisywane w ciasteczkach (Cookies) z roczną trwałością oraz pełną synchronizacją z pamięcią przeglądarki.',
      'Szybki dostęp w górnym pasku: Dodano dedykowaną ikonę serduszka (❤️) u góry po prawej obok dzwonka powiadomień, otwierającą interaktywne okno Twoich ulubionych stacji i relacji z każdego ekranu.'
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
  if (theme === 'ios-glass') theme = 'glass';
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('kolej_theme', state.theme);
  setCookie('kolej_theme', state.theme, 365);

  const cards = document.querySelectorAll('.theme-card');
  cards.forEach((c) => {
    const cardTheme = c.dataset.theme;
    const isMatch = cardTheme === state.theme || 
                    (cardTheme === 'glass' && state.theme === 'ios-glass') ||
                    (cardTheme === 'ios-glass' && state.theme === 'glass');
    c.classList.toggle('active', isMatch);
  });
}

function applyGuiMode(modeName) {
  const mode = modeName === 'simple' ? 'simple' : 'standard';
  state.guiMode = mode;
  document.body.setAttribute('data-gui-mode', mode);
  localStorage.setItem('kolej_gui_mode', mode);

  const cards = document.querySelectorAll('.gui-mode-card');
  cards.forEach((c) => {
    c.classList.toggle('active', c.dataset.guiMode === mode);
  });

  const simpleNav = document.getElementById('simpleGuiNavBar');
  if (simpleNav) {
    simpleNav.style.display = mode === 'simple' ? 'flex' : 'none';
  }
}

function initMapProvider() {
  state.mapProvider = localStorage.getItem('kolej_map_provider') || 'osm';
  if (elements.mapOptionOsm) elements.mapOptionOsm.checked = state.mapProvider === 'osm';
  if (elements.mapOptionGoogle) elements.mapOptionGoogle.checked = state.mapProvider === 'google';
  updateFooterMapInfo();
}

function setMapProvider(provider) {
  state.mapProvider = provider === 'google' ? 'google' : 'osm';
  localStorage.setItem('kolej_map_provider', state.mapProvider);
  setCookie('kolej_map_provider', state.mapProvider, 365);
  updateFooterMapInfo();
  updateMapTileLayer();

  if (elements.routeMapAllBtn && elements.routeFromInput && elements.routeToInput) {
    const f = elements.routeFromInput.value.trim();
    const t = elements.routeToInput.value.trim();
    if (f && t) {
      elements.routeMapAllBtn.href = getMapRouteUrl(f, t);
      elements.routeMapAllBtn.title = state.mapProvider === 'osm' ? 'Pokaż trasę na mapie (OpenStreetMap)' : 'Pokaż trasę na Google Maps';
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
  if (state.activeView === 'station') {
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
    elements.footerMapInfo.textContent = state.mapProvider === 'osm' ? 'Mapa: OpenStreetMap (kolej)' : 'Mapa: Google Maps (kolej)';
  }
}

function getMapRouteUrl(fromName, toName) {
  const provider = state.mapProvider || 'osm';
  if (provider === 'osm') {
    return `https://www.openstreetmap.org/search?query=${encodeURIComponent(fromName + ' stacja kolejowa')}`;
  }
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(fromName + ' stacja kolejowa')}&destination=${encodeURIComponent(toName + ' stacja kolejowa')}&travelmode=transit`;
}

function getMapStationUrl(stationName, directionName) {
  const provider = state.mapProvider || 'osm';
  if (provider === 'osm') {
    if (directionName) {
      return `https://www.openstreetmap.org/search?query=${encodeURIComponent(directionName + ' stacja kolejowa')}`;
    }
    return `https://www.openstreetmap.org/search?query=${encodeURIComponent(stationName + ' stacja kolejowa')}`;
  }
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(stationName + ' stacja kolejowa')}&destination=${encodeURIComponent((directionName || stationName) + ' stacja kolejowa')}&travelmode=transit`;
}

// =========================================================
// In-App Railway Map Modal (Leaflet OSM & Google Maps) & Live Train Tracker (Variant B)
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
        badgeHtml: `<div class="train-live-phase-badge phase-approaching">⏳ Zbliża się do Twojej stacji (${userStartStop.name}) • Za ok. ${minUntilStart} min</div>`,
        detailHtml: `Planowy odjazd z Twojej stacji <strong>${userStartStop.name}</strong>: godz. <strong>${userStartStop.time || '--'}</strong>`
      };
    }
    if (userStartStop && userEndStop && curMin >= userStartStop.estMin && curMin <= userEndStop.estMin) {
      const minUntilEnd = Math.max(1, Math.round(userEndStop.estMin - curMin));
      return {
        badgeHtml: `<div class="train-live-phase-badge phase-on-trip">🚆 Na Twojej trasie (${userStartStop.name} ➔ ${userEndStop.name})</div>`,
        detailHtml: `Planowy przyjazd do Twojego celu <strong>${userEndStop.name}</strong>: godz. <strong>${userEndStop.time || '--'}</strong> (za ok. ${minUntilEnd} min)`
      };
    }
    if (userEndStop && curMin > userEndStop.estMin) {
      return {
        badgeHtml: `<div class="train-live-phase-badge phase-passed">✅ Minął Twoją stację docelową (${userEndStop.name})</div>`,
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
  if (state.mapProvider === 'google') {
    railwayMapTileLayer = L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
      maxZoom: 20,
      subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      attribution: '&copy; Google Maps'
    });
  } else {
    railwayMapTileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    });
  }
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
      const tagText = isStart ? '🟢 Twój punkt odjazdu' : (isEnd ? '🔴 Twój cel podróży' : 'Twoja trasa');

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
      if (state.mapProvider === 'google') {
        elements.mapExternalLink.href = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(first.name + ' stacja kolejowa')}&destination=${encodeURIComponent(last.name + ' stacja kolejowa')}&travelmode=transit`;
        elements.mapExternalLink.innerHTML = `
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
            <polyline points="15 3 21 3 21 9"></polyline>
            <line x1="10" y1="14" x2="21" y2="3"></line>
          </svg>
          <span>Otwórz w Google Maps ↗</span>
        `;
      } else {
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
    showUpdateSplash();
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
    if (!isAnyModalOpen()) document.body.style.overflow = '';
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
    if (!isAnyModalOpen()) document.body.style.overflow = '';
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

function openSettingsModal() {
  if (elements.settingsModal) {
    if (elements.settingsAppVer) {
      elements.settingsAppVer.textContent = 'Wersja ' + CURRENT_APP_VERSION;
    }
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

function openChangelogModal() {
  if (elements.changelogModal) {
    renderChangelog();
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
  if (elements.changelogModal) {
    elements.changelogModal.classList.remove('open');
    if (!isAnyModalOpen()) document.body.style.overflow = '';
  }
}

function renderChangelog() {
  if (!elements.changelogModalBody) return;
  elements.changelogModalBody.innerHTML = '';

  CHANGELOG.forEach((item) => {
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
function bootstrap() {
  applyTheme(state.theme);
  applyGuiMode(state.guiMode);
  initMapProvider();
  initTrackSegments();
  initRefreshIntervalSettings();
  renderChangelog();
  setupEventListeners();
  renderHomeFavorites();
  updateFavButtonsState();
  updateHeaderFavBadge();
  renderFavoritesModal();
  checkAppUpdateSplash();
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
  if (urlParams.get('station')) {
    setStation(urlParams.get('station'));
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
  initPushSystem().catch(() => {});
  fetchDisruptions().catch(() => {});
  syncServerTime().catch(() => {});
  fetchDailyTrainsStats().catch(() => {});
}

// 1. Service Worker
let swRegistration = null;
async function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    try {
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

// 1b. Favorites System (Cookies & localStorage persistence with Heart icon ❤️)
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
    if (span) span.textContent = isFav ? 'Zapisana ❤️' : 'Ulubiona';
    elements.routeFavBtn.title = isFav ? 'Usuń trasę z ulubionych (pełne serce ❤️)' : 'Dodaj trasę do ulubionych (puste serduszko 🤍)';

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
    btn.title = isFav ? `Usuń stację ${stName} z ulubionych (pełne serce ❤️)` : `Dodaj stację ${stName} do ulubionych (puste serduszko 🤍)`;
    btn.setAttribute('aria-label', isFav ? `Usuń stację ${stName} z ulubionych` : `Dodaj stację ${stName} do ulubionych`);
    const svg = btn.querySelector('svg');
    if (svg) {
      svg.setAttribute('fill', isFav ? '#ef4444' : 'none');
      svg.setAttribute('stroke', '#ef4444');
    }
  });
}

function renderHomeFavorites() {
  if (!elements.homeFavoritesSection || !elements.homeFavoritesList) return;
  
  const hasStations = state.favorites.stations && state.favorites.stations.length > 0;
  const hasRoutes = state.favorites.routes && state.favorites.routes.length > 0;

  if (!hasStations && !hasRoutes) {
    elements.homeFavoritesSection.style.display = 'none';
    return;
  }

  elements.homeFavoritesSection.style.display = 'flex';
  elements.homeFavoritesList.innerHTML = '';

  // Render station favorites
  (state.favorites.stations || []).forEach((st) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'home-fav-pill';
    pill.innerHTML = `
      <span class="fav-type-badge">❤️ Stacja</span>
      <span>${st.name}</span>
    `;
    pill.addEventListener('click', async () => {
      state.lineContextStation = null;
      state.currentStation = { name: st.name, id: st.id || st.name };
      if (elements.currentStationName) elements.currentStationName.textContent = st.name;
      switchView('station');
      await setStation(st.name, st.id);
    });
    elements.homeFavoritesList.appendChild(pill);
  });

  // Render route favorites
  (state.favorites.routes || []).forEach((rt) => {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'home-fav-pill';
    pill.innerHTML = `
      <span class="fav-type-badge">❤️ Trasa</span>
      <span>${rt.from} ➔ ${rt.to}</span>
    `;
    pill.addEventListener('click', () => {
      if (elements.routeFromInput) elements.routeFromInput.value = rt.from;
      if (elements.routeToInput) elements.routeToInput.value = rt.to;
      state.routeFrom.name = rt.from;
      state.routeTo.name = rt.to;
      switchView('route');
      fetchRouteConnections();
    });
    elements.homeFavoritesList.appendChild(pill);
  });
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
        <span class="fav-modal-icon">❤️</span>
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
        <span class="fav-modal-icon">❤️</span>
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

// 2. View Switcher (Home Choice vs Station View vs Route View)
function switchView(viewName, pushHistory = true) {
  if (pushHistory && viewName !== state.activeView) {
    if (viewName === 'home' && history.state && history.state.type === 'view' && history.state.view !== 'home') {
      history.back();
      return;
    }
    navHistory.pushView(viewName, state.currentStation?.name);
  }
  state.activeView = viewName;
  localStorage.setItem('kolej_active_view', viewName);

  const simpleTabs = document.querySelectorAll('.simple-gui-tab');
  simpleTabs.forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.view === viewName);
  });

  if (elements.homeChoiceView) elements.homeChoiceView.style.display = 'none';
  if (elements.stationView) elements.stationView.style.display = 'none';
  if (elements.routeView) elements.routeView.style.display = 'none';
  if (elements.linesView) elements.linesView.style.display = 'none';

  if (viewName === 'home') {
    if (elements.homeChoiceView) elements.homeChoiceView.style.display = 'flex';
    if (elements.disruptionCard) elements.disruptionCard.style.display = 'none';
    clearInterval(state.refreshTimer);
    if (elements.refreshBar) elements.refreshBar.style.width = '100%';
    renderHomeFavorites();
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
    let timeParam;
    let dateParam;

    const isCustomTime = state.scheduleFilter && state.scheduleFilter.mode !== 'now' && state.scheduleFilter.date && state.scheduleFilter.time;
    if (isCustomTime) {
      timeParam = state.scheduleFilter.time;
      const [yyyy, mm, dd] = state.scheduleFilter.date.split('-');
      const [hh, min] = state.scheduleFilter.time.split(':');
      dateParam = `${dd}${mm}${yyyy}${hh}${min}`;
    } else {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const m = String(now.getMinutes()).padStart(2, '0');
      timeParam = `${h}:${m}`;
      const d = String(now.getDate()).padStart(2, '0');
      const mo = String(now.getMonth() + 1).padStart(2, '0');
      const y = now.getFullYear();
      dateParam = `${d}${mo}${y}${h}${m}`;
    }

    const fromIdParam = state.routeFrom.name === fromVal ? state.routeFrom.id : '';
    const toIdParam = state.routeTo.name === toVal ? state.routeTo.id : '';

    const url = `/api/connections?from_name=${encodeURIComponent(fromVal)}&to_name=${encodeURIComponent(toVal)}&from_id=${encodeURIComponent(fromIdParam)}&to_id=${encodeURIComponent(toIdParam)}&time=${timeParam}&date=${dateParam}`;

    const res = await fetch(url);
    if (!res.ok) throw new Error('Błąd pobierania połączeń');

    const data = await res.json();
    state.connections = data.connections || [];
    renderRouteConnections(state.connections, fromVal, toVal);

    if (elements.routeMapAllBtn) {
      elements.routeMapAllBtn.style.display = 'inline-flex';
      elements.routeMapAllBtn.href = getMapRouteUrl(fromVal, toVal);
      elements.routeMapAllBtn.title = state.mapProvider === 'osm' ? 'Pokaż trasę na OpenStreetMap' : 'Pokaż trasę na Google Maps';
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

function renderRouteConnections(connections, fromName, toName) {
  if (!elements.routeResultsList) return;

  // Strictly KM & SKM
  const kmSkmOnly = (connections || []).filter(conn => conn.operator === 'SKM' || conn.operator === 'KM');

  if (!kmSkmOnly || kmSkmOnly.length === 0) {
    if (elements.routeResultsCount) elements.routeResultsCount.textContent = '0 połączeń';
    elements.routeResultsList.innerHTML = `
      <div class="state-container">
        <svg class="state-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
        <div class="state-title">Brak bezpośrednich pociągów</div>
        <div class="state-desc">Nie znaleziono najbliższych połączeń kolejowych na trasie ${fromName} ➔ ${toName}.</div>
      </div>
    `;
    return;
  }

  if (elements.routeResultsCount) elements.routeResultsCount.textContent = `${kmSkmOnly.length} połączeń`;
  elements.routeResultsList.innerHTML = '';

  kmSkmOnly.forEach((conn) => {
    const card = document.createElement('div');
    card.className = 'conn-card';

    // Carrier badge styling
    let badgeClass = 'other';
    const displayLine = conn.line || conn.operator || 'POCIĄG';
    if (conn.operator === 'SKM' || (displayLine && displayLine.startsWith('S'))) {
      badgeClass = 'skm';
    } else if (conn.operator === 'KM' || (displayLine && (displayLine.startsWith('R') || displayLine === 'KM' || displayLine === 'RL' || displayLine.startsWith('RE')))) {
      badgeClass = 'km';
    } else if (conn.operator === 'IC') {
      badgeClass = 'ic';
    }

    const isLate = Boolean(conn.is_late || (conn.delay_minutes && conn.delay_minutes > 0));
    const countdownStr = getMinutesUntil(conn.estimated_departure_time || conn.departure_time, isLate);

    let delayHtml = '';
    if (countdownStr === 'odjechał') {
      delayHtml = `<span class="delay-tag departed">Odjechał</span>`;
    } else if (isLate && conn.delay_minutes > 0) {
      delayHtml = `<span class="delay-tag late">+${conn.delay_minutes} min</span>`;
    } else {
      delayHtml = `<span class="delay-tag on-time">O czasie</span>`;
    }

    const countdownBadge = getCountdownBadge(conn.estimated_departure_time || conn.departure_time, isLate, conn.delay_minutes);
    const taborLabel = conn.train_number ? `nr ${conn.train_number}` : '';
    const intermediateStops = (conn.stops && conn.stops.length > 2) ? conn.stops.slice(1, -1) : [];

    card.innerHTML = `
      <div class="conn-card-top">
        <div class="conn-badge-wrap">
          <span class="line-badge ${badgeClass}">${displayLine}</span>
          <span class="train-carrier-badge">${conn.operator}</span>
          ${taborLabel ? `<span class="train-number-text">${taborLabel}</span>` : ''}
        </div>
        ${delayHtml}
      </div>

      <div class="conn-timeline">
        <div class="conn-point from">
          <div class="conn-time">${conn.departure_time}</div>
          <div class="conn-station-name" title="${conn.from_station}">${conn.from_station}</div>
          ${conn.departure_platform ? `<div class="conn-platform-tag">${conn.departure_platform}</div>` : ''}
        </div>

        <div class="conn-middle">
          <span class="conn-duration-chip">⏱ ${conn.duration || '--'}</span>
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
        ${conn.stops && conn.stops.length > 0 ? `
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
        ` : ''}
        <a href="${getMapRouteUrl(conn.from_station, conn.to_station)}" target="_blank" rel="noopener noreferrer" class="conn-action-pill map-pill" title="Pokaż trasę na mapie (${state.mapProvider === 'osm' ? 'OpenStreetMap' : 'Google Maps'})">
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
        <div class="stops-timeline">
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
}

// Helper: Toast notification
function showToast(message, duration = 3000) {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.className = 'app-toast';
    document.body.appendChild(toast);
  }
  toast.innerHTML = `
    <span class="app-toast-icon">✓</span>
    <span class="app-toast-text">${message}</span>
  `;
  toast.classList.add('visible');

  if (window._toastTimeout) clearTimeout(window._toastTimeout);
  window._toastTimeout = setTimeout(() => {
    toast.classList.remove('visible');
  }, duration);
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
  const shareText = `🚆 Startuję ze stacji ${conn.from_station}\n🛤️ ${stopsPhrase}\n🏁 O ${conn.arrival_time} wysiadam na stacji ${conn.to_station}`;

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

function getMinutesUntil(timeStr, isLate = false) {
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

function getCountdownBadge(timeStr, isLate = false, delayMinutes = 0) {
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
      return `<span class="countdown-badge urgent-red" ${badgeAttrs}>${text}</span>`;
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
    const now = new Date();
    const h = String(now.getHours()).padStart(2, '0');
    const m = String(now.getMinutes()).padStart(2, '0');
    const timeParam = `${h}:${m}`;
    const d = String(now.getDate()).padStart(2, '0');
    const mo = String(now.getMonth() + 1).padStart(2, '0');
    const y = now.getFullYear();
    const dateParam = `${d}${mo}${y}${h}${m}`;

    const url = `/api/departures?id=${encodeURIComponent(state.currentStation.id)}&name=${encodeURIComponent(state.currentStation.name)}&operator_filter=${state.operatorFilter}&time=${timeParam}&date=${dateParam}`;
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

  elements.departuresList.innerHTML = '';

  listToRender.forEach((dep) => {
    const card = document.createElement('div');
    card.className = 'departure-card';

    let lineClass = 'other';
    const displayLine = dep.line || dep.operator || 'POCIĄG';

    if (dep.operator === 'SKM' || (dep.line && dep.line.startsWith('S'))) {
      lineClass = 'skm';
    } else if (dep.operator === 'KM' || (dep.line && (dep.line.startsWith('R') || dep.line === 'KM' || dep.line === 'RL' || dep.line.startsWith('RE')))) {
      lineClass = 'km';
    } else if (dep.operator === 'IC') {
      lineClass = 'ic';
    }

    const isLate = Boolean(dep.is_late || (dep.delay_minutes && dep.delay_minutes > 0));
    const countdownStr = getMinutesUntil(dep.estimated_time || dep.scheduled_time, isLate);

    let delayHtml = '';
    if (countdownStr === 'odjechał') {
      delayHtml = `<span class="delay-tag departed">Odjechał</span>`;
    } else if (isLate && dep.delay_minutes > 0) {
      delayHtml = `<span class="delay-tag late">+${dep.delay_minutes} min</span>`;
    } else {
      delayHtml = `<span class="delay-tag on-time">O czasie</span>`;
    }

    const countdownBadge = getCountdownBadge(dep.estimated_time || dep.scheduled_time, isLate, dep.delay_minutes);
    const taborLabel = dep.carrier || (dep.train_number ? `nr ${dep.train_number}` : '');
    const isFavTrain = isTrainServingFavorite(dep);
    const favHeartBadge = isFavTrain ? `<span class=\"train-fav-badge\" title=\"Pociąg jedzie do Twojej ulubionej stacji (${escapeHtml(dep.direction)})!\">❤️</span>` : '';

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
            <span class="line-badge ${lineClass}">${displayLine}</span>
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
        <a href="${getMapStationUrl(state.currentStation.name, dep.direction)}" target="_blank" rel="noopener noreferrer" class="dep-map-btn" title="Pokaż trasę na mapie (${state.mapProvider === 'osm' ? 'OpenStreetMap' : 'Google Maps'})">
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
                          ? `<span>${escapeHtml(s.name)} 📍</span>`
                          : `<span class="stop-name-link" role="button" tabindex="0" title="Przejdź do rozkładu stacji ${escapeHtml(s.name)}" data-station="${escapeHtml(s.name)}">${escapeHtml(s.name)}</span>`
                        }
                        ${isStopFav ? `<span class=\"train-fav-badge\" title=\"Ulubiona stacja\">❤️</span>` : ''}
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

    elements.departuresList.appendChild(card);
  });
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

    let badgeClass = 'other';
    if (line.operator === 'SKM') badgeClass = 'skm';
    else if (line.operator === 'KM') badgeClass = 'km';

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

async function handlePushToggle(enable) {
  if (!swRegistration || !state.vapidPublicKey) {
    showPushStatus('Brak gotowości usługi push (wymagany jest protokół HTTPS).', 'error');
    if (elements.pushToggle) elements.pushToggle.checked = false;
    return;
  }

  if (enable) {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      showPushStatus('Wymagane jest zezwolenie na powiadomienia w przeglądarce.', 'error');
      if (elements.pushToggle) elements.pushToggle.checked = false;
      return;
    }

    try {
      const convertedKey = urlBase64ToUint8Array(state.vapidPublicKey);
      state.pushSubscription = await swRegistration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: convertedKey
      });

      await savePushToServer();
      if (elements.testPushBtn) elements.testPushBtn.style.display = 'block';
      showPushStatus('Powiadomienia zostały włączone pomyślnie!', 'success');
      updateNotifyBadge(true);
    } catch (err) {
      console.error('Subscription error:', err);
      showPushStatus('Nie udało się zasubskrybować powiadomień.', 'error');
      if (elements.pushToggle) elements.pushToggle.checked = false;
    }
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

// 7. Disruptions
function openDisruptionsModal() {
  if (elements.disruptionsModal) {
    navHistory.pushModal('disruptions');
    elements.disruptionsModal.classList.add('open');
    document.body.style.overflow = 'hidden';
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
        badge.className = `line-badge ${isSkm ? 'skm' : 'km'}`;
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
  if (elements.statDescUpcoming) elements.statDescUpcoming.textContent = `${group.upcoming_pct}% przed sobą`;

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
    renderDisruptions(state.disruptions);
  } catch (err) {
    console.log('Disruptions fetch note:', err);
  }
}

function renderDisruptions(disruptions) {
  const count = disruptions ? disruptions.length : 0;

  if (elements.statsOpBtns) {
    elements.statsOpBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        state.statsTrainsOperator = btn.dataset.statsOp || 'all';
        renderDailyTrainsStats();
      });
    });
  }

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
        elements.homeDisruptionsBtnLabel.textContent = 'Sprawdź szczegóły ▾';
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
        elements.homeDisruptionsBtnLabel.textContent = 'Sprawdź status ▾';
      }
    }
  }

  // Populate Disruptions Modal
  if (elements.disruptionsModalList) {
    if (count === 0) {
      elements.disruptionsModalList.innerHTML = `
        <div class="state-container" style="padding: 24px 0;">
          <div class="state-title" style="color: var(--status-ontime); font-size: 1.1rem; font-weight: 700;">Brak aktywnych utrudnień</div>
          <div class="state-desc" style="font-size: 0.85rem; color: var(--text-muted); margin-top: 6px;">
            Pociągi SKM i Kolei Mazowieckich kursują zgodnie z bieżącym rozkładem.
          </div>
        </div>
      `;
    } else {
      elements.disruptionsModalList.innerHTML = '';
      disruptions.forEach((d) => {
        const item = document.createElement('div');
        const isYesterday = !!d.is_yesterday;
        item.className = `disruptions-modal-item ${isYesterday ? 'yesterday' : ''}`;

        const linesHtml = (d.lines && d.lines.length > 0)
          ? d.lines.map((l) => `<span class="line-badge ${l.startsWith('S') ? 'skm' : (l.startsWith('R') || l === 'KM' || l === 'RL' ? 'km' : 'other')}">${l}</span>`).join(' ')
          : '';

        const dayTagHtml = `<span class="disruptions-day-tag ${isYesterday ? 'tag-yesterday' : 'tag-today'}">${d.day_label || (isYesterday ? 'Wczoraj' : 'Dzisiaj')}</span>`;

        const timeAgoHtml = d.time_ago ? `<span class="disruptions-time-ago">⏱ ${d.time_ago}</span>` : '';
        const pubDateText = d.published_formatted || d.published || '';

        item.innerHTML = `
          <div class="disruptions-modal-meta">
            <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
              <span class="disruptions-modal-source">${d.source}</span>
              ${timeAgoHtml}
              ${dayTagHtml}
            </div>
            ${pubDateText ? `<span class="disruptions-modal-date">${pubDateText}</span>` : ''}
          </div>
          <div class="disruptions-modal-title">${d.title}</div>
          ${linesHtml ? `<div style="display: flex; gap: 5px; flex-wrap: wrap; margin-top: 3px;">${linesHtml}</div>` : ''}
          <div class="disruptions-modal-desc">${d.description}</div>
          ${d.url ? `
            <div class="disruptions-modal-footer">
              <a href="${d.url}" target="_blank" rel="noopener noreferrer" class="disruptions-modal-link">
                Otwórz oficjalny komunikat źródłowy ↗
              </a>
            </div>
          ` : ''}
        `;
        elements.disruptionsModalList.appendChild(item);
      });
    }
  }

  if (!elements.disruptionCard) return;

  if (count === 0) {
    elements.disruptionCard.style.display = 'none';
    return;
  }

  if (state.activeView !== 'home') {
    elements.disruptionCard.style.display = 'block';
  } else {
    elements.disruptionCard.style.display = 'none';
  }

  if (elements.disruptionBadge) {
    elements.disruptionBadge.textContent = `${formatAlertCount(count)}`;
  }

  if (elements.disruptionList) {
    elements.disruptionList.innerHTML = '';
    disruptions.forEach((d) => {
      const item = document.createElement('div');
      const isYesterday = !!d.is_yesterday;
      item.className = `disruption-item ${isYesterday ? 'yesterday' : ''}`;
      const dayTag = `<span class="disruptions-day-tag ${isYesterday ? 'tag-yesterday' : 'tag-today'}" style="margin-left: 4px; font-size: 0.65rem;">${d.day_label || (isYesterday ? 'Wczoraj' : 'Dzisiaj')}</span>`;
      const timeAgoHtml = d.time_ago ? `<span class="disruptions-time-ago" style="margin-left: 5px; font-size: 0.65rem;">⏱ ${d.time_ago}</span>` : '';
      const pubDate = d.published_formatted || d.published || '';

      item.innerHTML = `
        <div class="disruption-item-source">
          <span>${d.source}</span>
          ${timeAgoHtml}
          ${dayTag}
          ${pubDate ? `<span style="margin-left: auto; font-size: 0.72rem; opacity: 0.75;">${pubDate}</span>` : ''}
        </div>
        <div class="disruption-item-heading">${d.title}</div>
        <div class="disruption-item-text">${d.description}</div>
      `;
      elements.disruptionList.appendChild(item);
    });
  }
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
    if (state.activeView !== 'station') return;

    // Do not auto-advance when inspecting future schedule (tomorrow/calendar)
    if (state.scheduleFilter && state.scheduleFilter.mode !== 'now') {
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
      fetchDepartures(true); // background silent refresh without wiping DOM
      fetchDisruptions();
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
          b.className = 'countdown-badge urgent-red';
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
const FALLBACK_LINES_DATA = [
  {
    "id": "S1",
    "operator": "SKM",
    "name": "Linia S1",
    "route": "Otwock ⟷ Pruszków",
    "via": "przez Warszawę Śródmieście",
    "color": "#e11d48",
    "description": "Główna linia średnicowa łącząca Otwock, Wawer, Śródmieście, Zachodnią, Ursus, Piastów i Pruszków.",
    "key_stations": [
      "Otwock",
      "Warszawa Wawer",
      "Warszawa Śródmieście",
      "Warszawa Zachodnia",
      "Pruszków"
    ],
    "directions": [
      {
        "id": "s1_otwock",
        "direction": "Otwock",
        "from": "Pruszków",
        "to": "Otwock",
        "summary": "z Pruszkowa przez Śródmieście do Otwocka",
        "stations": [
          "Pruszków",
          "Piastów",
          "Warszawa Ursus Niedźwiadek",
          "Warszawa Ursus",
          "Warszawa Włochy",
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Olszynka Grochowska",
          "Warszawa Gocławek",
          "Warszawa Wawer",
          "Warszawa Anin",
          "Warszawa Międzylesie",
          "Warszawa Radość",
          "Warszawa Miedzeszyn",
          "Warszawa Falenica",
          "Michalin",
          "Józefów",
          "Świder",
          "Otwock"
        ]
      },
      {
        "id": "s1_wawer",
        "direction": "Warszawa Wawer",
        "from": "Pruszków",
        "to": "Warszawa Wawer",
        "summary": "kursy skrócone z Pruszkowa przez Śródmieście do Warszawy Wawer",
        "stations": [
          "Pruszków",
          "Piastów",
          "Warszawa Ursus Niedźwiadek",
          "Warszawa Ursus",
          "Warszawa Włochy",
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Olszynka Grochowska",
          "Warszawa Gocławek",
          "Warszawa Wawer"
        ]
      },
      {
        "id": "s1_pruszkow",
        "direction": "Pruszków",
        "from": "Otwock",
        "to": "Pruszków",
        "summary": "z Otwocka i Wawra przez Śródmieście do Pruszkowa",
        "stations": [
          "Otwock",
          "Świder",
          "Józefów",
          "Michalin",
          "Warszawa Falenica",
          "Warszawa Miedzeszyn",
          "Warszawa Radość",
          "Warszawa Międzylesie",
          "Warszawa Anin",
          "Warszawa Wawer",
          "Warszawa Gocławek",
          "Warszawa Olszynka Grochowska",
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus",
          "Warszawa Ursus Niedźwiadek",
          "Piastów",
          "Pruszków"
        ]
      }
    ]
  },
  {
    "id": "S2",
    "operator": "SKM",
    "name": "Linia S2",
    "route": "Sulejówek Miłosna ⟷ Warszawa Lotnisko Chopina",
    "via": "przez Warszawę Śródmieście",
    "color": "#e11d48",
    "description": "Łączy Sulejówek, Rembertów i Warszawę Wschodnią ze Śródmieściem, Służewcem oraz Lotniskiem Chopina.",
    "key_stations": [
      "Sulejówek Miłosna",
      "Warszawa Rembertów",
      "Warszawa Śródmieście",
      "Warszawa Służewiec",
      "Warszawa Lotnisko Chopina"
    ],
    "directions": [
      {
        "id": "s2_lotnisko",
        "direction": "Warszawa Lotnisko Chopina",
        "from": "Sulejówek Miłosna",
        "to": "Warszawa Lotnisko Chopina",
        "summary": "z Sulejówka przez Śródmieście i Służewiec na Lotnisko Chopina",
        "stations": [
          "Sulejówek Miłosna",
          "Sulejówek",
          "Warszawa Wola Grzybowska",
          "Warszawa Wesoła",
          "Warszawa Rembertów",
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Lotnisko Chopina"
        ]
      },
      {
        "id": "s2_sulejowek",
        "direction": "Sulejówek Miłosna",
        "from": "Warszawa Lotnisko Chopina",
        "to": "Sulejówek Miłosna",
        "summary": "z Lotniska Chopina przez Śródmieście do Sulejówka Miłosny",
        "stations": [
          "Warszawa Lotnisko Chopina",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Warszawa Wesoła",
          "Warszawa Wola Grzybowska",
          "Sulejówek",
          "Sulejówek Miłosna"
        ]
      }
    ]
  },
  {
    "id": "S3",
    "operator": "SKM",
    "name": "Linia S3",
    "route": "Warszawa Lotnisko Chopina ⟷ Radzymin / Legionowo",
    "via": "przez Warszawę Gdańską",
    "color": "#e11d48",
    "description": "Linia obwodowa łącząca Lotnisko Chopina, Służewiec, Zachodnią, Młynów, Gdańską z Legionowem i Radzyminem.",
    "key_stations": [
      "Warszawa Lotnisko Chopina",
      "Warszawa Zachodnia",
      "Warszawa Młynów",
      "Warszawa Gdańska",
      "Legionowo",
      "Radzymin"
    ],
    "directions": [
      {
        "id": "s3_radzymin",
        "direction": "Radzymin",
        "from": "Warszawa Lotnisko Chopina",
        "to": "Radzymin",
        "summary": "z Lotniska Chopina przez Młynów, Gdańską i Wieliszew do Radzymina",
        "stations": [
          "Warszawa Lotnisko Chopina",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Zoo",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Piaski",
          "Michałów Reginów",
          "Wieliszew",
          "Nieporęt",
          "Dąbkowizna",
          "Radzymin"
        ]
      },
      {
        "id": "s3_legionowo",
        "direction": "Legionowo / Legionowo Piaski",
        "from": "Warszawa Lotnisko Chopina",
        "to": "Legionowo Piaski",
        "summary": "kursy skrócone z Lotniska przez Młynów i Gdańską do Legionowa",
        "stations": [
          "Warszawa Lotnisko Chopina",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Zoo",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Piaski"
        ]
      },
      {
        "id": "s3_lotnisko",
        "direction": "Warszawa Lotnisko Chopina",
        "from": "Radzymin",
        "to": "Warszawa Lotnisko Chopina",
        "summary": "z Radzymina i Legionowa przez Gdańską na Lotnisko Chopina",
        "stations": [
          "Radzymin",
          "Dąbkowizna",
          "Nieporęt",
          "Wieliszew",
          "Michałów Reginów",
          "Legionowo Piaski",
          "Legionowo",
          "Warszawa Choszczówka",
          "Warszawa Płudy",
          "Warszawa Żerań",
          "Warszawa Toruńska",
          "Warszawa Zoo",
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Lotnisko Chopina"
        ]
      }
    ]
  },
  {
    "id": "S4",
    "operator": "SKM",
    "name": "Linia S4",
    "route": "Piaseczno ⟷ Zegrze Południowe / Wieliszew",
    "via": "przez Warszawę Gdańską i Młynów",
    "color": "#e11d48",
    "description": "Północno-południowa linia łącząca Piaseczno, Służewiec, Zachodnią, Młynów, Gdańską, Legionowo i Jezioro Zegrzyńskie.",
    "key_stations": [
      "Piaseczno",
      "Warszawa Służewiec",
      "Warszawa Młynów",
      "Warszawa Gdańska",
      "Legionowo",
      "Wieliszew",
      "Zegrze Południowe"
    ],
    "directions": [
      {
        "id": "s4_zegrze",
        "direction": "Zegrze Południowe",
        "from": "Piaseczno",
        "to": "Zegrze Południowe",
        "summary": "z Piaseczna przez Młynów i Gdańską nad Jezioro Zegrzyńskie",
        "stations": [
          "Piaseczno",
          "Nowa Iwiczna",
          "Warszawa Jeziorki",
          "Warszawa Dawidy",
          "Warszawa Okęcie",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Zoo",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Piaski",
          "Michałów Reginów",
          "Wieliszew",
          "Zegrze Południowe"
        ]
      },
      {
        "id": "s4_wieliszew",
        "direction": "Wieliszew",
        "from": "Piaseczno",
        "to": "Wieliszew",
        "summary": "kursy skrócone z Piaseczna przez Młynów i Gdańską do Wieliszewa",
        "stations": [
          "Piaseczno",
          "Nowa Iwiczna",
          "Warszawa Jeziorki",
          "Warszawa Dawidy",
          "Warszawa Okęcie",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Zoo",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Piaski",
          "Michałów Reginów",
          "Wieliszew"
        ]
      },
      {
        "id": "s4_piaseczno",
        "direction": "Piaseczno",
        "from": "Zegrze Południowe",
        "to": "Piaseczno",
        "summary": "z Zegrza Południowego i Wieliszewa przez Gdańską do Piaseczna",
        "stations": [
          "Zegrze Południowe",
          "Wieliszew",
          "Michałów Reginów",
          "Legionowo Piaski",
          "Legionowo",
          "Warszawa Choszczówka",
          "Warszawa Płudy",
          "Warszawa Żerań",
          "Warszawa Toruńska",
          "Warszawa Zoo",
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno"
        ]
      }
    ]
  },
  {
    "id": "S40",
    "operator": "SKM",
    "name": "Linia S40",
    "route": "Piaseczno ⟷ Warszawa Główna",
    "via": "przez Warszawę Służewiec i Zachodnią",
    "color": "#e11d48",
    "description": "Szczytowa linia zasilająca relację Piaseczno - Warszawa Główna.",
    "key_stations": [
      "Piaseczno",
      "Warszawa Jeziorki",
      "Warszawa Służewiec",
      "Warszawa Zachodnia",
      "Warszawa Główna"
    ],
    "directions": [
      {
        "id": "s40_glowna",
        "direction": "Warszawa Główna",
        "from": "Piaseczno",
        "to": "Warszawa Główna",
        "summary": "z Piaseczna przez Służewiec i Zachodnią do Warszawy Głównej",
        "stations": [
          "Piaseczno",
          "Nowa Iwiczna",
          "Warszawa Jeziorki",
          "Warszawa Dawidy",
          "Warszawa Okęcie",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Główna"
        ]
      },
      {
        "id": "s40_piaseczno",
        "direction": "Piaseczno",
        "from": "Warszawa Główna",
        "to": "Piaseczno",
        "summary": "z Warszawy Głównej przez Zachodnią i Służewiec do Piaseczna",
        "stations": [
          "Warszawa Główna",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno"
        ]
      }
    ]
  },
  {
    "id": "R1",
    "operator": "KM",
    "name": "Linia R1",
    "route": "Warszawa ⟷ Skierniewice",
    "via": "przez Pruszków, Grodzisk Maz. i Żyrardów",
    "color": "#16a34a",
    "description": "Linia wiedeńska KM łącząca Warszawę z Pruszkowem, Grodziskiem Mazowieckim, Żyrardowem i Skierniewicami.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Śródmieście",
      "Warszawa Zachodnia",
      "Pruszków",
      "Grodzisk Mazowiecki",
      "Żyrardów",
      "Skierniewice"
    ],
    "directions": [
      {
        "id": "r1_skierniewice",
        "direction": "Skierniewice",
        "from": "Warszawa Wschodnia",
        "to": "Skierniewice",
        "summary": "z Warszawy przez Pruszków, Grodzisk i Żyrardów do Skierniewic",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus",
          "Warszawa Ursus Niedźwiadek",
          "Piastów",
          "Pruszków",
          "Parzniew",
          "Brwinów",
          "Milanówek",
          "Grodzisk Mazowiecki",
          "Jaktorów",
          "Międzyborów",
          "Żyrardów",
          "Sucha Żyrardowska",
          "Jesionka",
          "Radziwiłłów Mazowiecki",
          "Skierniewice Rawka",
          "Skierniewice"
        ]
      },
      {
        "id": "r1_zyrardow",
        "direction": "Żyrardów",
        "from": "Warszawa Wschodnia",
        "to": "Żyrardów",
        "summary": "kursy do Żyrardowa przez Pruszków i Grodzisk Mazowiecki",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus",
          "Warszawa Ursus Niedźwiadek",
          "Piastów",
          "Pruszków",
          "Parzniew",
          "Brwinów",
          "Milanówek",
          "Grodzisk Mazowiecki",
          "Jaktorów",
          "Międzyborów",
          "Żyrardów"
        ]
      },
      {
        "id": "r1_grodzisk",
        "direction": "Grodzisk Mazowiecki",
        "from": "Warszawa Wschodnia",
        "to": "Grodzisk Mazowiecki",
        "summary": "kursy strefowe z Warszawy do Grodziska Mazowieckiego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus",
          "Warszawa Ursus Niedźwiadek",
          "Piastów",
          "Pruszków",
          "Parzniew",
          "Brwinów",
          "Milanówek",
          "Grodzisk Mazowiecki"
        ]
      },
      {
        "id": "r1_warszawa",
        "direction": "Warszawa Wschodnia / Główna",
        "from": "Skierniewice",
        "to": "Warszawa Wschodnia",
        "summary": "ze Skierniewic, Żyrardowa i Grodziska Maz. do Warszawy",
        "stations": [
          "Skierniewice",
          "Skierniewice Rawka",
          "Radziwiłłów Mazowiecki",
          "Jesionka",
          "Sucha Żyrardowska",
          "Żyrardów",
          "Międzyborów",
          "Jaktorów",
          "Grodzisk Mazowiecki",
          "Milanówek",
          "Brwinów",
          "Parzniew",
          "Pruszków",
          "Piastów",
          "Warszawa Ursus Niedźwiadek",
          "Warszawa Ursus",
          "Warszawa Włochy",
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "RE1",
    "operator": "KM",
    "name": "Linia RE1 (Przyspieszony)",
    "route": "Warszawa ⟷ Skierniewice",
    "via": "przyspieszony (tylko główne stacje)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM łączący Warszawę z Pruszkowem, Grodziskiem, Żyrardowem i Skierniewicami.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Centralna",
      "Warszawa Zachodnia",
      "Pruszków",
      "Grodzisk Mazowiecki",
      "Żyrardów",
      "Skierniewice"
    ],
    "directions": [
      {
        "id": "re1_skierniewice",
        "direction": "Skierniewice",
        "from": "Warszawa Wschodnia",
        "to": "Skierniewice",
        "summary": "przyspieszony: z Warszawy przez Grodzisk i Żyrardów do Skierniewic",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Pruszków",
          "Grodzisk Mazowiecki",
          "Żyrardów",
          "Skierniewice"
        ]
      },
      {
        "id": "re1_grodzisk",
        "direction": "Grodzisk Mazowiecki",
        "from": "Warszawa Wschodnia",
        "to": "Grodzisk Mazowiecki",
        "summary": "przyspieszony: kursy do Grodziska Mazowieckiego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Pruszków",
          "Grodzisk Mazowiecki"
        ]
      },
      {
        "id": "re1_warszawa",
        "direction": "Warszawa Wschodnia",
        "from": "Skierniewice",
        "to": "Warszawa Wschodnia",
        "summary": "przyspieszony: ze Skierniewic i Żyrardowa do Warszawy",
        "stations": [
          "Skierniewice",
          "Żyrardów",
          "Grodzisk Mazowiecki",
          "Pruszków",
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "R2",
    "operator": "KM",
    "name": "Linia R2",
    "route": "Warszawa ⟷ Siedlce / Łuków",
    "via": "przez Mińsk Mazowiecki i Mrozy",
    "color": "#16a34a",
    "description": "Linia terespolska KM łącząca Warszawę z Sulejówkiem, Mińskiem Mazowieckim, Siedlcami i Łukowem.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Śródmieście",
      "Warszawa Wschodnia",
      "Mińsk Mazowiecki",
      "Mrozy",
      "Siedlce",
      "Łuków"
    ],
    "directions": [
      {
        "id": "r2_lukow",
        "direction": "Łuków",
        "from": "Warszawa Zachodnia",
        "to": "Łuków",
        "summary": "pełna relacja z Warszawy przez Mińsk Mazowiecki i Siedlce do Łukowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Warszawa Wesoła",
          "Warszawa Wola Grzybowska",
          "Sulejówek",
          "Sulejówek Miłosna",
          "Halinów",
          "Cisie",
          "Dębe Wielkie",
          "Nowe Dębe Wielkie",
          "Wrzosów",
          "Mińsk Mazowiecki Anielina",
          "Mińsk Mazowiecki",
          "Barcząca",
          "Mrozy",
          "Grodziszcze Mazowieckie",
          "Sosnowe",
          "Koszewnica",
          "Kotuń",
          "Sabinka",
          "Siedlce Zachodnie",
          "Siedlce",
          "Siedlce Wschodnie",
          "Białki Siedleckie",
          "Kosiorki",
          "Borki Kosy",
          "Dziewule",
          "Radomyśl",
          "Krynka Łukowska",
          "Łuków Zapowiednik",
          "Łuków"
        ]
      },
      {
        "id": "r2_siedlce",
        "direction": "Siedlce",
        "from": "Warszawa Zachodnia",
        "to": "Siedlce",
        "summary": "główna relacja z Warszawy przez Mińsk Mazowiecki do Siedlec",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Warszawa Wesoła",
          "Warszawa Wola Grzybowska",
          "Sulejówek",
          "Sulejówek Miłosna",
          "Halinów",
          "Cisie",
          "Dębe Wielkie",
          "Nowe Dębe Wielkie",
          "Wrzosów",
          "Mińsk Mazowiecki Anielina",
          "Mińsk Mazowiecki",
          "Barcząca",
          "Mrozy",
          "Grodziszcze Mazowieckie",
          "Sosnowe",
          "Koszewnica",
          "Kotuń",
          "Sabinka",
          "Siedlce Zachodnie"
        ]
      },
      {
        "id": "r2_minsk",
        "direction": "Mińsk Mazowiecki",
        "from": "Warszawa Zachodnia",
        "to": "Mińsk Mazowiecki",
        "summary": "częste kursy strefowe z Warszawy do Mińska Mazowieckiego",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Warszawa Wesoła",
          "Warszawa Wola Grzybowska",
          "Sulejówek",
          "Sulejówek Miłosna",
          "Halinów",
          "Cisie",
          "Dębe Wielkie",
          "Nowe Dębe Wielkie",
          "Wrzosów",
          "Mińsk Mazowiecki Anielina"
        ]
      },
      {
        "id": "r2_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Łuków",
        "to": "Warszawa Zachodnia",
        "summary": "z Łukowa, Siedlec i Mińska Mazowieckiego do Warszawy",
        "stations": [
          "Łuków",
          "Łuków Zapowiednik",
          "Krynka Łukowska",
          "Radomyśl",
          "Dziewule",
          "Borki Kosy",
          "Kosiorki",
          "Białki Siedleckie",
          "Siedlce Wschodnie",
          "Siedlce",
          "Siedlce Zachodnie",
          "Sabinka",
          "Kotuń",
          "Koszewnica",
          "Sosnowe",
          "Grodziszcze Mazowieckie",
          "Mrozy",
          "Barcząca",
          "Mińsk Mazowiecki",
          "Mińsk Mazowiecki Anielina",
          "Wrzosów",
          "Nowe Dębe Wielkie",
          "Dębe Wielkie",
          "Cisie",
          "Halinów",
          "Sulejówek Miłosna",
          "Sulejówek",
          "Warszawa Wola Grzybowska",
          "Warszawa Wesoła",
          "Warszawa Rembertów",
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "RE2",
    "operator": "KM",
    "name": "Linia RE2 (Przyspieszony)",
    "route": "Warszawa ⟷ Siedlce / Łuków",
    "via": "przyspieszony (np. Łukowianka)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM łączący Warszawę z Mińskiem Mazowieckim, Mrozami, Siedlcami i Łukowem.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Centralna",
      "Warszawa Wschodnia",
      "Mińsk Mazowiecki",
      "Mrozy",
      "Siedlce",
      "Łuków"
    ],
    "directions": [
      {
        "id": "re2_lukow",
        "direction": "Łuków",
        "from": "Warszawa Zachodnia",
        "to": "Łuków",
        "summary": "przyspieszony: z Warszawy przez Mińsk Maz. i Siedlce do Łukowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Sulejówek Miłosna",
          "Mińsk Mazowiecki",
          "Mrozy",
          "Kotuń",
          "Siedlce",
          "Łuków"
        ]
      },
      {
        "id": "re2_siedlce",
        "direction": "Siedlce",
        "from": "Warszawa Zachodnia",
        "to": "Siedlce",
        "summary": "przyspieszony: z Warszawy przez Mińsk Mazowiecki do Siedlec",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia",
          "Warszawa Rembertów",
          "Sulejówek Miłosna",
          "Mińsk Mazowiecki",
          "Mrozy",
          "Kotuń",
          "Siedlce"
        ]
      },
      {
        "id": "re2_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Łuków",
        "to": "Warszawa Zachodnia",
        "summary": "przyspieszony: z Łukowa i Siedlec do Warszawy",
        "stations": [
          "Łuków",
          "Siedlce",
          "Kotuń",
          "Mrozy",
          "Mińsk Mazowiecki",
          "Sulejówek Miłosna",
          "Warszawa Rembertów",
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "R3",
    "operator": "KM",
    "name": "Linia R3",
    "route": "Warszawa ⟷ Łowicz Główny / Kutno",
    "via": "przez Błonie, Ożarów Maz. i Sochaczew",
    "color": "#16a34a",
    "description": "Linia łącząca Warszawę z Błoniem, Sochaczewem, Łowiczem i Kutnem.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Śródmieście",
      "Warszawa Zachodnia",
      "Ożarów Mazowiecki",
      "Błonie",
      "Sochaczew",
      "Łowicz Główny",
      "Kutno"
    ],
    "directions": [
      {
        "id": "r3_kutno",
        "direction": "Kutno",
        "from": "Warszawa Wschodnia",
        "to": "Kutno",
        "summary": "pełna relacja z Warszawy przez Sochaczew i Łowicz do Kutna",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus Północny",
          "Warszawa Gołąbki",
          "Ożarów Mazowiecki",
          "Płochocin",
          "Błonie",
          "Witanów",
          "Boża Wola",
          "Seroki",
          "Teresin Niepokalanów",
          "Piasecznica",
          "Sochaczew",
          "Kornelin",
          "Leonów",
          "Kęszyce",
          "Jasionna Łowicka",
          "Bednary",
          "Mysłaków",
          "Łowicz Główny",
          "Niedźwiada Łowicka",
          "Jackowice",
          "Zosinów",
          "Żychlin",
          "Złotniki Kutnowskie",
          "Sklęczki",
          "Kutno"
        ]
      },
      {
        "id": "r3_lowicz",
        "direction": "Łowicz Główny",
        "from": "Warszawa Wschodnia",
        "to": "Łowicz Główny",
        "summary": "główna relacja z Warszawy przez Błonie i Sochaczew do Łowicza Głównego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus Północny",
          "Warszawa Gołąbki",
          "Ożarów Mazowiecki",
          "Płochocin",
          "Błonie",
          "Witanów",
          "Boża Wola",
          "Seroki",
          "Teresin Niepokalanów",
          "Piasecznica",
          "Sochaczew",
          "Kornelin",
          "Leonów",
          "Kęszyce",
          "Jasionna Łowicka",
          "Bednary",
          "Mysłaków",
          "Łowicz Główny"
        ]
      },
      {
        "id": "r3_sochaczew",
        "direction": "Sochaczew",
        "from": "Warszawa Wschodnia",
        "to": "Sochaczew",
        "summary": "częste kursy aglomeracyjne z Warszawy przez Błonie do Sochaczewa",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus Północny",
          "Warszawa Gołąbki",
          "Ożarów Mazowiecki",
          "Płochocin",
          "Błonie",
          "Witanów",
          "Boża Wola",
          "Seroki",
          "Teresin Niepokalanów",
          "Piasecznica",
          "Sochaczew"
        ]
      },
      {
        "id": "r3_blonie",
        "direction": "Błonie",
        "from": "Warszawa Wschodnia",
        "to": "Błonie",
        "summary": "kursy strefowe z Warszawy przez Ożarów do Błonia",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia",
          "Warszawa Włochy",
          "Warszawa Ursus Północny",
          "Warszawa Gołąbki",
          "Ożarów Mazowiecki",
          "Płochocin",
          "Błonie"
        ]
      },
      {
        "id": "r3_warszawa",
        "direction": "Warszawa Wschodnia / Główna",
        "from": "Kutno",
        "to": "Warszawa Wschodnia",
        "summary": "z Kutna, Łowicza, Sochaczewa i Błonia do Warszawy",
        "stations": [
          "Kutno",
          "Sklęczki",
          "Złotniki Kutnowskie",
          "Żychlin",
          "Zosinów",
          "Jackowice",
          "Niedźwiada Łowicka",
          "Łowicz Główny",
          "Mysłaków",
          "Bednary",
          "Jasionna Łowicka",
          "Kęszyce",
          "Leonów",
          "Kornelin",
          "Sochaczew",
          "Piasecznica",
          "Teresin Niepokalanów",
          "Seroki",
          "Boża Wola",
          "Witanów",
          "Błonie",
          "Płochocin",
          "Ożarów Mazowiecki",
          "Warszawa Gołąbki",
          "Warszawa Ursus Północny",
          "Warszawa Włochy",
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "RE3",
    "operator": "KM",
    "name": "Linia RE3 (Przyspieszony)",
    "route": "Warszawa ⟷ Łowicz Główny / Kutno",
    "via": "przyspieszony (np. Mazovia)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM łączący Warszawę z Błoniem, Sochaczewem, Łowiczem i Kutnem.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Centralna",
      "Warszawa Zachodnia",
      "Ożarów Mazowiecki",
      "Błonie",
      "Sochaczew",
      "Łowicz Główny",
      "Kutno"
    ],
    "directions": [
      {
        "id": "re3_kutno",
        "direction": "Kutno",
        "from": "Warszawa Wschodnia",
        "to": "Kutno",
        "summary": "przyspieszony: z Warszawy przez Sochaczew i Łowicz do Kutna",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Ożarów Mazowiecki",
          "Błonie",
          "Teresin Niepokalanów",
          "Sochaczew",
          "Bednary",
          "Łowicz Główny",
          "Żychlin",
          "Kutno"
        ]
      },
      {
        "id": "re3_lowicz",
        "direction": "Łowicz Główny",
        "from": "Warszawa Wschodnia",
        "to": "Łowicz Główny",
        "summary": "przyspieszony: z Warszawy do Łowicza Głównego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Ożarów Mazowiecki",
          "Błonie",
          "Teresin Niepokalanów",
          "Sochaczew",
          "Bednary",
          "Łowicz Główny"
        ]
      },
      {
        "id": "re3_warszawa",
        "direction": "Warszawa Wschodnia",
        "from": "Kutno",
        "to": "Warszawa Wschodnia",
        "summary": "przyspieszony: z Kutna i Łowicza do Warszawy",
        "stations": [
          "Kutno",
          "Żychlin",
          "Łowicz Główny",
          "Bednary",
          "Sochaczew",
          "Teresin Niepokalanów",
          "Błonie",
          "Ożarów Mazowiecki",
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "R6",
    "operator": "KM",
    "name": "Linia R6",
    "route": "Warszawa Wileńska ⟷ Tłuszcz",
    "via": "przez Ząbki, Zielonkę i Wołomin",
    "color": "#16a34a",
    "description": "Intensywna linia podmiejska z Warszawy Wileńskiej do Wołomina i Tłuszcza.",
    "key_stations": [
      "Warszawa Wileńska",
      "Ząbki",
      "Zielonka",
      "Kobyłka",
      "Wołomin",
      "Tłuszcz"
    ],
    "directions": [
      {
        "id": "r6_tluszcz",
        "direction": "Tłuszcz",
        "from": "Warszawa Wileńska",
        "to": "Tłuszcz",
        "summary": "z Warszawy Wileńskiej przez Wołomin do Tłuszcza",
        "stations": [
          "Warszawa Wileńska",
          "Ząbki",
          "Zielonka",
          "Kobyłka Ossów",
          "Kobyłka",
          "Wołomin",
          "Wołomin Słoneczna",
          "Zagościniec",
          "Dobczyn",
          "Klembów",
          "Jasienica Mazowiecka",
          "Tłuszcz"
        ]
      },
      {
        "id": "r6_wolomin",
        "direction": "Wołomin Słoneczna",
        "from": "Warszawa Wileńska",
        "to": "Wołomin Słoneczna",
        "summary": "częste kursy strefowe z Warszawy Wileńskiej do Wołomina",
        "stations": [
          "Warszawa Wileńska",
          "Ząbki",
          "Zielonka",
          "Kobyłka Ossów",
          "Kobyłka",
          "Wołomin",
          "Wołomin Słoneczna"
        ]
      },
      {
        "id": "r6_wilenska",
        "direction": "Warszawa Wileńska",
        "from": "Tłuszcz",
        "to": "Warszawa Wileńska",
        "summary": "z Tłuszcza i Wołomina do Warszawy Wileńskiej",
        "stations": [
          "Tłuszcz",
          "Jasienica Mazowiecka",
          "Klembów",
          "Dobczyn",
          "Zagościniec",
          "Wołomin Słoneczna",
          "Wołomin",
          "Kobyłka",
          "Kobyłka Ossów",
          "Zielonka",
          "Ząbki",
          "Warszawa Wileńska"
        ]
      }
    ]
  },
  {
    "id": "R60",
    "operator": "KM",
    "name": "Linia R60",
    "route": "Warszawa Wileńska ⟷ Małkinia / Czyżew",
    "via": "przez Wołomin, Tłuszcz, Łochów i Małkinię",
    "color": "#16a34a",
    "description": "Główna linia białostocka KM z Warszawy Wileńskiej przez Tłuszcz i Łochów do Małkini i Czyżewa.",
    "key_stations": [
      "Warszawa Wileńska",
      "Zielonka",
      "Wołomin",
      "Tłuszcz",
      "Łochów",
      "Małkinia",
      "Czyżew"
    ],
    "directions": [
      {
        "id": "r60_czyzew",
        "direction": "Czyżew",
        "from": "Warszawa Wileńska",
        "to": "Czyżew",
        "summary": "pełna relacja z Warszawy Wileńskiej przez Tłuszcz i Małkinię do Czyżewa",
        "stations": [
          "Warszawa Wileńska",
          "Ząbki",
          "Zielonka",
          "Kobyłka Ossów",
          "Kobyłka",
          "Wołomin",
          "Wołomin Słoneczna",
          "Zagościniec",
          "Dobczyn",
          "Klembów",
          "Jasienica Mazowiecka",
          "Tłuszcz",
          "Chrzęsne",
          "Mokra Wieś",
          "Barchów",
          "Łochów",
          "Ostrówek Węgrowski",
          "Topór",
          "Sadowne Węgrowskie",
          "Prostyń",
          "Małkinia",
          "Zaręby Kościelne",
          "Kietlanka",
          "Szulborze Wielkie",
          "Czyżew"
        ]
      },
      {
        "id": "r60_malkinia",
        "direction": "Małkinia",
        "from": "Warszawa Wileńska",
        "to": "Małkinia",
        "summary": "główna relacja z Warszawy Wileńskiej przez Łochów do Małkini",
        "stations": [
          "Warszawa Wileńska",
          "Ząbki",
          "Zielonka",
          "Kobyłka Ossów",
          "Kobyłka",
          "Wołomin",
          "Wołomin Słoneczna",
          "Zagościniec",
          "Dobczyn",
          "Klembów",
          "Jasienica Mazowiecka",
          "Tłuszcz",
          "Chrzęsne",
          "Mokra Wieś",
          "Barchów",
          "Łochów",
          "Ostrówek Węgrowski",
          "Topór",
          "Sadowne Węgrowskie",
          "Prostyń",
          "Małkinia"
        ]
      },
      {
        "id": "r60_lochow",
        "direction": "Łochów",
        "from": "Warszawa Wileńska",
        "to": "Łochów",
        "summary": "kursy z Warszawy Wileńskiej przez Tłuszcz do Łochowa",
        "stations": [
          "Warszawa Wileńska",
          "Ząbki",
          "Zielonka",
          "Kobyłka Ossów",
          "Kobyłka",
          "Wołomin",
          "Wołomin Słoneczna",
          "Zagościniec",
          "Dobczyn",
          "Klembów",
          "Jasienica Mazowiecka",
          "Tłuszcz",
          "Chrzęsne",
          "Mokra Wieś",
          "Barchów",
          "Łochów"
        ]
      },
      {
        "id": "r60_wilenska",
        "direction": "Warszawa Wileńska",
        "from": "Czyżew",
        "to": "Warszawa Wileńska",
        "summary": "z Czyżewa, Małkini i Łochowa do Warszawy Wileńskiej",
        "stations": [
          "Czyżew",
          "Szulborze Wielkie",
          "Kietlanka",
          "Zaręby Kościelne",
          "Małkinia",
          "Prostyń",
          "Sadowne Węgrowskie",
          "Topór",
          "Ostrówek Węgrowski",
          "Łochów",
          "Barchów",
          "Mokra Wieś",
          "Chrzęsne",
          "Tłuszcz",
          "Jasienica Mazowiecka",
          "Klembów",
          "Dobczyn",
          "Zagościniec",
          "Wołomin Słoneczna",
          "Wołomin",
          "Kobyłka",
          "Kobyłka Ossów",
          "Zielonka",
          "Ząbki",
          "Warszawa Wileńska"
        ]
      }
    ]
  },
  {
    "id": "RE6",
    "operator": "KM",
    "name": "Linia RE6 (Przyspieszony)",
    "route": "Warszawa Wileńska ⟷ Czyżew / Małkinia",
    "via": "przyspieszony (np. Czyżyk)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM z Warszawy Wileńskiej przez Wołomin, Tłuszcz i Łochów do Małkini i Czyżewa.",
    "key_stations": [
      "Warszawa Wileńska",
      "Zielonka",
      "Wołomin",
      "Tłuszcz",
      "Łochów",
      "Małkinia",
      "Czyżew"
    ],
    "directions": [
      {
        "id": "re6_czyzew",
        "direction": "Czyżew",
        "from": "Warszawa Wileńska",
        "to": "Czyżew",
        "summary": "przyspieszony: z Warszawy Wileńskiej przez Tłuszcz i Małkinię do Czyżewa",
        "stations": [
          "Warszawa Wileńska",
          "Zielonka",
          "Wołomin",
          "Tłuszcz",
          "Łochów",
          "Sadowne Węgrowskie",
          "Małkinia",
          "Zaręby Kościelne",
          "Czyżew"
        ]
      },
      {
        "id": "re6_malkinia",
        "direction": "Małkinia",
        "from": "Warszawa Wileńska",
        "to": "Małkinia",
        "summary": "przyspieszony: z Warszawy Wileńskiej przez Łochów do Małkini",
        "stations": [
          "Warszawa Wileńska",
          "Zielonka",
          "Wołomin",
          "Tłuszcz",
          "Łochów",
          "Sadowne Węgrowskie",
          "Małkinia"
        ]
      },
      {
        "id": "re6_wilenska",
        "direction": "Warszawa Wileńska",
        "from": "Czyżew",
        "to": "Warszawa Wileńska",
        "summary": "przyspieszony: z Czyżewa i Małkini do Warszawy Wileńskiej",
        "stations": [
          "Czyżew",
          "Zaręby Kościelne",
          "Małkinia",
          "Sadowne Węgrowskie",
          "Łochów",
          "Tłuszcz",
          "Wołomin",
          "Zielonka",
          "Warszawa Wileńska"
        ]
      }
    ]
  },
  {
    "id": "R7",
    "operator": "KM",
    "name": "Linia R7",
    "route": "Warszawa ⟷ Dęblin",
    "via": "przez Otwock, Celestynów, Pilawę i Garwolin",
    "color": "#16a34a",
    "description": "Linia nadwiślańska KM w kierunku Lubelszczyzny przez Otwock, Pilawę, Garwolin i Dęblin.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Śródmieście",
      "Warszawa Wschodnia",
      "Otwock",
      "Celestynów",
      "Pilawa",
      "Garwolin",
      "Dęblin"
    ],
    "directions": [
      {
        "id": "r7_deblin",
        "direction": "Dęblin",
        "from": "Warszawa Zachodnia",
        "to": "Dęblin",
        "summary": "pełna relacja z Warszawy przez Otwock, Pilawę i Garwolin do Dęblina",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Olszynka Grochowska",
          "Warszawa Gocławek",
          "Warszawa Wawer",
          "Warszawa Anin",
          "Warszawa Międzylesie",
          "Warszawa Radość",
          "Warszawa Miedzeszyn",
          "Warszawa Falenica",
          "Michalin",
          "Józefów",
          "Świder",
          "Otwock",
          "Śródborów",
          "Pogorzel Warszawska",
          "Stara Wieś",
          "Celestynów",
          "Kołbiel",
          "Chrosna",
          "Zabieżki",
          "Augustówka",
          "Pilawa",
          "Garwolin",
          "Ruda Talubska",
          "Wola Rowska",
          "Łaskarzew Majdan",
          "Leokadia",
          "Sobolew",
          "Grabów Szlachecki",
          "Mika",
          "Życzyn",
          "Rokitnia Stara",
          "Dęblin"
        ]
      },
      {
        "id": "r7_pilawa",
        "direction": "Pilawa / Celestynów",
        "from": "Warszawa Zachodnia",
        "to": "Pilawa",
        "summary": "kursy strefowe z Warszawy przez Otwock do Celestynowa i Pilawy",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Olszynka Grochowska",
          "Warszawa Gocławek",
          "Warszawa Wawer",
          "Warszawa Anin",
          "Warszawa Międzylesie",
          "Warszawa Radość",
          "Warszawa Miedzeszyn",
          "Warszawa Falenica",
          "Michalin",
          "Józefów",
          "Świder",
          "Otwock",
          "Śródborów",
          "Pogorzel Warszawska",
          "Stara Wieś",
          "Celestynów",
          "Kołbiel",
          "Chrosna",
          "Zabieżki",
          "Augustówka",
          "Pilawa"
        ]
      },
      {
        "id": "r7_otwock",
        "direction": "Otwock",
        "from": "Warszawa Zachodnia",
        "to": "Otwock",
        "summary": "kursy aglomeracyjne z Warszawy do Otwocka",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Olszynka Grochowska",
          "Warszawa Gocławek",
          "Warszawa Wawer",
          "Warszawa Anin",
          "Warszawa Międzylesie",
          "Warszawa Radość",
          "Warszawa Miedzeszyn",
          "Warszawa Falenica",
          "Michalin",
          "Józefów",
          "Świder",
          "Otwock"
        ]
      },
      {
        "id": "r7_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Dęblin",
        "to": "Warszawa Zachodnia",
        "summary": "z Dęblina, Garwolina i Otwocka do Warszawy",
        "stations": [
          "Dęblin",
          "Rokitnia Stara",
          "Życzyn",
          "Mika",
          "Grabów Szlachecki",
          "Sobolew",
          "Leokadia",
          "Łaskarzew Majdan",
          "Wola Rowska",
          "Ruda Talubska",
          "Garwolin",
          "Pilawa",
          "Augustówka",
          "Zabieżki",
          "Chrosna",
          "Kołbiel",
          "Celestynów",
          "Stara Wieś",
          "Pogorzel Warszawska",
          "Śródborów",
          "Otwock",
          "Świder",
          "Józefów",
          "Michalin",
          "Warszawa Falenica",
          "Warszawa Miedzeszyn",
          "Warszawa Radość",
          "Warszawa Międzylesie",
          "Warszawa Anin",
          "Warszawa Wawer",
          "Warszawa Gocławek",
          "Warszawa Olszynka Grochowska",
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "RE7",
    "operator": "KM",
    "name": "Linia RE7 (Przyspieszony)",
    "route": "Warszawa ⟷ Dęblin",
    "via": "przyspieszony (Otwock, Pilawa, Garwolin, Dęblin)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM na linii nadwiślańskiej do Otwocka, Pilawy, Garwolina i Dęblina.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Centralna",
      "Warszawa Wschodnia",
      "Otwock",
      "Pilawa",
      "Garwolin",
      "Dęblin"
    ],
    "directions": [
      {
        "id": "re7_deblin",
        "direction": "Dęblin",
        "from": "Warszawa Zachodnia",
        "to": "Dęblin",
        "summary": "przyspieszony: z Warszawy przez Otwock i Pilawę do Dęblina",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia",
          "Warszawa Wawer",
          "Warszawa Falenica",
          "Otwock",
          "Celestynów",
          "Pilawa",
          "Garwolin",
          "Sobolew",
          "Dęblin"
        ]
      },
      {
        "id": "re7_pilawa",
        "direction": "Pilawa",
        "from": "Warszawa Zachodnia",
        "to": "Pilawa",
        "summary": "przyspieszony: z Warszawy do Pilawy",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia",
          "Warszawa Wawer",
          "Warszawa Falenica",
          "Otwock",
          "Celestynów",
          "Pilawa"
        ]
      },
      {
        "id": "re7_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Dęblin",
        "to": "Warszawa Zachodnia",
        "summary": "przyspieszony: z Dęblina i Pilawy do Warszawy",
        "stations": [
          "Dęblin",
          "Sobolew",
          "Garwolin",
          "Pilawa",
          "Celestynów",
          "Otwock",
          "Warszawa Falenica",
          "Warszawa Wawer",
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "R8",
    "operator": "KM",
    "name": "Linia R8",
    "route": "Warszawa ⟷ Radom Główny / Skarżysko-Kamienna",
    "via": "przez Śródmieście, Piaseczno i Warkę",
    "color": "#16a34a",
    "description": "Główna linia radomska przez linię średnicową, Służewiec, Piaseczno, Warkę, Radom do Skarżyska-Kamiennej.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Zachodnia",
      "Warszawa Służewiec",
      "Piaseczno",
      "Warka",
      "Radom Główny",
      "Skarżysko-Kamienna"
    ],
    "directions": [
      {
        "id": "r8_skarzysko",
        "direction": "Skarżysko-Kamienna",
        "from": "Warszawa Wschodnia",
        "to": "Skarżysko-Kamienna",
        "summary": "pełna relacja z Warszawy przez Warkę i Radom do Skarżyska-Kamiennej",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Śródmieście",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy",
          "Sułkowice",
          "Chynów",
          "Krężel",
          "Michalczew",
          "Gośniewice",
          "Warka",
          "Warka Miasto",
          "Grabów nad Pilicą",
          "Strzyżyna",
          "Dobieszyn",
          "Kruszyna",
          "Wola Bierwiecka",
          "Bartodzieje",
          "Lesiów",
          "Radom Stara Wola",
          "Radom Północny",
          "Radom Gołębiów",
          "Radom Główny",
          "Radom Południowy",
          "Rożki",
          "Ruda Wielka",
          "Wola Lipieniecka",
          "Jastrząb",
          "Gąsawy Plebańskie",
          "Szydłowiec",
          "Lipowe Pole",
          "Skarżysko-Kamienna"
        ]
      },
      {
        "id": "r8_radom",
        "direction": "Radom Główny",
        "from": "Warszawa Wschodnia",
        "to": "Radom Główny",
        "summary": "główna relacja z Warszawy przez Piaseczno i Warkę do Radomia Głównego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Śródmieście",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy",
          "Sułkowice",
          "Chynów",
          "Krężel",
          "Michalczew",
          "Gośniewice",
          "Warka",
          "Warka Miasto",
          "Grabów nad Pilicą",
          "Strzyżyna",
          "Dobieszyn",
          "Kruszyna",
          "Wola Bierwiecka",
          "Bartodzieje",
          "Lesiów",
          "Radom Stara Wola",
          "Radom Północny",
          "Radom Gołębiów",
          "Radom Główny"
        ]
      },
      {
        "id": "r8_warka",
        "direction": "Warka",
        "from": "Warszawa Wschodnia",
        "to": "Warka",
        "summary": "kursy z Warszawy przez Piaseczno do Warki",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Śródmieście",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy",
          "Sułkowice",
          "Chynów",
          "Krężel",
          "Michalczew",
          "Gośniewice",
          "Warka"
        ]
      },
      {
        "id": "r8_piaseczno",
        "direction": "Piaseczno / Czachówek Płd.",
        "from": "Warszawa Wschodnia",
        "to": "Czachówek Południowy",
        "summary": "kursy strefowe z Warszawy do Piaseczna i Czachówka Południowego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Śródmieście",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy"
        ]
      },
      {
        "id": "r8_warszawa",
        "direction": "Warszawa Wschodnia",
        "from": "Skarżysko-Kamienna",
        "to": "Warszawa Wschodnia",
        "summary": "ze Skarżyska, Radomia, Warki i Piaseczna do Warszawy",
        "stations": [
          "Skarżysko-Kamienna",
          "Lipowe Pole",
          "Szydłowiec",
          "Gąsawy Plebańskie",
          "Jastrząb",
          "Wola Lipieniecka",
          "Ruda Wielka",
          "Rożki",
          "Radom Południowy",
          "Radom Główny",
          "Radom Gołębiów",
          "Radom Północny",
          "Radom Stara Wola",
          "Lesiów",
          "Bartodzieje",
          "Wola Bierwiecka",
          "Kruszyna",
          "Dobieszyn",
          "Strzyżyna",
          "Grabów nad Pilicą",
          "Warka Miasto",
          "Warka",
          "Gośniewice",
          "Michalczew",
          "Krężel",
          "Chynów",
          "Sułkowice",
          "Czachówek Południowy",
          "Czachówek Górny",
          "Ustanówek",
          "Zalesie Górne",
          "Piaseczno",
          "Nowa Iwiczna",
          "Warszawa Jeziorki",
          "Warszawa Dawidy",
          "Warszawa Okęcie",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Śródmieście",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "RE8",
    "operator": "KM",
    "name": "Linia RE8 (Przyspieszony)",
    "route": "Warszawa ⟷ Skarżysko-Kamienna / Radom",
    "via": "przyspieszony (np. Radomiak)",
    "color": "#0284c7",
    "description": "Szybki pociąg przyspieszony KM łączący Warszawę z Piasecznem, Warką, Radomiem i Skarżyskiem-Kamienną.",
    "key_stations": [
      "Warszawa Wschodnia",
      "Warszawa Centralna",
      "Warszawa Zachodnia",
      "Warszawa Służewiec",
      "Piaseczno",
      "Warka",
      "Radom Główny",
      "Skarżysko-Kamienna"
    ],
    "directions": [
      {
        "id": "re8_skarzysko",
        "direction": "Skarżysko-Kamienna",
        "from": "Warszawa Wschodnia",
        "to": "Skarżysko-Kamienna",
        "summary": "przyspieszony: z Warszawy przez Warkę i Radom do Skarżyska",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Warszawa Służewiec",
          "Piaseczno",
          "Warka",
          "Radom Północny",
          "Radom Główny",
          "Rożki",
          "Jastrząb",
          "Szydłowiec",
          "Skarżysko-Kamienna"
        ]
      },
      {
        "id": "re8_radom",
        "direction": "Radom Główny",
        "from": "Warszawa Wschodnia",
        "to": "Radom Główny",
        "summary": "przyspieszony: z Warszawy przez Warkę do Radomia Głównego",
        "stations": [
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Warszawa Służewiec",
          "Piaseczno",
          "Warka",
          "Radom Północny",
          "Radom Główny"
        ]
      },
      {
        "id": "re8_warszawa",
        "direction": "Warszawa Wschodnia",
        "from": "Skarżysko-Kamienna",
        "to": "Warszawa Wschodnia",
        "summary": "przyspieszony: ze Skarżyska i Radomia do Warszawy",
        "stations": [
          "Skarżysko-Kamienna",
          "Szydłowiec",
          "Jastrząb",
          "Rożki",
          "Radom Główny",
          "Radom Północny",
          "Warka",
          "Piaseczno",
          "Warszawa Służewiec",
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia"
        ]
      }
    ]
  },
  {
    "id": "R80",
    "operator": "KM",
    "name": "Linia R80",
    "route": "Warszawa Gdańska ⟷ Radom Główny",
    "via": "przez Młynów, Zachodnią, Służewiec, Piaseczno i Warkę",
    "color": "#16a34a",
    "description": "Linia radomska przez Warszawę Gdańską, Wolę, Zachodnią (Peron 9), Służewiec, Piaseczno i Warkę do Radomia.",
    "key_stations": [
      "Warszawa Gdańska",
      "Warszawa Młynów",
      "Warszawa Zachodnia",
      "Warszawa Służewiec",
      "Piaseczno",
      "Warka",
      "Radom Główny"
    ],
    "directions": [
      {
        "id": "r80_radom",
        "direction": "Radom Główny",
        "from": "Warszawa Gdańska",
        "to": "Radom Główny",
        "summary": "pełna relacja z Warszawy Gdańskiej przez Młynów, Służewiec, Piaseczno i Warkę do Radomia",
        "stations": [
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy",
          "Sułkowice",
          "Chynów",
          "Krężel",
          "Michalczew",
          "Gośniewice",
          "Warka",
          "Warka Miasto",
          "Grabów nad Pilicą",
          "Strzyżyna",
          "Dobieszyn",
          "Kruszyna",
          "Wola Bierwiecka",
          "Bartodzieje",
          "Lesiów",
          "Radom Stara Wola",
          "Radom Północny",
          "Radom Gołębiów",
          "Radom Główny"
        ]
      },
      {
        "id": "r80_warka",
        "direction": "Warka",
        "from": "Warszawa Gdańska",
        "to": "Warka",
        "summary": "kursy z Warszawy Gdańskiej i Zachodniej przez Piaseczno do Warki",
        "stations": [
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy",
          "Sułkowice",
          "Chynów",
          "Krężel",
          "Michalczew",
          "Gośniewice",
          "Warka"
        ]
      },
      {
        "id": "r80_piaseczno",
        "direction": "Piaseczno / Czachówek Płd.",
        "from": "Warszawa Gdańska",
        "to": "Czachówek Południowy",
        "summary": "kursy strefowe z Warszawy Gdańskiej do Piaseczna i Czachówka",
        "stations": [
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Okęcie",
          "Warszawa Dawidy",
          "Warszawa Jeziorki",
          "Nowa Iwiczna",
          "Piaseczno",
          "Zalesie Górne",
          "Ustanówek",
          "Czachówek Górny",
          "Czachówek Południowy"
        ]
      },
      {
        "id": "r80_warszawa",
        "direction": "Warszawa Zachodnia (peron 9) / Warszawa Gdańska",
        "from": "Radom Główny",
        "to": "Warszawa Gdańska",
        "summary": "z Radomia i Warki przez Piaseczno i Służewiec do Warszawy Zachodniej (p. 9) i Gdańskiej",
        "stations": [
          "Radom Główny",
          "Radom Gołębiów",
          "Radom Północny",
          "Radom Stara Wola",
          "Lesiów",
          "Bartodzieje",
          "Wola Bierwiecka",
          "Kruszyna",
          "Dobieszyn",
          "Strzyżyna",
          "Grabów nad Pilicą",
          "Warka Miasto",
          "Warka",
          "Gośniewice",
          "Michalczew",
          "Krężel",
          "Chynów",
          "Sułkowice",
          "Czachówek Południowy",
          "Czachówek Górny",
          "Ustanówek",
          "Zalesie Górne",
          "Piaseczno",
          "Nowa Iwiczna",
          "Warszawa Jeziorki",
          "Warszawa Dawidy",
          "Warszawa Okęcie",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska"
        ]
      }
    ]
  },
  {
    "id": "RE80",
    "operator": "KM",
    "name": "Linia RE80 (Przyspieszony)",
    "route": "Warszawa Gdańska ⟷ Radom Główny",
    "via": "przyspieszony przez Gdańską, Młynów, Służewiec i Warkę",
    "color": "#0284c7",
    "description": "Przyspieszony pociąg KM omijający linię średnicową, łączący Warszawę Gdańską, Młynów, Służewiec, Piaseczno i Warkę z Radomiem.",
    "key_stations": [
      "Warszawa Gdańska",
      "Warszawa Młynów",
      "Warszawa Zachodnia",
      "Warszawa Służewiec",
      "Piaseczno",
      "Warka",
      "Radom Główny"
    ],
    "directions": [
      {
        "id": "re80_radom",
        "direction": "Radom Główny",
        "from": "Warszawa Gdańska",
        "to": "Radom Główny",
        "summary": "przyspieszony: z Warszawy Gdańskiej przez Służewiec i Warkę do Radomia",
        "stations": [
          "Warszawa Gdańska",
          "Warszawa Młynów",
          "Warszawa Zachodnia",
          "Warszawa Służewiec",
          "Piaseczno",
          "Zalesie Górne",
          "Czachówek Południowy",
          "Chynów",
          "Warka",
          "Grabów nad Pilicą",
          "Dobieszyn",
          "Radom Północny",
          "Radom Główny"
        ]
      },
      {
        "id": "re80_warka",
        "direction": "Warka",
        "from": "Warszawa Gdańska",
        "to": "Warka",
        "summary": "przyspieszony: z Warszawy Gdańskiej przez Piaseczno do Warki",
        "stations": [
          "Warszawa Gdańska",
          "Warszawa Młynów",
          "Warszawa Zachodnia",
          "Warszawa Służewiec",
          "Piaseczno",
          "Zalesie Górne",
          "Czachówek Południowy",
          "Chynów",
          "Warka"
        ]
      },
      {
        "id": "re80_warszawa",
        "direction": "Warszawa Gdańska / Zachodnia (p. 9)",
        "from": "Radom Główny",
        "to": "Warszawa Gdańska",
        "summary": "przyspieszony: z Radomia i Warki do Warszawy Zachodniej i Gdańskiej",
        "stations": [
          "Radom Główny",
          "Radom Północny",
          "Dobieszyn",
          "Grabów nad Pilicą",
          "Warka",
          "Chynów",
          "Czachówek Południowy",
          "Zalesie Górne",
          "Piaseczno",
          "Warszawa Służewiec",
          "Warszawa Zachodnia",
          "Warszawa Młynów",
          "Warszawa Gdańska"
        ]
      }
    ]
  },
  {
    "id": "R9",
    "operator": "KM",
    "name": "Linia R9",
    "route": "Warszawa ⟷ Działdowo",
    "via": "przez Śródmieście, Legionowo, Nowy Dwór Maz., Ciechanów i Mławę",
    "color": "#16a34a",
    "description": "Linia gdańska KM łącząca Warszawę z Legionowem, Modlinem, Ciechanowem, Mławą i Działdowem.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Śródmieście",
      "Warszawa Wschodnia",
      "Legionowo",
      "Nowy Dwór Mazowiecki",
      "Modlin",
      "Nasielsk",
      "Ciechanów",
      "Mława",
      "Działdowo"
    ],
    "directions": [
      {
        "id": "r9_dzialdowo",
        "direction": "Działdowo",
        "from": "Warszawa Zachodnia",
        "to": "Działdowo",
        "summary": "pełna relacja z Warszawy przez Modlin, Ciechanów i Mławę do Działdowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy",
          "Ciechanów",
          "Czeruchy",
          "Krośnice Mazowieckie",
          "Konopki",
          "Gąski",
          "Mława Miasto",
          "Mława",
          "Iłowo",
          "Narzym",
          "Działdowo"
        ]
      },
      {
        "id": "r9_mlawa",
        "direction": "Mława",
        "from": "Warszawa Zachodnia",
        "to": "Mława",
        "summary": "kursy z Warszawy przez Modlin i Ciechanów do Mławy",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy",
          "Ciechanów",
          "Czeruchy",
          "Krośnice Mazowieckie",
          "Konopki",
          "Gąski",
          "Mława Miasto"
        ]
      },
      {
        "id": "r9_ciechanow",
        "direction": "Ciechanów",
        "from": "Warszawa Zachodnia",
        "to": "Ciechanów",
        "summary": "częste kursy z Warszawy przez Legionowo i Modlin do Ciechanowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy"
        ]
      },
      {
        "id": "r9_nasielsk",
        "direction": "Nasielsk / Modlin",
        "from": "Warszawa Zachodnia",
        "to": "Nasielsk",
        "summary": "kursy podmiejskie z Warszawy przez Legionowo do Modlina i Nasielska",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Ochota",
          "Warszawa Śródmieście",
          "Warszawa Powiśle",
          "Warszawa Stadion",
          "Warszawa Wschodnia",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk"
        ]
      },
      {
        "id": "r9_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Działdowo",
        "to": "Warszawa Zachodnia",
        "summary": "z Działdowa, Mławy i Ciechanowa przez Modlin do Warszawy",
        "stations": [
          "Działdowo",
          "Narzym",
          "Iłowo",
          "Mława",
          "Mława Miasto",
          "Gąski",
          "Konopki",
          "Krośnice Mazowieckie",
          "Czeruchy",
          "Ciechanów",
          "Ciechanów Przemysłowy",
          "Gołotczyzna",
          "Gąsocin",
          "Jackowo Dworskie",
          "Kątne",
          "Nasielsk",
          "Studzianki Nowe",
          "Brody Warszawskie",
          "Pomiechówek",
          "Modlin",
          "Nowy Dwór Mazowiecki",
          "Janówek",
          "Chotomów",
          "Legionowo Przystanek",
          "Legionowo",
          "Warszawa Choszczówka",
          "Warszawa Płudy",
          "Warszawa Żerań",
          "Warszawa Toruńska",
          "Warszawa Wschodnia",
          "Warszawa Stadion",
          "Warszawa Powiśle",
          "Warszawa Śródmieście",
          "Warszawa Ochota",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "RE9",
    "operator": "KM",
    "name": "Linia RE9 (Przyspieszony)",
    "route": "Warszawa ⟷ Działdowo",
    "via": "przyspieszony (np. Ciechan)",
    "color": "#0284c7",
    "description": "Pociąg przyspieszony KM łączący Warszawę z Legionowem, Modlinem, Ciechanowem, Mławą i Działdowem.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Centralna",
      "Legionowo",
      "Nowy Dwór Mazowiecki",
      "Modlin",
      "Nasielsk",
      "Ciechanów",
      "Mława",
      "Działdowo"
    ],
    "directions": [
      {
        "id": "re9_dzialdowo",
        "direction": "Działdowo",
        "from": "Warszawa Zachodnia",
        "to": "Działdowo",
        "summary": "przyspieszony: z Warszawy przez Modlin i Ciechanów do Działdowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Legionowo",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Nasielsk",
          "Gąsocin",
          "Ciechanów",
          "Konopki",
          "Mława Miasto",
          "Mława",
          "Działdowo"
        ]
      },
      {
        "id": "re9_ciechanow",
        "direction": "Ciechanów",
        "from": "Warszawa Zachodnia",
        "to": "Ciechanów",
        "summary": "przyspieszony: z Warszawy przez Modlin do Ciechanowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Legionowo",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Nasielsk",
          "Gąsocin",
          "Ciechanów"
        ]
      },
      {
        "id": "re9_warszawa",
        "direction": "Warszawa Zachodnia",
        "from": "Działdowo",
        "to": "Warszawa Zachodnia",
        "summary": "przyspieszony: z Działdowa i Ciechanowa do Warszawy",
        "stations": [
          "Działdowo",
          "Mława",
          "Mława Miasto",
          "Konopki",
          "Ciechanów",
          "Gąsocin",
          "Nasielsk",
          "Modlin",
          "Nowy Dwór Mazowiecki",
          "Legionowo",
          "Warszawa Centralna",
          "Warszawa Zachodnia"
        ]
      }
    ]
  },
  {
    "id": "R90",
    "operator": "KM",
    "name": "Linia R90",
    "route": "Warszawa Gdańska / Zachodnia (p. 9) ⟷ Działdowo",
    "via": "przez Warszawę Zachodnią peron 9, Gdańską, Legionowo, Modlin i Ciechanów",
    "color": "#16a34a",
    "description": "Linia północna KM z Warszawy Zachodniej (peron 9) i Gdańskiej przez Legionowo, Modlin, Nasielsk, Ciechanów i Mławę do Działdowa.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Młynów",
      "Warszawa Gdańska",
      "Legionowo",
      "Nowy Dwór Mazowiecki",
      "Modlin",
      "Nasielsk",
      "Ciechanów",
      "Mława",
      "Działdowo"
    ],
    "directions": [
      {
        "id": "r90_warszawa",
        "direction": "Warszawa Zachodnia (peron 9) / Warszawa Gdańska",
        "from": "Działdowo",
        "to": "Warszawa Zachodnia",
        "summary": "z Działdowa, Mławy i Ciechanowa przez Modlin do Warszawy Gdańskiej i Warszawy Zachodniej (peron 9)",
        "stations": [
          "Działdowo",
          "Narzym",
          "Iłowo",
          "Mława",
          "Mława Miasto",
          "Gąski",
          "Konopki",
          "Krośnice Mazowieckie",
          "Czeruchy",
          "Ciechanów",
          "Ciechanów Przemysłowy",
          "Gołotczyzna",
          "Gąsocin",
          "Jackowo Dworskie",
          "Kątne",
          "Nasielsk",
          "Studzianki Nowe",
          "Brody Warszawskie",
          "Pomiechówek",
          "Modlin",
          "Nowy Dwór Mazowiecki",
          "Janówek",
          "Chotomów",
          "Legionowo Przystanek",
          "Legionowo",
          "Warszawa Choszczówka",
          "Warszawa Płudy",
          "Warszawa Żerań",
          "Warszawa Toruńska",
          "Warszawa Gdańska",
          "Warszawa Powązki",
          "Warszawa Koło",
          "Warszawa Młynów",
          "Warszawa Wola",
          "Warszawa Zachodnia"
        ]
      },
      {
        "id": "r90_ciechanow",
        "direction": "Ciechanów",
        "from": "Warszawa Zachodnia",
        "to": "Ciechanów",
        "summary": "z Warszawy Zachodniej (peron 9) i Gdańskiej przez Legionowo i Modlin do Ciechanowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy"
        ]
      },
      {
        "id": "r90_dzialdowo",
        "direction": "Działdowo",
        "from": "Warszawa Zachodnia",
        "to": "Działdowo",
        "summary": "pełna relacja z Warszawy Zachodniej (peron 9) i Gdańskiej przez Ciechanów i Mławę do Działdowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy",
          "Ciechanów",
          "Czeruchy",
          "Krośnice Mazowieckie",
          "Konopki",
          "Gąski",
          "Mława Miasto",
          "Mława",
          "Iłowo",
          "Narzym",
          "Działdowo"
        ]
      },
      {
        "id": "r90_mlawa",
        "direction": "Mława",
        "from": "Warszawa Zachodnia",
        "to": "Mława",
        "summary": "z Warszawy Zachodniej (peron 9) i Gdańskiej przez Modlin i Ciechanów do Mławy",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Wola",
          "Warszawa Młynów",
          "Warszawa Koło",
          "Warszawa Powązki",
          "Warszawa Gdańska",
          "Warszawa Toruńska",
          "Warszawa Żerań",
          "Warszawa Płudy",
          "Warszawa Choszczówka",
          "Legionowo",
          "Legionowo Przystanek",
          "Chotomów",
          "Janówek",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Pomiechówek",
          "Brody Warszawskie",
          "Studzianki Nowe",
          "Nasielsk",
          "Kątne",
          "Jackowo Dworskie",
          "Gąsocin",
          "Gołotczyzna",
          "Ciechanów Przemysłowy",
          "Ciechanów",
          "Czeruchy",
          "Krośnice Mazowieckie",
          "Konopki",
          "Gąski",
          "Mława Miasto"
        ]
      }
    ]
  },
  {
    "id": "RE90",
    "operator": "KM",
    "name": "Linia RE90 (Przyspieszony)",
    "route": "Warszawa Gdańska / Zachodnia (p. 9) ⟷ Działdowo",
    "via": "przyspieszony przez Gdańską, Modlin i Ciechanów",
    "color": "#0284c7",
    "description": "Przyspieszony pociąg KM z Warszawy Zachodniej (peron 9) i Gdańskiej przez Legionowo, Modlin i Ciechanów do Działdowa.",
    "key_stations": [
      "Warszawa Zachodnia",
      "Warszawa Gdańska",
      "Legionowo",
      "Nowy Dwór Mazowiecki",
      "Modlin",
      "Nasielsk",
      "Ciechanów",
      "Mława",
      "Działdowo"
    ],
    "directions": [
      {
        "id": "re90_warszawa",
        "direction": "Warszawa Zachodnia (peron 9) / Warszawa Gdańska",
        "from": "Działdowo",
        "to": "Warszawa Zachodnia",
        "summary": "przyspieszony: z Działdowa i Ciechanowa do Warszawy Gdańskiej i Zachodniej (peron 9)",
        "stations": [
          "Działdowo",
          "Mława",
          "Mława Miasto",
          "Konopki",
          "Ciechanów",
          "Gąsocin",
          "Nasielsk",
          "Modlin",
          "Nowy Dwór Mazowiecki",
          "Legionowo",
          "Warszawa Gdańska",
          "Warszawa Młynów",
          "Warszawa Zachodnia"
        ]
      },
      {
        "id": "re90_ciechanow",
        "direction": "Ciechanów",
        "from": "Warszawa Zachodnia",
        "to": "Ciechanów",
        "summary": "przyspieszony: z Warszawy Zachodniej / Gdańskiej przez Modlin do Ciechanowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Młynów",
          "Warszawa Gdańska",
          "Legionowo",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Nasielsk",
          "Gąsocin",
          "Ciechanów"
        ]
      },
      {
        "id": "re90_dzialdowo",
        "direction": "Działdowo",
        "from": "Warszawa Zachodnia",
        "to": "Działdowo",
        "summary": "przyspieszony: z Warszawy Zachodniej / Gdańskiej przez Ciechanów i Mławę do Działdowa",
        "stations": [
          "Warszawa Zachodnia",
          "Warszawa Młynów",
          "Warszawa Gdańska",
          "Legionowo",
          "Nowy Dwór Mazowiecki",
          "Modlin",
          "Nasielsk",
          "Gąsocin",
          "Ciechanów",
          "Konopki",
          "Mława Miasto",
          "Mława",
          "Działdowo"
        ]
      }
    ]
  },
  {
    "id": "R31",
    "operator": "KM",
    "name": "Linia R31",
    "route": "Kutno ⟷ Płock ⟷ Sierpc",
    "via": "przez Gostynin i Płock",
    "color": "#16a34a",
    "description": "Linia poprzeczna łącząca Kutno z Płockiem i Sierpcem.",
    "key_stations": [
      "Kutno",
      "Gostynin",
      "Łąck",
      "Płock Radziwie",
      "Płock",
      "Płock Trzepowo",
      "Sierpc"
    ],
    "directions": [
      {
        "id": "r31_sierpc",
        "direction": "Sierpc",
        "from": "Kutno",
        "to": "Sierpc",
        "summary": "pełna relacja z Kutna przez Gostynin i Płock do Sierpca",
        "stations": [
          "Kutno",
          "Kutno Azory",
          "Raciborów Kutnowski",
          "Strzelce Kujawskie",
          "Sierakówek",
          "Gostynin",
          "Rogożew",
          "Łąck",
          "Płock Radziwie",
          "Płock",
          "Płock Trzepowo",
          "Proboszczewice Płockie",
          "Gozdowo",
          "Susk",
          "Sierpc"
        ]
      },
      {
        "id": "r31_plock",
        "direction": "Płock",
        "from": "Kutno",
        "to": "Płock",
        "summary": "częste kursy z Kutna przez Gostynin do Płocka",
        "stations": [
          "Kutno",
          "Kutno Azory",
          "Raciborów Kutnowski",
          "Strzelce Kujawskie",
          "Sierakówek",
          "Gostynin",
          "Rogożew",
          "Łąck",
          "Płock Radziwie"
        ]
      },
      {
        "id": "r31_kutno",
        "direction": "Kutno",
        "from": "Sierpc",
        "to": "Kutno",
        "summary": "z Sierpca i Płocka przez Gostynin do Kutna",
        "stations": [
          "Sierpc",
          "Susk",
          "Gozdowo",
          "Proboszczewice Płockie",
          "Płock Trzepowo",
          "Płock",
          "Płock Radziwie",
          "Łąck",
          "Rogożew",
          "Gostynin",
          "Sierakówek",
          "Strzelce Kujawskie",
          "Raciborów Kutnowski",
          "Kutno Azory",
          "Kutno"
        ]
      }
    ]
  },
  {
    "id": "RE31",
    "operator": "KM",
    "name": "Linia RE31 (Przyspieszony)",
    "route": "Kutno ⟷ Płock ⟷ Sierpc",
    "via": "przyspieszony do Płocka i Sierpca",
    "color": "#0284c7",
    "description": "Przyspieszone połączenie KM łączące Kutno, Gostynin, Płock i Sierpc.",
    "key_stations": [
      "Kutno",
      "Strzelce Kujawskie",
      "Gostynin",
      "Łąck",
      "Płock Radziwie",
      "Płock",
      "Sierpc"
    ],
    "directions": [
      {
        "id": "re31_sierpc",
        "direction": "Sierpc",
        "from": "Kutno",
        "to": "Sierpc",
        "summary": "przyspieszony: z Kutna przez Gostynin i Płock do Sierpca",
        "stations": [
          "Kutno",
          "Strzelce Kujawskie",
          "Gostynin",
          "Łąck",
          "Płock Radziwie",
          "Płock",
          "Płock Trzepowo",
          "Sierpc"
        ]
      },
      {
        "id": "re31_plock",
        "direction": "Płock",
        "from": "Kutno",
        "to": "Płock",
        "summary": "przyspieszony: z Kutna do Płocka",
        "stations": [
          "Kutno",
          "Strzelce Kujawskie",
          "Gostynin",
          "Łąck",
          "Płock Radziwie"
        ]
      },
      {
        "id": "re31_kutno",
        "direction": "Kutno",
        "from": "Sierpc",
        "to": "Kutno",
        "summary": "przyspieszony: z Sierpca i Płocka do Kutna",
        "stations": [
          "Sierpc",
          "Płock Trzepowo",
          "Płock",
          "Płock Radziwie",
          "Łąck",
          "Gostynin",
          "Strzelce Kujawskie",
          "Kutno"
        ]
      }
    ]
  },
  {
    "id": "R21",
    "operator": "KM",
    "name": "Linia R21",
    "route": "Siedlce ⟷ Czeremcha",
    "via": "przez Mordy, Siemiatycze i Nurzec",
    "color": "#16a34a",
    "description": "Wschodnia linia regionalna KM łącząca Siedlce z województwem podlaskim przez Mordy i Siemiatycze.",
    "key_stations": [
      "Siedlce",
      "Mordy",
      "Niemojki",
      "Platerów",
      "Sarnaki",
      "Siemiatycze",
      "Nurzec",
      "Czeremcha"
    ],
    "directions": [
      {
        "id": "r21_czeremcha",
        "direction": "Czeremcha",
        "from": "Siedlce",
        "to": "Czeremcha",
        "summary": "z Siedlec przez Mordy i Siemiatycze do Czeremchy",
        "stations": [
          "Siedlce",
          "Stok Lacki",
          "Krzymosze",
          "Mordy",
          "Mordy Miasto",
          "Cierpigórz",
          "Niemojki",
          "Patków",
          "Platerów",
          "Sarnaki",
          "Fronołów",
          "Siemiatycze",
          "Sycze",
          "Nurzec",
          "Nowy Nurzec",
          "Borowiki",
          "Czeremcha"
        ]
      },
      {
        "id": "r21_siedlce",
        "direction": "Siedlce",
        "from": "Czeremcha",
        "to": "Siedlce",
        "summary": "z Czeremchy przez Siemiatycze i Mordy do Siedlec",
        "stations": [
          "Czeremcha",
          "Borowiki",
          "Nowy Nurzec",
          "Nurzec",
          "Sycze",
          "Siemiatycze",
          "Fronołów",
          "Sarnaki",
          "Platerów",
          "Patków",
          "Niemojki",
          "Cierpigórz",
          "Mordy Miasto",
          "Mordy",
          "Krzymosze",
          "Stok Lacki",
          "Siedlce"
        ]
      }
    ]
  },
  {
    "id": "RE21",
    "operator": "KM",
    "name": "Linia RE21 (Przyspieszony)",
    "route": "Siedlce ⟷ Czeremcha",
    "via": "przyspieszony (Siedlce, Siemiatycze, Czeremcha)",
    "color": "#0284c7",
    "description": "Przyspieszone połączenie regionalne KM na trasie Siedlce - Niemojki - Siemiatycze - Czeremcha.",
    "key_stations": [
      "Siedlce",
      "Mordy Miasto",
      "Niemojki",
      "Platerów",
      "Sarnaki",
      "Siemiatycze",
      "Nurzec",
      "Czeremcha"
    ],
    "directions": [
      {
        "id": "re21_czeremcha",
        "direction": "Czeremcha",
        "from": "Siedlce",
        "to": "Czeremcha",
        "summary": "przyspieszony: z Siedlec przez Siemiatycze do Czeremchy",
        "stations": [
          "Siedlce",
          "Mordy Miasto",
          "Niemojki",
          "Platerów",
          "Sarnaki",
          "Siemiatycze",
          "Nurzec",
          "Czeremcha"
        ]
      },
      {
        "id": "re21_siedlce",
        "direction": "Siedlce",
        "from": "Czeremcha",
        "to": "Siedlce",
        "summary": "przyspieszony: z Czeremchy przez Siemiatycze do Siedlec",
        "stations": [
          "Czeremcha",
          "Nurzec",
          "Siemiatycze",
          "Sarnaki",
          "Platerów",
          "Niemojki",
          "Mordy Miasto",
          "Siedlce"
        ]
      }
    ]
  },
  {
    "id": "R61",
    "operator": "KM",
    "name": "Linia R61",
    "route": "Tłuszcz ⟷ Ostrołęka",
    "via": "przez Mostówkę, Wyszków i Pasieki",
    "color": "#16a34a",
    "description": "Północno-wschodnia linia kurpiowska łącząca węzeł w Tłuszczu z Wyszkowem i Ostrołęką.",
    "key_stations": [
      "Tłuszcz",
      "Mostówka",
      "Wyszków",
      "Przetycz",
      "Pasieki",
      "Goworowo",
      "Ostrołęka"
    ],
    "directions": [
      {
        "id": "r61_ostroleka",
        "direction": "Ostrołęka",
        "from": "Tłuszcz",
        "to": "Ostrołęka",
        "summary": "z Tłuszcza przez Wyszków do Ostrołęki",
        "stations": [
          "Tłuszcz",
          "Jarzębia Łąka",
          "Grzegorzewo",
          "Mostówka",
          "Lucynów",
          "Rybienko",
          "Wyszków",
          "Leszczydół",
          "Dalekie",
          "Zygmuntowo Mazowieckie",
          "Przetycz",
          "Prabuty Góry",
          "Pasieki",
          "Goworowo",
          "Gierwaty",
          "Ostrołęka"
        ]
      },
      {
        "id": "r61_wyszkow",
        "direction": "Wyszków",
        "from": "Tłuszcz",
        "to": "Wyszków",
        "summary": "kursy do Wyszkowa",
        "stations": [
          "Tłuszcz",
          "Jarzębia Łąka",
          "Grzegorzewo",
          "Mostówka",
          "Lucynów",
          "Rybienko",
          "Wyszków"
        ]
      },
      {
        "id": "r61_tluszcz",
        "direction": "Tłuszcz",
        "from": "Ostrołęka",
        "to": "Tłuszcz",
        "summary": "z Ostrołęki i Wyszkowa do Tłuszcza",
        "stations": [
          "Ostrołęka",
          "Gierwaty",
          "Goworowo",
          "Pasieki",
          "Prabuty Góry",
          "Przetycz",
          "Zygmuntowo Mazowieckie",
          "Dalekie",
          "Leszczydół",
          "Wyszków",
          "Rybienko",
          "Lucynów",
          "Mostówka",
          "Grzegorzewo",
          "Jarzębia Łąka",
          "Tłuszcz"
        ]
      }
    ]
  },
  {
    "id": "RE61",
    "operator": "KM",
    "name": "Linia RE61 (Przyspieszony)",
    "route": "Tłuszcz ⟷ Ostrołęka",
    "via": "przyspieszony (Tłuszcz, Wyszków, Ostrołęka)",
    "color": "#0284c7",
    "description": "Przyspieszony pociąg KM łączący Tłuszcz, Wyszków i Ostrołękę.",
    "key_stations": [
      "Tłuszcz",
      "Mostówka",
      "Wyszków",
      "Przetycz",
      "Pasieki",
      "Goworowo",
      "Ostrołęka"
    ],
    "directions": [
      {
        "id": "re61_ostroleka",
        "direction": "Ostrołęka",
        "from": "Tłuszcz",
        "to": "Ostrołęka",
        "summary": "przyspieszony: z Tłuszcza przez Wyszków do Ostrołęki",
        "stations": [
          "Tłuszcz",
          "Mostówka",
          "Wyszków",
          "Przetycz",
          "Pasieki",
          "Goworowo",
          "Ostrołęka"
        ]
      },
      {
        "id": "re61_tluszcz",
        "direction": "Tłuszcz",
        "from": "Ostrołęka",
        "to": "Tłuszcz",
        "summary": "przyspieszony: z Ostrołęki przez Wyszków do Tłuszcza",
        "stations": [
          "Ostrołęka",
          "Goworowo",
          "Pasieki",
          "Przetycz",
          "Wyszków",
          "Mostówka",
          "Tłuszcz"
        ]
      }
    ]
  },
  {
    "id": "R62",
    "operator": "KM",
    "name": "Linia R62",
    "route": "Ostrołęka ⟷ Chorzele",
    "via": "przez Nową Wieś Kościelną i Parciaki",
    "color": "#16a34a",
    "description": "Reaktywowana malownicza linia kurpiowska łącząca Ostrołękę z północnym krańcem Mazowsza w Chorzelach.",
    "key_stations": [
      "Ostrołęka",
      "Grabowo",
      "Nowa Wieś Kościelna",
      "Zabiele Wielkie",
      "Parciaki",
      "Chorzele"
    ],
    "directions": [
      {
        "id": "r62_chorzele",
        "direction": "Chorzele",
        "from": "Ostrołęka",
        "to": "Chorzele",
        "summary": "z Ostrołęki przez Nową Wieś i Parciaki do Chorzeli",
        "stations": [
          "Ostrołęka",
          "Grabowo",
          "Nowa Wieś Kościelna",
          "Zabiele Wielkie",
          "Jastrząbka",
          "Parciaki",
          "Olszewka",
          "Raszujka",
          "Chorzele"
        ]
      },
      {
        "id": "r62_ostroleka",
        "direction": "Ostrołęka",
        "from": "Chorzele",
        "to": "Ostrołęka",
        "summary": "z Chorzeli przez Parciaki i Nową Wieś do Ostrołęki",
        "stations": [
          "Chorzele",
          "Raszujka",
          "Olszewka",
          "Parciaki",
          "Jastrząbka",
          "Zabiele Wielkie",
          "Nowa Wieś Kościelna",
          "Grabowo",
          "Ostrołęka"
        ]
      }
    ]
  },
  {
    "id": "R81",
    "operator": "KM",
    "name": "Linia R81",
    "route": "Radom Główny ⟷ Dęblin",
    "via": "przez Jedlnię-Letnisko, Pionki i Bąkowiec",
    "color": "#16a34a",
    "description": "Południowo-wschodnia linia łącząca Radom z doliną Wisły i węzłem kolejowym w Dęblinie.",
    "key_stations": [
      "Radom Główny",
      "Antoniówka",
      "Jedlnia-Letnisko",
      "Pionki Zachodnie",
      "Pionki",
      "Garbatka-Letnisko",
      "Dęblin"
    ],
    "directions": [
      {
        "id": "r81_deblin",
        "direction": "Dęblin",
        "from": "Radom Główny",
        "to": "Dęblin",
        "summary": "z Radomia przez Pionki do Dęblina",
        "stations": [
          "Radom Główny",
          "Radom Wschodni",
          "Rajec Poduchowny",
          "Antoniówka",
          "Groszowice Wrzosów",
          "Jedlnia-Letnisko",
          "Jedlnia Kościelna",
          "Pionki Zachodnie",
          "Pionki",
          "Żytkowice",
          "Garbatka-Letnisko",
          "Bąkowiec",
          "Zajezierze koło Dęblina",
          "Dęblin"
        ]
      },
      {
        "id": "r81_pionki",
        "direction": "Pionki",
        "from": "Radom Główny",
        "to": "Pionki",
        "summary": "kursy do Pionek",
        "stations": [
          "Radom Główny",
          "Radom Wschodni",
          "Rajec Poduchowny",
          "Antoniówka",
          "Groszowice Wrzosów",
          "Jedlnia-Letnisko",
          "Jedlnia Kościelna",
          "Pionki Zachodnie"
        ]
      },
      {
        "id": "r81_radom",
        "direction": "Radom Główny",
        "from": "Dęblin",
        "to": "Radom Główny",
        "summary": "z Dęblina i Pionek do Radomia",
        "stations": [
          "Dęblin",
          "Zajezierze koło Dęblina",
          "Bąkowiec",
          "Garbatka-Letnisko",
          "Żytkowice",
          "Pionki",
          "Pionki Zachodnie",
          "Jedlnia Kościelna",
          "Jedlnia-Letnisko",
          "Groszowice Wrzosów",
          "Antoniówka",
          "Rajec Poduchowny",
          "Radom Wschodni",
          "Radom Główny"
        ]
      }
    ]
  },
  {
    "id": "R82",
    "operator": "KM",
    "name": "Linia R82",
    "route": "Radom Główny ⟷ Drzewica",
    "via": "przez Wolanów, Wieniawę i Przysuchę",
    "color": "#16a34a",
    "description": "Południowa linia regionalna KM łącząca Radom z Przysuchą i Drzewicą.",
    "key_stations": [
      "Radom Główny",
      "Radom Potkanów",
      "Wolanów",
      "Wieniawa",
      "Przysucha",
      "Drzewica"
    ],
    "directions": [
      {
        "id": "r82_drzewica",
        "direction": "Drzewica",
        "from": "Radom Główny",
        "to": "Drzewica",
        "summary": "z Radomia przez Wieniawę i Przysuchę do Drzewicy",
        "stations": [
          "Radom Główny",
          "Radom Potkanów",
          "Kosów",
          "Kończyce Radomskie",
          "Wolanów",
          "Chronów",
          "Podbór",
          "Wieniawa",
          "Skrzynno",
          "Przysucha",
          "Smogorzów Przysuski",
          "Zygmuntów",
          "Bieliny Opoczyńskie",
          "Drzewica"
        ]
      },
      {
        "id": "r82_przysucha",
        "direction": "Przysucha",
        "from": "Radom Główny",
        "to": "Przysucha",
        "summary": "kursy do Przysuchy",
        "stations": [
          "Radom Główny",
          "Radom Potkanów",
          "Kosów",
          "Kończyce Radomskie",
          "Wolanów",
          "Chronów",
          "Podbór",
          "Wieniawa",
          "Skrzynno",
          "Przysucha"
        ]
      },
      {
        "id": "r82_radom",
        "direction": "Radom Główny",
        "from": "Drzewica",
        "to": "Radom Główny",
        "summary": "z Drzewicy i Przysuchy do Radomia",
        "stations": [
          "Drzewica",
          "Bieliny Opoczyńskie",
          "Zygmuntów",
          "Smogorzów Przysuski",
          "Przysucha",
          "Skrzynno",
          "Wieniawa",
          "Podbór",
          "Chronów",
          "Wolanów",
          "Kończyce Radomskie",
          "Kosów",
          "Radom Potkanów",
          "Radom Główny"
        ]
      }
    ]
  },
  {
    "id": "R91",
    "operator": "KM",
    "name": "Linia R91",
    "route": "Nasielsk ⟷ Sierpc",
    "via": "przez Cieksyn, Płońsk i Raciąż",
    "color": "#16a34a",
    "description": "Północna linia poprzeczna łącząca węzeł w Nasielsku z Płońskiem, Raciążem i Sierpcem.",
    "key_stations": [
      "Nasielsk",
      "Cieksyn",
      "Płońsk",
      "Baboszewo",
      "Raciąż",
      "Zawidz Kościelny",
      "Sierpc"
    ],
    "directions": [
      {
        "id": "r91_sierpc",
        "direction": "Sierpc",
        "from": "Nasielsk",
        "to": "Sierpc",
        "summary": "z Nasielska przez Płońsk i Raciąż do Sierpca",
        "stations": [
          "Nasielsk",
          "Cieksyn",
          "Wkra",
          "Dalanówek",
          "Płońsk",
          "Arcelin",
          "Baboszewo",
          "Kaczorowo",
          "Raciąż",
          "Koziebrody",
          "Zawidz Kościelny",
          "Zawidz",
          "Mieszaki",
          "Sierpc"
        ]
      },
      {
        "id": "r91_plonsk",
        "direction": "Płońsk",
        "from": "Nasielsk",
        "to": "Płońsk",
        "summary": "kursy do Płońska",
        "stations": [
          "Nasielsk",
          "Cieksyn",
          "Wkra",
          "Dalanówek",
          "Płońsk"
        ]
      },
      {
        "id": "r91_nasielsk",
        "direction": "Nasielsk",
        "from": "Sierpc",
        "to": "Nasielsk",
        "summary": "z Sierpca i Płońska do Nasielska",
        "stations": [
          "Sierpc",
          "Mieszaki",
          "Zawidz",
          "Zawidz Kościelny",
          "Koziebrody",
          "Raciąż",
          "Kaczorowo",
          "Baboszewo",
          "Arcelin",
          "Płońsk",
          "Dalanówek",
          "Wkra",
          "Cieksyn",
          "Nasielsk"
        ]
      }
    ]
  },
  {
    "id": "RE91",
    "operator": "KM",
    "name": "Linia RE91 (Przyspieszony)",
    "route": "Nasielsk ⟷ Sierpc",
    "via": "przyspieszony (Nasielsk, Płońsk, Raciąż, Sierpc)",
    "color": "#0284c7",
    "description": "Przyspieszony pociąg regionalny KM łączący Nasielsk, Płońsk, Raciąż i Sierpc.",
    "key_stations": [
      "Nasielsk",
      "Cieksyn",
      "Płońsk",
      "Baboszewo",
      "Raciąż",
      "Zawidz Kościelny",
      "Sierpc"
    ],
    "directions": [
      {
        "id": "re91_sierpc",
        "direction": "Sierpc",
        "from": "Nasielsk",
        "to": "Sierpc",
        "summary": "przyspieszony: z Nasielska przez Płońsk i Raciąż do Sierpca",
        "stations": [
          "Nasielsk",
          "Cieksyn",
          "Płońsk",
          "Baboszewo",
          "Raciąż",
          "Zawidz Kościelny",
          "Sierpc"
        ]
      },
      {
        "id": "re91_nasielsk",
        "direction": "Nasielsk",
        "from": "Sierpc",
        "to": "Nasielsk",
        "summary": "przyspieszony: z Sierpca i Płońska do Nasielska",
        "stations": [
          "Sierpc",
          "Zawidz Kościelny",
          "Raciąż",
          "Baboszewo",
          "Płońsk",
          "Cieksyn",
          "Nasielsk"
        ]
      }
    ]
  },
  {
    "id": "RL",
    "operator": "KM",
    "name": "Linia RL (Lotniskowa)",
    "route": "Warszawa Lotnisko Chopina ⟷ Modlin",
    "via": "przez Warszawę Centralną i Wschodnią",
    "color": "#10b981",
    "description": "Linia ekspresowa KM łącząca bezpośrednio Lotnisko Chopina, centrum Warszawy i Port Lotniczy Warszawa-Modlin.",
    "key_stations": [
      "Warszawa Lotnisko Chopina",
      "Warszawa Służewiec",
      "Warszawa Zachodnia",
      "Warszawa Centralna",
      "Warszawa Wschodnia",
      "Legionowo",
      "Nowy Dwór Mazowiecki",
      "Modlin"
    ],
    "directions": [
      {
        "id": "rl_modlin",
        "direction": "Modlin (Lotnisko Modlin)",
        "from": "Warszawa Lotnisko Chopina",
        "to": "Modlin",
        "summary": "z Lotniska Chopina przez Centralną do Modlina",
        "stations": [
          "Warszawa Lotnisko Chopina",
          "Warszawa Służewiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Rakowiec",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Zachodnia",
          "Warszawa Centralna",
          "Warszawa Wschodnia",
          "Warszawa Toruńska",
          "Legionowo",
          "Legionowo Przystanek",
          "Nowy Dwór Mazowiecki",
          "Modlin"
        ]
      },
      {
        "id": "rl_lotnisko",
        "direction": "Warszawa Lotnisko Chopina",
        "from": "Modlin",
        "to": "Warszawa Lotnisko Chopina",
        "summary": "z Modlina przez Centralną na Lotnisko Chopina",
        "stations": [
          "Modlin",
          "Nowy Dwór Mazowiecki",
          "Legionowo Przystanek",
          "Legionowo",
          "Warszawa Toruńska",
          "Warszawa Wschodnia",
          "Warszawa Centralna",
          "Warszawa Zachodnia",
          "Warszawa Aleje Jerozolimskie",
          "Warszawa Rakowiec",
          "Warszawa Żwirki i Wigury",
          "Warszawa Służewiec",
          "Warszawa Lotnisko Chopina"
        ]
      }
    ]
  }
];

async function fetchLines() {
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
  state.linesList = FALLBACK_LINES_DATA;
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
    tags.push({ text: '✈ Lotnisko', cls: 'airport' });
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

    // Disruption status chip
    let disHtml = '';
    if (line.has_disruptions && line.disruptions_count > 0) {
      disHtml = `<span class="line-disruption-chip has-alert">⚠️ ${formatAlertCount(line.disruptions_count)}</span>`;
    } else {
      disHtml = `<span class="line-disruption-chip ok">✓ Bez zakłóceń</span>`;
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
  const badgeClass = isSkm ? 'skm' : 'km';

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
      const favBadgeHtml = isFav ? `<span class="train-fav-badge timeline-station-fav" role="button" tabindex="0" title="Stacja w Twoich ulubionych (${escapeHtml(stName)}) - kliknij, aby usunąć">❤️</span>` : '';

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
  // Brand Logo -> Go to Home Choice Screen
  if (elements.brandBtn) {
    elements.brandBtn.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('home');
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
        syncServerTime().catch(() => {});
  fetchDailyTrainsStats().catch(() => {});
      }
    }
    lastTabHiddenTime = 0;
    sessionStorage.removeItem('kolej_tab_hidden_time');
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      markTabHidden();
    } else if (document.visibilityState === 'visible') {
      handleTabReturned();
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

  // Home disruption notice pill (opens modal directly in-place)
  if (elements.homeDisruptionsNotice) {
    elements.homeDisruptionsNotice.addEventListener('click', (e) => {
      e.preventDefault();
      openDisruptionsModal();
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

  // GUI Mode cards in Settings
  const guiModeCards = document.querySelectorAll('.gui-mode-card');
  guiModeCards.forEach((c) => {
    c.addEventListener('click', () => {
      applyGuiMode(c.dataset.guiMode);
    });
  });

  // Switch back button from Simple GUI
  const simpleSwitchBack = document.getElementById('simpleGuiSwitchBackBtn');
  if (simpleSwitchBack) {
    simpleSwitchBack.addEventListener('click', () => {
      applyGuiMode('standard');
    });
  }

  // Simple GUI nav tabs
  const simpleNavTabs = document.querySelectorAll('.simple-gui-tab');
  simpleNavTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const view = tab.dataset.view;
      if (view) {
        switchView(view);
      }
    });
  });

  // Theme selector cards
  const themeCardElements = document.querySelectorAll('.theme-card');
  themeCardElements.forEach((c) => {
    c.addEventListener('click', () => {
      applyTheme(c.dataset.theme);
    });
  });

  // Map Provider radio buttons
  if (elements.mapOptionOsm) {
    elements.mapOptionOsm.addEventListener('change', () => {
      setMapProvider('osm');
    });
  }

  if (elements.mapOptionGoogle) {
    elements.mapOptionGoogle.addEventListener('change', () => {
      setMapProvider('google');
    });
  }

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
      if (!state.pushSubscription) return;
      try {
        showPushStatus('Wysyłanie testowego alertu...', 'info');
        const res = await fetch('/api/push/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: state.pushSubscription })
        });
        if (res.ok) {
          showPushStatus('Wysłano testowy alert na Twój telefon!', 'success');
        } else {
          showPushStatus('Błąd podczas wysyłania alertu.', 'error');
        }
      } catch (err) {
        showPushStatus('Błąd połączenia z serwerem.', 'error');
      }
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

function init24hTimePicker() {
  const hSel = document.getElementById('dtHourSelect');
  const mSel = document.getElementById('dtMinuteSelect');
  const tInput = document.getElementById('dtTimeInput');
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

function set24hTime(timeStr) {
  const hSel = document.getElementById('dtHourSelect');
  const mSel = document.getElementById('dtMinuteSelect');
  const tInput = document.getElementById('dtTimeInput');
  if (!timeStr || !timeStr.includes(':')) return;
  const parts = timeStr.split(':');
  const h = String(parseInt(parts[0], 10) || 0).padStart(2, '0');
  const m = String(parseInt(parts[1], 10) || 0).padStart(2, '0');
  if (hSel) hSel.value = h;
  if (mSel) mSel.value = m;
  if (tInput) tInput.value = `${h}:${m}`;
}

function initDateTimeWidget() {
  init24hTimePicker();
  const getTodayStr = () => {
    const d = getPolandNow();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getTomorrowStr = () => {
    const d = getPolandNow();
    d.setDate(d.getDate() + 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getCurrentTimeStr = () => {
    const d = getPolandNow();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const updateWidgetUI = () => {
    const mode = state.scheduleFilter.mode;
    const isCustom = mode !== 'now';

    if (elements.dtBtnNow) elements.dtBtnNow.classList.toggle('active', mode === 'now');
    if (elements.dtBtnToday) elements.dtBtnToday.classList.toggle('active', mode === 'today');
    if (elements.dtBtnTomorrow) elements.dtBtnTomorrow.classList.toggle('active', mode === 'tomorrow');
    if (elements.dtBtnCustom) elements.dtBtnCustom.classList.toggle('active', mode === 'custom');

    if (elements.dtActiveBanner && elements.dtBannerText) {
      if (isCustom) {
        elements.dtActiveBanner.style.display = 'flex';
        let dayLabel = state.scheduleFilter.date;
        if (mode === 'tomorrow') {
          dayLabel = `Jutro (${state.scheduleFilter.date})`;
        } else if (mode === 'today') {
          dayLabel = `Dziś (${state.scheduleFilter.date})`;
        }
        elements.dtBannerText.textContent = `Odjazdy: ${dayLabel} od godz. ${state.scheduleFilter.time}`;
      } else {
        elements.dtActiveBanner.style.display = 'none';
      }
    }
  };

  const setFilterMode = (mode, date, time) => {
    state.scheduleFilter = { mode, date, time };
    updateWidgetUI();
    if (elements.dtInputsPanel) elements.dtInputsPanel.style.display = 'none';
    fetchDepartures();
  };

  const resetToNow = () => {
    setFilterMode('now', null, null);
  };

  if (elements.dtBtnNow) {
    elements.dtBtnNow.addEventListener('click', () => {
      resetToNow();
    });
  }

  if (elements.dtBtnToday) {
    elements.dtBtnToday.addEventListener('click', () => {
      const today = getTodayStr();
      const curTime = getCurrentTimeStr();
      if (elements.dtDateInput) elements.dtDateInput.value = today;
      if (elements.dtTimeInput) elements.dtTimeInput.value = curTime;
      set24hTime(curTime);
      if (elements.dtInputsPanel) elements.dtInputsPanel.style.display = 'flex';
      setFilterMode('today', today, curTime);
    });
  }

  if (elements.dtBtnTomorrow) {
    elements.dtBtnTomorrow.addEventListener('click', () => {
      const tomorrow = getTomorrowStr();
      const defaultTime = getCurrentTimeStr();
      if (elements.dtDateInput) elements.dtDateInput.value = tomorrow;
      if (elements.dtTimeInput) elements.dtTimeInput.value = defaultTime;
      set24hTime(defaultTime);
      if (elements.dtInputsPanel) elements.dtInputsPanel.style.display = 'flex';
      setFilterMode('tomorrow', tomorrow, defaultTime);
    });
  }

  if (elements.dtBtnCustom) {
    elements.dtBtnCustom.addEventListener('click', () => {
      if (elements.dtInputsPanel) {
        const isOpen = elements.dtInputsPanel.style.display !== 'none';
        elements.dtInputsPanel.style.display = isOpen ? 'none' : 'flex';
      }
      if (elements.dtDateInput && !elements.dtDateInput.value) elements.dtDateInput.value = getTomorrowStr();
      if (elements.dtTimeInput && !elements.dtTimeInput.value) elements.dtTimeInput.value = getCurrentTimeStr();
      set24hTime(elements.dtTimeInput ? elements.dtTimeInput.value : getCurrentTimeStr());
    });
  }

  if (elements.dtApplyBtn) {
    elements.dtApplyBtn.addEventListener('click', () => {
      const dVal = elements.dtDateInput ? elements.dtDateInput.value : '';
      const tVal = elements.dtTimeInput ? elements.dtTimeInput.value : '';
      if (!dVal || !tVal) {
        alert('Podaj datę i godzinę.');
        return;
      }
      const today = getTodayStr();
      const tomorrow = getTomorrowStr();
      let m = 'custom';
      if (dVal === today) m = 'today';
      else if (dVal === tomorrow) m = 'tomorrow';

      setFilterMode(m, dVal, tVal);
    });
  }

  if (elements.dtCancelBtn) {
    elements.dtCancelBtn.addEventListener('click', () => {
      if (elements.dtInputsPanel) elements.dtInputsPanel.style.display = 'none';
    });
  }

  if (elements.dtBannerResetBtn) {
    elements.dtBannerResetBtn.addEventListener('click', () => {
      resetToNow();
    });
  }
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
        ${isFav ? '❤️ W ulubionych' : '🤍 Dodaj'}
      </button>
    `;

    const btn = row.querySelector('.btn-fav-toggle');
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      toggleFavoriteStation(st.name, st.id);
      const nowFav = isStationFavorite(st.name);
      btn.classList.toggle('is-fav', nowFav);
      btn.innerHTML = nowFav ? '❤️ W ulubionych' : '🤍 Dodaj';
    });

    elements.favModalSearchResults.appendChild(row);
  });
}


// =========================================
// ONBOARDING WIZARD LOGIC (v0.97)
// =========================================
let wizardCurrentStep = 1;

const WIZARD_THEMES = [
  { id: "cyber-dark", title: "Ciemny Granat", sub: "Cyber Neon", swatchClass: "cyber-dark-swatch" },
  { id: "rail-classic", title: "Klasyk Kolejowy", sub: "PKP Granat & Złoto", swatchClass: "rail-classic-swatch" },
  { id: "mazovia-green", title: "Mazowiecki", sub: "Zieleń KM", swatchClass: "mazovia-green-swatch" },
  { id: "warsaw-red", title: "Warszawski SKM", sub: "Czerwień i Żółty", swatchClass: "warsaw-red-swatch" },
  { id: "oled-contrast", title: "Wysoki Kontrast", sub: "Czerń OLED", swatchClass: "oled-contrast-swatch" },
  { id: "matrix", title: "Matrix", sub: "Zielony terminal", swatchClass: "matrix-swatch" },
  { id: "glass", title: "Glass", sub: "Półprzezroczyste szkło", swatchClass: "glass-swatch ios-glass-swatch" },
  { id: "light-clean", title: "Jasny Czysty", sub: "Minimalizm dzienny", swatchClass: "light-clean-swatch" }
];

const WIZARD_SKM_LINES = ["S1", "S2", "S3", "S4", "S40"];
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
      if (wizardCurrentStep < 5) {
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
      if (targetStep >= 1 && targetStep <= 5) {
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

  // Step 2 Map choices change
  const mapRadios = document.querySelectorAll('input[name="wizardMapRadio"]');
  mapRadios.forEach((r) => {
    r.addEventListener("change", () => {
      setMapProvider(r.value);
      renderWizardMaps();
    });
  });

  // Step 4 Station search input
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
  if (syncHistory && history.state && history.state.type === 'modal') {
    history.back();
    return;
  }
  const modal = elements.onboardingModal || document.getElementById("onboardingModal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.classList.remove("active");
  if (!isAnyModalOpen()) document.body.style.overflow = "";
  localStorage.setItem("kolej_onboarding_completed", "1");
  setCookie("kolej_onboarding_completed", "1", 365);
  renderHomeFavorites();
  updateHeaderFavBadge();
}

function renderWizardStep(step) {
  wizardCurrentStep = step;

  // Toggle step view panels
  for (let s = 1; s <= 5; s++) {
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
    elements.wizardNextBtn.style.display = step < 5 ? "inline-block" : "none";
  }
  if (elements.wizardFinishBtn) {
    elements.wizardFinishBtn.style.display = step === 5 ? "inline-block" : "none";
  }

  // Render specific content
  if (step === 1) renderWizardThemes();
  else if (step === 2) renderWizardMaps();
  else if (step === 3) renderWizardLines();
  else if (step === 4) renderWizardStation();
  else if (step === 5) renderWizardIntervals();
}

function renderWizardThemes() {
  if (!elements.wizardThemeGrid) return;
  elements.wizardThemeGrid.innerHTML = "";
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
      chip.textContent = `${isFav ? "❤️ " : "＋ "}${stName}`;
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
      <span>❤️ Zapisane stacje (${count}): <strong>${escapeHtml(names)}</strong></span>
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
        ${isFav ? "❤️ W ulubionych" : "🤍 Dodaj"}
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
      btn.innerHTML = nowFav ? "❤️ W ulubionych" : "🤍 Dodaj";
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

// Start
bootstrap();
