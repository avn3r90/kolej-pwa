# Kolej Warszawska – SKM & KM Live (Go & PWA v1.0.12)

Lekka, nowoczesna i ultra-wydajna aplikacja webowa typu PWA (Progressive Web App) z **backendem przepisanym w całości do języka Go** do śledzenia odjazdów na żywo, opóźnień, peronów/torów, wyszukiwarki linii, statystyk dobowych, **ulubionych stacji i tras z serduszkiem (❤️) w Cookies**, **powiadomień push o utrudnieniach dla obserwowanych linii** dla **Szybkiej Kolei Miejskiej (SKM)** i **Kolei Mazowieckich (KM)**.

---

## ⚡ Backend w Go & Optymalizacja pod Raspberry Pi & Homelab (v1.0.12)

Backend aplikacji to w 100% czysty kod w **języku Go** (Zero-CGO Stack, `chi`, `modernc.org/sqlite`, `goquery`, `webpush-go`):
* **Czysty Go – zero Pythona:** Cały kod, testy integracyjne (`go test ./...`) oraz narzędzia kompilacji i paczkowania (`cmd/builder`) działają w natywnym Go.
* **Zużycie RAM:** Zaledwie **~15–20 MB** (kluczowe na RPi Zero 2 z 512 MB RAM).
* **Rozmiar obrazu Dockera:** Zredukowany do **zaledwie ~25 MB** (multi-stage build na Alpine latest).
* **Zero problemów z kompilacją:** Czysty Go bez CGO (`CGO_ENABLED=0`).
* **Czas startu:** < 0.05 sekundy.
* **Gotowe prekompilowane binarki:** `kolej-server-linux-amd64`, `kolej-server-linux-arm64`, `kolej-server-linux-armv7` oraz `kolej-server.exe`.

---

## 🚆 Główne Funkcje (Wersja 1.0.12)

* **Monitor Rozkładu Look-ahead (D+3 / D+7) i dynamiczny overlay SQLite (NOWOŚĆ w v1.0.3):** Nocny skaner w tle (ok. 03:00 czasu warszawskiego + co 30 min w trybie live) weryfikuje tablice 4 głównych stacji węzłowych na 3 i 7 dni naprzód, wykrywając nowe linie, kierunki końcowe oraz zmiany postojów. Powtarzalne warianty (≥ 3 obserwacje) są automatycznie zapisywane w `data/lines_overlay.db` i dołączane do `/api/lines`, a katalog udostępnia wersjonowanie przez `/api/lines-version` oraz nagłówek `ETag` (`304 Not Modified`).

