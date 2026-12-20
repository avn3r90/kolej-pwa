package main

import (
	"encoding/json"
	"fmt"
	"html"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"

	"kolej-pwa/internal/bilkom"
	"kolej-pwa/internal/cache"
	"kolej-pwa/internal/connections"
	"kolej-pwa/internal/delays"
	"kolej-pwa/internal/disruptions"
	"kolej-pwa/internal/geofilter"
	"kolej-pwa/internal/lines"
	"kolej-pwa/internal/push"
	"kolej-pwa/internal/stations"
	"kolej-pwa/internal/stats"
	"kolej-pwa/internal/telemetry"
	"kolej-pwa/internal/timesync"
	"kolej-pwa/internal/watcher"
)

const AppVersion = "1.0.19"

func writeJSON(w http.ResponseWriter, status int, data interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func main() {
	// Keep Go heap RSS bounded on low-RAM hosts (Raspberry Pi / small VPS)
	debug.SetMemoryLimit(64 << 20)

	port := os.Getenv("PORT")
	if port == "" {
		port = "8000"
	}

	// Initialize Geofilter (GeoLite2-Country offline database)
	if err := geofilter.Init(); err != nil {
		log.Printf("Geofilter init note: %v", err)
	}
	defer geofilter.Close()

	r := setupRouter()

	// Background workers
	telemetry.RegisterScheduleSectionProvider(renderWatcherPanelCard)
	push.StartPushNotificationWorker()
	watcher.StartLineWatcherWorker()

	// Parse custom port if passed
	addr := ":" + port
	log.Printf("Starting Kolej Live Go Server v%s on %s", AppVersion, addr)
	if err := http.ListenAndServe(addr, r); err != nil {
		log.Fatalf("Server failed: %v", err)
	}
}

func setupRouter() *chi.Mux {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Logger)
	r.Use(middleware.Recoverer)
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{"*"},
		AllowedMethods:   []string{"GET", "POST", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type", "X-CSRF-Token"},
		ExposedHeaders:   []string{"Link"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	r.Use(geofilter.Middleware)

	// Healthcheck
	healthHandler := func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status":      "healthy",
			"app":         "Kolej Live",
			"version":     "v" + AppVersion,
			"environment": "Go 1.23",
			"time":        timesync.GetWarsawNow().Format("2006-01-02 15:04:05"),
		})
	}
	r.Get("/health", healthHandler)
	r.Get("/api/health", healthHandler)

	// Popular stations
	r.Get("/api/popular-stations", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, stations.PopularStations)
	})

	// Station search autocomplete strictly KM/SKM
	r.Get("/api/stations", func(w http.ResponseWriter, r *http.Request) {
		q := strings.TrimSpace(r.URL.Query().Get("q"))
		if len(q) < 2 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "query too short"})
			return
		}

		cacheKey := "stations_search:" + strings.ToLower(q)
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		res, err := stations.SearchStations(q)
		if err != nil {
			writeJSON(w, http.StatusOK, []stations.Station{})
			return
		}

		cache.DefaultCache.Set(cacheKey, res, 10*time.Minute)
		writeJSON(w, http.StatusOK, res)
	})

	// Departures board
	r.Get("/api/departures", func(w http.ResponseWriter, r *http.Request) {
		stID := r.URL.Query().Get("id")
		stName := r.URL.Query().Get("name")
		qTime := r.URL.Query().Get("time")
		qDate := r.URL.Query().Get("date")
		opFilter := strings.ToLower(r.URL.Query().Get("operator_filter"))
		if opFilter == "" {
			opFilter = "all"
		}

		if stID == "" && stName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "station id or name required"})
			return
		}

		if stName != "" {
			telemetry.RecordEvent(r, "stacja", stName, opFilter)
		}

		cacheKey := fmt.Sprintf("departures:%s:%s:%s:%s", stID, stName, qTime, qDate)
		var trains []bilkom.DepartureTrain
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			if casted, ok := cached.([]bilkom.DepartureTrain); ok {
				trains = casted
			}
		}

		if len(trains) == 0 {
			fetched, err := bilkom.FetchStationBoard(stID, stName, false, qTime, qDate)
			if err == nil && len(fetched) > 0 {
				trains = fetched
				ttl := 25 * time.Second
				if qDate != "" {
					ttl = 60 * time.Second
				}
				cache.DefaultCache.Set(cacheKey, trains, ttl)
			}
		}

		filtered := make([]bilkom.DepartureTrain, 0)
		for _, t := range trains {
			if opFilter == "km" {
				if t.Operator == "KM" {
					filtered = append(filtered, t)
				}
			} else if opFilter == "skm" {
				if t.Operator == "SKM" {
					filtered = append(filtered, t)
				}
			} else {
				if t.Operator == "KM" || t.Operator == "SKM" {
					filtered = append(filtered, t)
				}
			}
		}

		if stName != "" {
			bilkom.EnrichNextStops(filtered, stName, 8)
		}

		res := map[string]interface{}{
			"station_name":    stName,
			"station_id":      stID,
			"operator_filter": opFilter,
			"count":           len(filtered),
			"departures":      filtered,
		}
		writeJSON(w, http.StatusOK, res)
	})

	// Train stops
	r.Get("/api/train-stops", func(w http.ResponseWriter, r *http.Request) {
		detailsURL := r.URL.Query().Get("url")
		if detailsURL == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "url required"})
			return
		}

		cacheKey := "train_stops:" + detailsURL
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		stops, _ := bilkom.FetchTrainStops(detailsURL)
		cache.DefaultCache.Set(cacheKey, stops, 5*time.Minute)
		writeJSON(w, http.StatusOK, stops)
	})

	// Connections planner
	r.Get("/api/connections", func(w http.ResponseWriter, r *http.Request) {
		fromName := r.URL.Query().Get("from_name")
		toName := r.URL.Query().Get("to_name")
		fromID := r.URL.Query().Get("from_id")
		toID := r.URL.Query().Get("to_id")
		qTime := r.URL.Query().Get("time")
		qDate := r.URL.Query().Get("date")
		directOnly := r.URL.Query().Get("direct_only") == "true"

		if fromName == "" || toName == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "from_name and to_name required"})
			return
		}

		telemetry.RecordEvent(r, "trasa", fmt.Sprintf("%s ➔ %s", fromName, toName), "")

		cacheKey := fmt.Sprintf("conn:%s:%s:%s:%s:%v", fromName, toName, qTime, qDate, directOnly)
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		conns, _ := connections.FetchConnections(fromName, fromID, toName, toID, qTime, qDate, directOnly)
		twinSuggestions := connections.GetTwinSuggestions(fromName, toName, qTime, qDate, directOnly)

		res := map[string]interface{}{
			"connections": conns,
		}
		if twinSuggestions != nil {
			res["twin_station_suggestions"] = twinSuggestions
		}

		cache.DefaultCache.Set(cacheKey, res, 45*time.Second)
		writeJSON(w, http.StatusOK, res)
	})

	// Disruptions (Official WTP / KM incidents)
	r.Get("/api/disruptions", func(w http.ResponseWriter, r *http.Request) {
		cacheKey := "disruptions:official"
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		data := disruptions.GetAllDisruptions()
		cache.DefaultCache.Set(cacheKey, data, 45*time.Second)
		writeJSON(w, http.StatusOK, data)
	})

	// Delays (Live train punctuality)
	r.Get("/api/delays", func(w http.ResponseWriter, r *http.Request) {
		st := strings.TrimSpace(r.URL.Query().Get("station"))
		stID := strings.TrimSpace(r.URL.Query().Get("station_id"))

		if st != "" || stID != "" {
			cacheKey := fmt.Sprintf("delays:station:%s:%s", st, stID)
			if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
				writeJSON(w, http.StatusOK, cached)
				return
			}
			stData := delays.FetchStationDelays(st, stID)
			cache.DefaultCache.Set(cacheKey, stData, 60*time.Second)
			writeJSON(w, http.StatusOK, stData)
			return
		}

		cacheKey := "delays:comprehensive"
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		netData := delays.GetComprehensiveDelaysSummary()
		cache.DefaultCache.Set(cacheKey, netData, 60*time.Second)
		writeJSON(w, http.StatusOK, netData)
	})

	// Lines directory with live status
	r.Get("/api/lines-status", func(w http.ResponseWriter, r *http.Request) {
		cacheKey := "lines:status"
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			writeJSON(w, http.StatusOK, cached)
			return
		}

		allDisruptions := disruptions.GetAllDisruptions()
		netDelays := delays.GetComprehensiveDelaysSummary()

		delayedMap := make(map[string]delays.DelayedLineSummary)
		for _, dl := range netDelays.DelayedLines {
			delayedMap[dl.Line] = dl
		}

		allL := lines.GetAllLines("all")
		var result []map[string]interface{}

		for _, l := range allL {
			var matching []disruptions.Disruption
			for _, d := range allDisruptions {
				if lines.MatchesLine(l.ID, d.Lines, d.Title, d.Description) {
					matching = append(matching, d)
				}
			}

			hasDelay := false
			var delayText *string
			var delayMin *int

			if dl, ok := delayedMap[l.ID]; ok {
				hasDelay = true
				dt := dl.DelayText
				dm := dl.DelayMinutes
				delayText = &dt
				delayMin = &dm
			}

			disruptionsCount := len(matching)
			if hasDelay {
				disruptionsCount++
			}

			item := map[string]interface{}{
				"id":                l.ID,
				"operator":          l.Operator,
				"name":              l.Name,
				"route":             l.Route,
				"via":               l.Via,
				"color":             l.Color,
				"description":       l.Description,
				"key_stations":      l.KeyStations,
				"directions":        l.Directions,
				"has_disruptions":   disruptionsCount > 0,
				"disruptions_count": disruptionsCount,
				"disruptions":       matching,
				"has_delay":         hasDelay,
				"delay_text":        delayText,
				"delay_minutes":     delayMin,
			}
			result = append(result, item)
		}

		ver := lines.GetCatalogVersion()
		w.Header().Set("X-Catalog-Version", ver.Version)
		cache.DefaultCache.Set(cacheKey, result, 30*time.Second)
		writeJSON(w, http.StatusOK, result)
	})

	// Lines catalog version (ETag / overlay status)
	r.Get("/api/lines-version", func(w http.ResponseWriter, r *http.Request) {
		ver := lines.GetCatalogVersion()
		w.Header().Set("ETag", ver.ETag)
		w.Header().Set("Cache-Control", "no-cache")
		if match := r.Header.Get("If-None-Match"); match != "" && match == ver.ETag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		writeJSON(w, http.StatusOK, ver)
	})

	// Lines catalog (with ETag & dynamic SQLite overlay)
	r.Get("/api/lines", func(w http.ResponseWriter, r *http.Request) {
		op := r.URL.Query().Get("operator")
		ver := lines.GetCatalogVersion()
		w.Header().Set("ETag", ver.ETag)
		w.Header().Set("X-Catalog-Version", ver.Version)
		w.Header().Set("Cache-Control", "no-cache")
		if (op == "" || strings.EqualFold(op, "all")) && r.Header.Get("If-None-Match") == ver.ETag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		allL := lines.GetAllLines(op)
		writeJSON(w, http.StatusOK, allL)
	})

	// Line details by ID
	r.Get("/api/lines/{line_id}", func(w http.ResponseWriter, r *http.Request) {
		lineID := chi.URLParam(r, "line_id")
		l, ok := lines.GetLineByID(lineID)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "line not found"})
			return
		}

		telemetry.RecordEvent(r, "linia", l.ID, l.Name)

		allDisruptions := disruptions.GetAllDisruptions()
		netDelays := delays.GetComprehensiveDelaysSummary()

		var matching []disruptions.Disruption
		for _, d := range allDisruptions {
			if lines.MatchesLine(l.ID, d.Lines, d.Title, d.Description) {
				matching = append(matching, d)
			}
		}

		hasDelay := false
		var delayText *string
		var delayMin *int
		for _, dl := range netDelays.DelayedLines {
			if dl.Line == l.ID {
				hasDelay = true
				dt := dl.DelayText
				dm := dl.DelayMinutes
				delayText = &dt
				delayMin = &dm
				break
			}
		}

		disruptionsCount := len(matching)
		if hasDelay {
			disruptionsCount++
		}

		res := map[string]interface{}{
			"id":                l.ID,
			"operator":          l.Operator,
			"name":              l.Name,
			"route":             l.Route,
			"via":               l.Via,
			"color":             l.Color,
			"description":       l.Description,
			"key_stations":      l.KeyStations,
			"directions":        l.Directions,
			"has_disruptions":   disruptionsCount > 0,
			"disruptions_count": disruptionsCount,
			"disruptions":       matching,
			"has_delay":         hasDelay,
			"delay_text":        delayText,
			"delay_minutes":     delayMin,
		}
		writeJSON(w, http.StatusOK, res)
	})

	// Time NTP
	r.Get("/api/time", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, timesync.GetTimePayload())
	})

	// Train stats
	r.Get("/api/stats/trains-summary", func(w http.ResponseWriter, r *http.Request) {
		t := r.URL.Query().Get("time")
		writeJSON(w, http.StatusOK, stats.GetDailyTrainsSummary(t))
	})

	// Timetable schedule updates
	r.Get("/api/schedule-updates", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, watcher.GetScheduleStatus())
	})

	// Push notifications
	r.Get("/api/push/vapid-public-key", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"publicKey": push.GetVapidPublicKey()})
	})

	r.Get("/api/push/lines", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, push.AvailableLinesSelection)
	})

	r.Post("/api/push/subscribe", func(w http.ResponseWriter, r *http.Request) {
		var p push.SubscribePayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
			return
		}
		success := push.SaveSubscription(p.Subscription, p.Lines)
		if !success {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to save"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Post("/api/push/unsubscribe", func(w http.ResponseWriter, r *http.Request) {
		var p push.UnsubscribePayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
			return
		}
		push.RemoveSubscription(p.Endpoint)
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Post("/api/push/test", func(w http.ResponseWriter, r *http.Request) {
		var p push.TestPushPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
			return
		}
		ok := push.SendPushMessage(push.StoredSubscription{
			Endpoint: p.Subscription.Endpoint,
			P256dh:   p.Subscription.Keys.P256dh,
			Auth:     p.Subscription.Keys.Auth,
		}, map[string]interface{}{
			"title": p.Title,
			"body":  p.Body,
			"data":  map[string]string{"url": "/"},
		})
		writeJSON(w, http.StatusOK, map[string]interface{}{"status": "ok", "sent": ok})
	})

	// Jednorazowe śledzenie opóźnień trasy A -> B
	r.Get("/api/push/route-watches", func(w http.ResponseWriter, r *http.Request) {
		endpoint := strings.TrimSpace(r.URL.Query().Get("endpoint"))
		watches := push.GetRouteWatchesByEndpoint(endpoint)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status":  "ok",
			"watches": watches,
		})
	})

	r.Post("/api/push/route-watches", func(w http.ResponseWriter, r *http.Request) {
		var p push.RouteWatchPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "nieprawidłowe dane formularza"})
			return
		}
		watch, err := push.SaveRouteWatch(p)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		telemetry.RecordEvent(r, "radar_trasy", fmt.Sprintf("%s ➔ %s", watch.FromStation, watch.ToStation), fmt.Sprintf("%s %s-%s", watch.WatchDate, watch.StartTime, watch.EndTime))
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status": "ok",
			"watch":  watch,
		})
	})

	r.Post("/api/push/route-watches/delete", func(w http.ResponseWriter, r *http.Request) {
		var p push.DeleteRouteWatchPayload
		if err := json.NewDecoder(r.Body).Decode(&p); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "nieprawidłowe żądanie"})
			return
		}
		ok := push.DeleteRouteWatch(p.ID, p.Endpoint)
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"status":  "ok",
			"deleted": ok,
		})
	})

	// Hidden Telemetry & Admin Panel
	r.Get("/panel", telemetry.HandlePanelPage)
	r.Post("/panel/login", telemetry.HandlePanelLogin)
	r.Get("/panel/logout", telemetry.HandlePanelLogout)
	r.Post("/panel/clean", telemetry.HandlePanelClean)
	r.Get("/api/panel/stats", telemetry.HandlePanelStatsAPI)
	r.Post("/api/telemetry/event", func(w http.ResponseWriter, r *http.Request) {
		var p struct {
			Type    string `json:"type"`
			Query   string `json:"query"`
			Details string `json:"details"`
		}
		if err := json.NewDecoder(r.Body).Decode(&p); err == nil && p.Query != "" {
			telemetry.RecordEvent(r, p.Type, p.Query, p.Details)
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	// Static files & PWA routes
	staticDir := filepath.Join(".", "static")
	fileServer := http.FileServer(http.Dir(staticDir))

	r.Get("/", func(w http.ResponseWriter, r *http.Request) {
		telemetry.RecordVisit(r, r.URL.Query().Get("pwa") == "1")
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
	})
	r.Get("/index.html", func(w http.ResponseWriter, r *http.Request) {
		telemetry.RecordVisit(r, r.URL.Query().Get("pwa") == "1")
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		http.ServeFile(w, r, filepath.Join(staticDir, "index.html"))
	})
	r.Get("/manifest.json", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(staticDir, "manifest.json"))
	})
	r.Get("/sw.js", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Service-Worker-Allowed", "/")
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		http.ServeFile(w, r, filepath.Join(staticDir, "sw.js"))
	})
	r.Handle("/static/*", http.StripPrefix("/static/", fileServer))
	return r
}