* **Precyzyjny widok stacji trasy na żywo na smartfonach:** Rozdzielenie godzin przyjazdu i odjazdu w parserze Bilkom eliminuje sklejanie czasów (np. 15:1415:14), a responsywny układ z elastyczną kolumną stacji i stałą kolumną czasu zapobiega ucinaniu godzin i peronów na wąskich ekranach.
* **Responsywny dwuliniowy układ opóźnień na smartfonach:** Pełna czytelność na ekranach mobilnych (<640px) – relacja docelowa, oznaczenie linii i badge opóźnienia w górnym wierszu, stacja pomiaru i godzina w dolnym.
* **Dedykowany widok opóźnień wg stacji:** Bezpośrednie routing kliknięć z karty głównej do opóźnień danej stacji oraz odporność na puste listy opóźnień w węzłach.
* **Rozdzielenie zdarzeń i komunikatów od bieżących opóźnień:** Komunikaty o awariach i pracach torowych (WTP / KM) nie są zalewane przez pociągi z 2-minutowym opóźnieniem. Każda kategoria ma własną zakładkę i licznik w modalu.
* **Sprawdzanie opóźnień dla dowolnej stacji kolejowej:** W zakładce opóźnień dostępny jest podgląd opóźnień per linia oraz per stacja (z szybkimi węzłami i wyszukiwarką stacji), a na tablicy odjazdów dodano dedykowany filtr `⏱️ Opóźnione (X)`.
* **Silnik połączeń z 1 przesiadką (Hub Transfer Routing):** Gdy w relacji A ➔ B nie ma pociągów bezpośrednich (0 wyników), planer podróży natychmiast automatycznie wyszukuje połączenia z 1 przesiadką na węzłach aglomeracji (Warszawa Wschodnia, Zachodnia, Śródmieście/Centralna, Gdańska).
* **Klastrowanie stacji bliźniaczych (Twin Station Clustering):** Gdy użytkownik wybierze stację dalekobieżną zamiast aglomeracyjnej (np. *Warszawa Centralna* zamiast *Warszawa Śródmieście*), system wyświetla inteligentny baner podpowiedzi z 1-klikowym przyciskiem natychmiastowej zamiany stacji.
* **Natywny Healthcheck w Docker Compose & Dockerfile:** Endpointy `/health` oraz `/api/health` zintegrowane z dyrektywą `healthcheck` w `docker-compose.yml`.
* **Kompleksowy pakiet optymalizacji wydajności i oszczędzania baterii (NOWOŚĆ w v0.98):** Wbudowana kompresja `GZipMiddleware` w FastAPI (odpowiedzi > 1 KB), trwała pula połączeń HTTP Keep-Alive w cyklu życia aplikacji (`lifespan`), równoległe asynchroniczne scrapowanie utrudnień (`asyncio.gather`), lżejsza o 50% wektorowa geometria torów (318 KB), asynchroniczne leniwe ładowanie katalogu linii (`lines_data.json`) odchudzające kod JS o 3600+ linii oraz Page Visibility API wstrzymujące odpytywanie po zminimalizowaniu karty.
* **Pozioma oś stacji pośrednich na trasie A ➔ B (NOWOŚĆ w v0.98):** Na ekranach desktop i tabletach stacje pośrednie trasy prezentowane są w czytelnej linii poziomej bezpośrednio między stacją początkową a docelową bez konieczności rozwijania listy w dół. Na ekranach smartfonów zachowano kompaktową szufladę pionową.
* **Systemowe udostępnianie trasy z emoji (NOWOŚĆ w v0.98):** Przycisk „Udostępnij” na karcie połączenia wywołujący natywne menu systemowe urządzenia (Web Share API) lub kopiujący gotowy tekst ze statystyką i emoji do schowka (np. 🚆 Startuję ze stacji... 🛤️ po drodze mam X stacji 🏁 O XX:XX wysiadam...).

* **Ulubione z symbolem serduszka (❤️) i obsługa Cookies (NOWOŚĆ):** Zastąpiono dotychczasową gwiazdkę eleganckim, czerwonym symbolem serduszka. Przycisk dodawania do ulubionych umieszczono bezpośrednio obok nagłówka stacji kolejowej na tablicy odjazdów oraz przy trasach. Wybory są trwale przechowywane w ciasteczkach (`document.cookie`, 365 dni) z automatyczną synchronizacją z pamięcią urządzenia.
* **Szybki dostęp do ulubionych w nagłówku (NOWOŚĆ):** W prawym górnym rogu obok dzwonka powiadomień dodano przycisk z serduszkiem otwierający z dowolnego miejsca okno ulubionych stacji i relacji A ➔ B z 1-klikowym przejściem do tablicy odjazdów.
* **Naprawa wyszukiwarki mobilnej (NOWOŚĆ):** Całkowicie wyeliminowano nakładanie się na siebie ikonek lupy i przycisku ulubionych na ekranach smartfonów. Pole tekstowe stacji jest czyste, przestronne i w pełni czytelne.
* **Pełna treść utrudnień i odnośniki WWW:** Na ekranie szczegółów wybranej linii każdy alert prezentuje interaktywne przyciski: **„Pełna treść”** (otwiera modal ze szczegółowym opisem sytuacji na torach) oraz **„Strona www ↗”** (bezpośredni odnośnik do oficjalnego komunikatu na stronie Kolei Mazowieckich / WTP / SKM).
* **Zoptymalizowany interfejs Desktop (rozszerzony o 60%, 1100px):** Przestronny, nowoczesny układ z 3 kafelkami w 3-kolumnowej siatce dopasowany do szerokich ekranów komputerów z zachowaniem wygody na urządzeniach mobilnych.
* **Stale widoczne statystyki dobowe:** Panel statystyk połączeń KM i SKM (ukończone, w trasie, przed odjazdem) prezentowany jest bezpośrednio pod kafelkami na ekranie głównym.
* **Automatyczny powrót po 5 min nieobecności:** Powrót do karty aplikacji po przerwie dłuższej niż 5 minut przywraca ekran główny i odświeża dane w tle.
* **3 Kafelki wyboru na ekranie głównym:**
  * **1. Przejazd ze stacji A do B (Planer podróży):** Bezpośrednie połączenia pociągów SKM i KM, czasy odjazdów, czasy jazdy, perony i bieżące opóźnienia.
  * **2. Szukaj linii (SKM i KM):** Pełny katalog 36 linii (5 SKM + 31 KM), z podziałem na relacje/kierunki oraz schematem stacji i szybkim przejściem do rozkładu.
  * **3. Rozkład stacji kolejowej (LIVE):** Tablica odjazdów na żywo z peronami, torami i oznaczeniem przewoźników.
* **Oznaczenia linii na pierwszym miejscu:** Pociągi prezentują w pierwszej kolejności czytelny badge linii (`S1`, `S2`, `S4`, `S40`, `R1`–`R9`, `RL`), a dopiero obok numer taboru/kursu.
* **7 Dopracowanych Motywów Kolorystycznych:**
  * Ciemny Granat (Domyślny Cyber Neon)
  * Klasyk Kolejowy (PKP Granat & Złoto)
  * Mazowiecki (Zieleń i Biel Kolei Mazowieckich)
  * Warszawski SKM (Czerwień i Żółty ZTM)
  * Wysoki Kontrast (Czysta Czerń OLED dla maksymalnej czytelności na słońcu)
  * Matrix (Cyfrowy zielony terminal retro)
  * Jasny Czysty (Nowoczesny, dzienny minimalizm o wysokim kontraście)
* **Interaktywna Mapa Kolejowa (Leaflet, OpenStreetMap i Google Maps):** Trasa pociągu kreślona jest bezpośrednio po korytarzu torowym przez punkty GPS stacji (zamiast ulicami), z interaktywnymi dymkami godzin odjazdu i peronów. Użytkownik może w Ustawieniach ⚙️ wybrać podkład OpenStreetMap lub Google Maps (oba w trybie in-app z punktami GPS stacji i bezpośrednim linkiem zewnętrznym).
* **Konfiguracja Autoodświeżania:** Domyślny interwał odświeżania danych na żywo to 1 minuta (zamiast 30s), z możliwością wyboru częstotliwości w Ustawieniach (30s, 1m, 2m, 5m lub tylko ręcznie) oraz ochroną tablicy przed chwilowymi opóźnieniami serwera Bilkom (brak fałszywych komunikatów „Brak odjazdów”).
* **Ekran Powitalny Aktualizacji (Splash Screen):** Wykrywa nowszą wersję aplikacji, prezentuje dynamiczny pasek postępu ("Aktualizacja...") i bezpośrednio wyświetla pełny rejestr zmian (Changelog).
* **Inteligentna Selekcja Utrudnień:** Wyświetlane są wyłącznie komunikaty z ostatnich 48 godzin (starsze są automatycznie odrzucane); wpisy z dnia poprzedniego są wyszarzone z tagiem „Wczoraj”, a bieżące wyróżnione na czerwono.
* **100% Oficjalne Źródła Utrudnień (Zero Facebooka):** Alerty pobierane bezpośrednio z autoryzowanych kanałów WTP, Kolei Mazowieckich i portalu SKM z filtracją nieaktualnych wpisów archiwalnych.
* **Powiadomienia Push:** Alerty o utrudnieniach na żywo dla wybranych linii kolejowych wysyłane wprost na telefon (ikona dzwonka 🔔).
* **Historia Wersji (Changelog):** Dostępna bezpośrednio z nagłówka, stopki oraz menu ustawień.

---

## 🔔 Nowość: Powiadomienia Web Push dla wybranych linii
* Możesz wybrać dokładnie te linie, którymi podróżujesz (np. tylko `S1` i `KM R1` lub `RL`).
* W tle działa lekki asynchroniczny proces, który co 2 minuty sprawdza komunikaty WTP i Kolei Mazowieckich.
* Gdy na Twojej linii pojawi się awaria lub utrudnienie, Twój telefon/przeglądarka otrzyma natychmiastowe powiadomienie push (nawet przy zamkniętej aplikacji!).

---