func init() {
	_ = strconv.Itoa(0)
}

func renderWatcherPanelCard() string {
	st := watcher.GetScheduleStatus()
	rows := ""
	if len(st.DetectedDrifts) == 0 {
		rows = `<tr><td colspan="6" style="color:var(--muted); text-align:center;">Brak wykrytych rozbieżności tras lub nowych kierunków.</td></tr>`
	} else {
		for _, d := range st.DetectedDrifts {
			badge := `<span style="color:#f59e0b;font-weight:600;">Obserwowany</span>`
			if d.Promoted {
				badge = `<span style="color:#10b981;font-weight:600;">Promowany (Overlay)</span>`
			}
			rows += fmt.Sprintf(
				`<tr><td><strong>%s</strong></td><td>%s</td><td>%s</td><td>%s</td><td>%dx</td><td>%s</td></tr>`,
				html.EscapeString(d.LineID), html.EscapeString(d.DriftType), html.EscapeString(d.Direction), html.EscapeString(d.Horizon), d.Occurrences, badge,
			)
		}
	}

	return fmt.Sprintf(`
    <div class="panel-card" style="margin-top: 10px;">
      <div class="card-head">
        <h2>🧭 Monitor Rozkładu &amp; Look-ahead (D+3 / D+7)</h2>
        <span style="font-size: 0.74rem; color: var(--muted);">Katalog v%s (overlay: %d) • Live: %s • Look-ahead: %s</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Linia</th>
              <th>Typ</th>
              <th>Kierunek</th>
              <th>Horyzont</th>
              <th>Wystąpienia</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>%s</tbody>
        </table>
      </div>
    </div>`,
		st.CatalogVersion.Version,
		st.CatalogVersion.OverlayDirectionsCount,
		st.LastChecked,
		st.LastLookaheadChecked,
		rows,
	)
}