## 🚀 Architektura i Zużycie Zasobów
* **Backend:** Go 1.23 (`chi`, `goquery`, `webpush-go`, `modernc.org/sqlite`) z cache'em w pamięci RAM oraz trwałą pulą połączeń HTTP.
* **Healthcheck & Monitoring:** Natywne endpointy `/health` i `/api/health` z automatycznym testem `wget` w Docker i Docker Compose co 30s.
* **Frontend:** Czysty Vanilla JS + HTML5 + CSS (zero node_modules, zero webpacka, zero bundlerów).
* **PWA:** Pełne wsparcie dla instalacji na ekranie telefonu (iOS/Android) z Service Workerem.
* **Baza danych:** Wbudowane SQLite (`data/push.db`, `data/lines_overlay.db`, `internal/telemetry/data/telemetry.db`) – zero konfiguracji baz zewnętrznych.
* **Zużycie RAM na Alpine Linux:** **~15–20 MB**.

---

## 📦 Wdrożenie na Alpine Linux

### Opcja A: Natywnie z binarką Linux (Zero zależności, <20 MB RAM)

1. **Wypakuj projekt w `/opt/kolej-pwa`:**
   ```sh
   mkdir -p /opt/kolej-pwa
   tar -xzf kolej-pwa-v1.0.3.tar.gz -C /opt/kolej-pwa
   cd /opt/kolej-pwa
   ```

2. **Uruchom odpowiednią binarkę dla swojej platformy:**
   ```sh
   # Dla standardowego PC/VPS x86_64:
   ./kolej-server-linux-amd64

   # Lub dla Raspberry Pi 3/4/5 (ARM64):
   ./kolej-server-linux-arm64

   # Lub dla Raspberry Pi Zero 2 (ARMv7):
   ./kolej-server-linux-armv7
   ```

5. **Skonfiguruj Caddy (automatyczny darmowy SSL Let's Encrypt – kluczowy dla Web Push):**
   Edytuj `/etc/caddy/Caddyfile`:
   ```caddy
   twoja-domena.pl {
       reverse_proxy localhost:8000
       encode gzip zstd
   }
   ```
   Włącz i uruchom Caddy:
   ```sh
   rc-update add caddy default
   rc-service caddy restart
   ```

---

### Opcja B: Przez Docker Compose (Linux VPS & Raspberry Pi Zero 2)

Proste uruchomienie za pomocą `docker compose` (dzięki `.dockerignore` i prekompilowanym pakietom ARM build trwa tylko chwilę i nie zawiesza Raspberry Pi Zero 2):

```sh
# 1. Wypakuj paczkę projektu:
mkdir -p /opt/kolej-pwa && tar -xzf /opt/kolej-pwa-v1.0.3.tar.gz -C /opt/kolej-pwa
cd /opt/kolej-pwa

# 2. Uruchom kontener:
docker compose up -d --build
```

Aplikacja uruchomi się na porcie `8000` z automatycznym healthcheckiem monitorującym stan serwera. Następnie skonfiguruj Caddy (darmowy SSL) jak w Opcji A.

---

## 📱 Jak włączyć powiadomienia na telefonie?
1. Otwórz swoją domenę (HTTPS) w przeglądarce w telefonie.
2. Kliknij ikonę dzwonka 🔔 w prawym górnym rogu nagłówka.
3. Włącz przełącznik **„Powiadomienia Push w telefonie”** i zaakceptuj prośbę o uprawnienia.
4. Zaznacz linie, które Cię interesują (np. `S1`, `R1`).
5. Możesz kliknąć przycisk **„Wyślij testowy alert”**, aby od razu sprawdzić działanie powiadomienia!

---

## ⚖️ Licencja i Prawa Autorskie

Projekt **Kolej Live** jest wolnym i otwartym oprogramowaniem wydanym na warunkach licencji **GNU General Public License v2 (GPL-2.0)**.

* Pełna treść licencji dostępna jest w pliku [`LICENSE`](LICENSE) oraz na stronie: [https://www.gnu.org/licenses/old-licenses/gpl-2.0.html](https://www.gnu.org/licenses/old-licenses/gpl-2.0.html).
* Dane kartograficzne i wektory torów kolejowych: [OpenStreetMap](https://www.openstreetmap.org/) (ODbL).
* Komponent mapowy: [Leaflet.js](https://leafletjs.com/) (BSD 2-Clause).
