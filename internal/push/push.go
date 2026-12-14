package push

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"kolej-pwa/internal/cache"
	"kolej-pwa/internal/connections"
	"kolej-pwa/internal/disruptions"
	"kolej-pwa/internal/lines"
	"kolej-pwa/internal/timesync"
	_ "modernc.org/sqlite"
)

type Keys struct {
	P256dh string `json:"p256dh"`
	Auth   string `json:"auth"`
}

type PushSubscription struct {
	Endpoint string `json:"endpoint"`
	Keys     Keys   `json:"keys"`
}

type StoredSubscription struct {
	Endpoint string   `json:"endpoint"`
	P256dh   string   `json:"p256dh"`
	Auth     string   `json:"auth"`
	Lines    []string `json:"lines"`
}

type SubscribePayload struct {
	Subscription PushSubscription `json:"subscription"`
	Lines        []string         `json:"lines"`
}

type UnsubscribePayload struct {
	Endpoint string `json:"endpoint"`
}

type TestPushPayload struct {
	Subscription PushSubscription `json:"subscription"`
	Title        string           `json:"title"`
	Body         string           `json:"body"`
}

// RouteWatch reprezentuje jednorazową sesję monitorowania opóźnień na trasie A -> B w zadanym oknie czasu.
type RouteWatch struct {
	ID          int64  `json:"id"`
	Endpoint    string `json:"endpoint"`
	P256dh      string `json:"p256dh,omitempty"`
	Auth        string `json:"auth,omitempty"`
	FromStation string `json:"from_station"`
	FromID      string `json:"from_id,omitempty"`
	ToStation   string `json:"to_station"`
	ToID        string `json:"to_id,omitempty"`
	WatchDate   string `json:"watch_date"` // YYYY-MM-DD
	StartTime   string `json:"start_time"` // HH:MM
	EndTime     string `json:"end_time"`   // HH:MM
	MinDelay    int    `json:"min_delay"`
	CreatedAt   string `json:"created_at,omitempty"`
}

type RouteWatchPayload struct {
	Subscription PushSubscription `json:"subscription"`
	FromStation  string           `json:"from_station"`
	FromID       string           `json:"from_id"`
	ToStation    string           `json:"to_station"`
	ToID         string           `json:"to_id"`
	WatchDate    string           `json:"watch_date"`
	StartTime    string           `json:"start_time"`
	EndTime      string           `json:"end_time"`
	MinDelay     int              `json:"min_delay"`
}

type DeleteRouteWatchPayload struct {
	ID       int64  `json:"id"`
	Endpoint string `json:"endpoint"`
}

var (
	dbMu            sync.Mutex
	db              *sql.DB
	vapidPublicKey  string
	vapidPrivateKey string

	AvailableLinesSelection = []string{
		"ALL", "S1", "S2", "S3", "S4", "S40",
		"R1", "RE1", "R2", "RE2", "R3", "RE3", "R6", "R60", "RE6",
		"R7", "RE7", "R8", "RE8", "R80", "RE80", "R81", "R82",
		"R9", "RE9", "R90", "RE90", "R91", "RE91", "R21", "RE21",
		"R31", "RE31", "R61", "RE61", "R62", "RL",
	}
)

func init() {
	initVapidKeys()
	initDB()
}

func initVapidKeys() {
	vapidPath := filepath.Join("data", "vapid.json")
	if b, err := os.ReadFile(vapidPath); err == nil {
		var d struct {
			PublicB64  string `json:"public_b64"`
			PrivatePem string `json:"private_pem"`
		}
		if json.Unmarshal(b, &d) == nil && d.PublicB64 != "" && d.PrivatePem != "" {
			vapidPublicKey = d.PublicB64
			vapidPrivateKey = d.PrivatePem
			return
		}
	}

	privKey, pubKey, err := webpush.GenerateVAPIDKeys()
	if err == nil {
		vapidPublicKey = pubKey
		vapidPrivateKey = privKey
		_ = os.MkdirAll("data", 0755)
		saveData, _ := json.MarshalIndent(map[string]string{
			"public_b64":  pubKey,
			"private_pem": privKey,
		}, "", "  ")
		_ = os.WriteFile(vapidPath, saveData, 0644)
	}
}

func initDB() {
	_ = os.MkdirAll("data", 0755)
	dbPath := filepath.Join("data", "push.db")
	var err error
	db, err = sql.Open("sqlite", dbPath)
	if err != nil {
		log.Printf("SQLite open note: %v", err)
		return
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	_, _ = db.Exec("PRAGMA cache_size = -1000; PRAGMA temp_store = MEMORY;")

	_, _ = db.Exec(`
		CREATE TABLE IF NOT EXISTS push_subscriptions (
			endpoint TEXT PRIMARY KEY,
			p256dh TEXT NOT NULL,
			auth TEXT NOT NULL,
			lines TEXT NOT NULL,
			updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS sent_alerts (
			alert_hash TEXT PRIMARY KEY,
			sent_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		);
		CREATE TABLE IF NOT EXISTS route_watches (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			endpoint TEXT NOT NULL,
			p256dh TEXT NOT NULL,
			auth TEXT NOT NULL,
			from_station TEXT NOT NULL,
			from_id TEXT DEFAULT '',
			to_station TEXT NOT NULL,
			to_id TEXT DEFAULT '',
			watch_date TEXT NOT NULL,
			start_time TEXT NOT NULL,
			end_time TEXT NOT NULL,
			min_delay INTEGER NOT NULL DEFAULT 5,
			created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
		);
	`)
}

func GetVapidPublicKey() string {
	return vapidPublicKey
}

func SaveSubscription(sub PushSubscription, linesList []string) bool {
	if sub.Endpoint == "" || sub.Keys.P256dh == "" || sub.Keys.Auth == "" {
		return false
	}

	linesJSON, _ := json.Marshal(linesList)

	dbMu.Lock()
	defer dbMu.Unlock()

	if db == nil {
		return false
	}

	_, err := db.Exec(`
		INSERT INTO push_subscriptions (endpoint, p256dh, auth, lines, updated_at)
		VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(endpoint) DO UPDATE SET
			p256dh=excluded.p256dh,
			auth=excluded.auth,
			lines=excluded.lines,
			updated_at=CURRENT_TIMESTAMP
	`, sub.Endpoint, sub.Keys.P256dh, sub.Keys.Auth, string(linesJSON))

	return err == nil
}

func RemoveSubscription(endpoint string) {
	if endpoint == "" || db == nil {
		return
	}
	dbMu.Lock()
	defer dbMu.Unlock()
	_, _ = db.Exec("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint)
}

func GetSubscriptions() []StoredSubscription {
	dbMu.Lock()
	defer dbMu.Unlock()

	if db == nil {
		return nil
	}

	rows, err := db.Query("SELECT endpoint, p256dh, auth, lines FROM push_subscriptions")
	if err != nil {
		return nil
	}
	defer rows.Close()

	var list []StoredSubscription
	for rows.Next() {
		var ep, p256, auth, linesRaw string
		if err := rows.Scan(&ep, &p256, &auth, &linesRaw); err == nil {
			var ln []string
			_ = json.Unmarshal([]byte(linesRaw), &ln)
			list = append(list, StoredSubscription{
				Endpoint: ep,
				P256dh:   p256,
				Auth:     auth,
				Lines:    ln,
			})
		}
	}
	return list
}

func isAlertSent(alertHash string) bool {
	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return false
	}
	var exists int
	err := db.QueryRow("SELECT 1 FROM sent_alerts WHERE alert_hash = ?", alertHash).Scan(&exists)
	return err == nil && exists == 1
}

func markAlertSent(alertHash string) {
	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return
	}
	_, _ = db.Exec("INSERT OR IGNORE INTO sent_alerts (alert_hash) VALUES (?)", alertHash)
}

func SendPushMessage(sub StoredSubscription, payload map[string]interface{}) bool {
	if vapidPrivateKey == "" || vapidPublicKey == "" {
		return false
	}

	b, _ := json.Marshal(payload)
	s := &webpush.Subscription{
		Endpoint: sub.Endpoint,
		Keys: webpush.Keys{
			P256dh: sub.P256dh,
			Auth:   sub.Auth,
		},
	}

	res, err := webpush.SendNotification(b, s, &webpush.Options{
		Subscriber:      "mailto:kolej-live@example.com",
		VAPIDPublicKey:  vapidPublicKey,
		VAPIDPrivateKey: vapidPrivateKey,
		TTL:             3600,
	})
	if err != nil {
		return false
	}
	defer res.Body.Close()
	if res.StatusCode == 404 || res.StatusCode == 410 {
		RemoveSubscription(sub.Endpoint)
		return false
	}
	return res.StatusCode >= 200 && res.StatusCode < 300
}

func StartPushNotificationWorker() {
	go func() {
		ticker := time.NewTicker(3 * time.Minute)
		for range ticker.C {
			checkAndSendAlerts()
		}
	}()
	go func() {
		time.Sleep(15 * time.Second)
		checkRouteWatches()
		ticker := time.NewTicker(90 * time.Second)
		for range ticker.C {
			checkRouteWatches()
		}
	}()
}

// parseWatchWindow wylicza dokładny zakres czasu (start, koniec) dla śledzenia w strefie czasu Warszawy.
// Jeśli end_time <= start_time (przejście przez północ), koniec przypada na dzień następny.
func parseWatchWindow(watchDate, startTimeStr, endTimeStr string, loc *time.Location) (time.Time, time.Time, error) {
	startT, err := time.ParseInLocation("2006-01-02 15:04", watchDate+" "+startTimeStr, loc)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("nieprawidłowa data lub godzina rozpoczęcia")
	}
	endT, err := time.ParseInLocation("2006-01-02 15:04", watchDate+" "+endTimeStr, loc)
	if err != nil {
		return time.Time{}, time.Time{}, fmt.Errorf("nieprawidłowa godzina zakończenia")
	}
	if !endT.After(startT) {
		endT = endT.Add(24 * time.Hour)
	}
	return startT, endT, nil
}

// CleanupExpiredRouteWatches automatycznie usuwa zakończone śledzenia tras oraz stare wpisy sent_alerts.
func CleanupExpiredRouteWatches(now time.Time) int {
	dbMu.Lock()
	defer dbMu.Unlock()

	if db == nil {
		return 0
	}

	rows, err := db.Query("SELECT id, watch_date, start_time, end_time FROM route_watches")
	if err != nil {
		return 0
	}
	var expiredIDs []int64
	for rows.Next() {
		var id int64
		var wDate, sTime, eTime string
		if err := rows.Scan(&id, &wDate, &sTime, &eTime); err == nil {
			_, endT, pErr := parseWatchWindow(wDate, sTime, eTime, now.Location())
			if pErr != nil || !now.Before(endT) {
				expiredIDs = append(expiredIDs, id)
			}
		}
	}
	rows.Close()

	for _, id := range expiredIDs {
		_, _ = db.Exec("DELETE FROM route_watches WHERE id = ?", id)
	}
	_, _ = db.Exec("DELETE FROM sent_alerts WHERE sent_at < datetime('now', '-2 days')")
	return len(expiredIDs)
}

// SaveRouteWatch zapisuje nową jednorazową sesję monitorowania trasy A -> B.
func SaveRouteWatch(p RouteWatchPayload) (RouteWatch, error) {
	if p.Subscription.Endpoint == "" || p.Subscription.Keys.P256dh == "" || p.Subscription.Keys.Auth == "" {
		return RouteWatch{}, fmt.Errorf("brak aktywnej subskrypcji powiadomień Push")
	}
	from := strings.TrimSpace(p.FromStation)
	to := strings.TrimSpace(p.ToStation)
	if from == "" || to == "" {
		return RouteWatch{}, fmt.Errorf("podaj stację początkową i docelową")
	}
	if strings.EqualFold(from, to) {
		return RouteWatch{}, fmt.Errorf("stacja początkowa i docelowa muszą być różne")
	}

	now := timesync.GetWarsawNow()
	wDate := strings.TrimSpace(p.WatchDate)
	sTime := strings.TrimSpace(p.StartTime)
	eTime := strings.TrimSpace(p.EndTime)

	startT, endT, err := parseWatchWindow(wDate, sTime, eTime, now.Location())
	if err != nil {
		return RouteWatch{}, err
	}
	if !endT.After(now.Add(-1 * time.Minute)) {
		return RouteWatch{}, fmt.Errorf("wybrany przedział czasowy już minął")
	}
	if endT.Sub(startT) > 18*time.Hour {
		return RouteWatch{}, fmt.Errorf("jednorazowe śledzenie może obejmować maksymalnie 18 godzin")
	}

	minDelay := p.MinDelay
	if minDelay < 1 {
		minDelay = 1
	}

	CleanupExpiredRouteWatches(now)

	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return RouteWatch{}, fmt.Errorf("baza powiadomień jest niedostępna")
	}

	var count int
	_ = db.QueryRow("SELECT COUNT(*) FROM route_watches WHERE endpoint = ?", p.Subscription.Endpoint).Scan(&count)
	if count >= 10 {
		return RouteWatch{}, fmt.Errorf("osiągnięto limit 10 aktywnych śledzeń dla tego urządzenia")
	}

	res, err := db.Exec(`
		INSERT INTO route_watches (endpoint, p256dh, auth, from_station, from_id, to_station, to_id, watch_date, start_time, end_time, min_delay)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, p.Subscription.Endpoint, p.Subscription.Keys.P256dh, p.Subscription.Keys.Auth,
		from, strings.TrimSpace(p.FromID), to, strings.TrimSpace(p.ToID), wDate, sTime, eTime, minDelay)
	if err != nil {
		return RouteWatch{}, fmt.Errorf("błąd zapisu w bazie danych")
	}

	id, _ := res.LastInsertId()
	return RouteWatch{
		ID:          id,
		Endpoint:    p.Subscription.Endpoint,
		FromStation: from,
		FromID:      strings.TrimSpace(p.FromID),
		ToStation:   to,
		ToID:        strings.TrimSpace(p.ToID),
		WatchDate:   wDate,
		StartTime:   sTime,
		EndTime:     eTime,
		MinDelay:    minDelay,
	}, nil
}

// GetRouteWatchesByEndpoint zwraca wszystkie aktywne (niewygasłe) śledzenia dla wskazanego urządzenia.
func GetRouteWatchesByEndpoint(endpoint string) []RouteWatch {
	if strings.TrimSpace(endpoint) == "" {
		return []RouteWatch{}
	}
	now := timesync.GetWarsawNow()
	CleanupExpiredRouteWatches(now)

	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return []RouteWatch{}
	}

	rows, err := db.Query(`
		SELECT id, endpoint, from_station, from_id, to_station, to_id, watch_date, start_time, end_time, min_delay, created_at
		FROM route_watches
		WHERE endpoint = ?
		ORDER BY watch_date ASC, start_time ASC
	`, endpoint)
	if err != nil {
		return []RouteWatch{}
	}
	defer rows.Close()

	list := make([]RouteWatch, 0)
	for rows.Next() {
		var w RouteWatch
		if err := rows.Scan(&w.ID, &w.Endpoint, &w.FromStation, &w.FromID, &w.ToStation, &w.ToID,
			&w.WatchDate, &w.StartTime, &w.EndTime, &w.MinDelay, &w.CreatedAt); err == nil {
			list = append(list, w)
		}
	}
	return list
}

// DeleteRouteWatch usuwa wybrane śledzenie użytkownika przed czasem.
func DeleteRouteWatch(id int64, endpoint string) bool {
	if id <= 0 || strings.TrimSpace(endpoint) == "" {
		return false
	}
	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return false
	}
	res, err := db.Exec("DELETE FROM route_watches WHERE id = ? AND endpoint = ?", id, endpoint)
	if err != nil {
		return false
	}
	aff, _ := res.RowsAffected()
	return aff > 0
}

func getAllActiveRouteWatches() []RouteWatch {
	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return nil
	}
	rows, err := db.Query(`
		SELECT id, endpoint, p256dh, auth, from_station, from_id, to_station, to_id, watch_date, start_time, end_time, min_delay
		FROM route_watches
	`)
	if err != nil {
		return nil
	}
	defer rows.Close()

	var list []RouteWatch
	for rows.Next() {
		var w RouteWatch
		if err := rows.Scan(&w.ID, &w.Endpoint, &w.P256dh, &w.Auth, &w.FromStation, &w.FromID, &w.ToStation, &w.ToID,
			&w.WatchDate, &w.StartTime, &w.EndTime, &w.MinDelay); err == nil {
			list = append(list, w)
		}
	}
	return list
}

func checkRouteWatches() {
	now := timesync.GetWarsawNow()
	CleanupExpiredRouteWatches(now)

	watches := getAllActiveRouteWatches()
	if len(watches) == 0 {
		return
	}

	type routeGroupKey struct {
		from      string
		to        string
		watchDate string
		startTime string
	}

	activeByRoute := make(map[routeGroupKey][]RouteWatch)
	for _, w := range watches {
		startT, endT, err := parseWatchWindow(w.WatchDate, w.StartTime, w.EndTime, now.Location())
		if err != nil {
			continue
		}
		// Rozpocznij sprawdzanie 15 minut przed oknem, aż do zakończenia okna
		if !now.Before(startT.Add(-15*time.Minute)) && now.Before(endT) {
			key := routeGroupKey{
				from:      strings.ToLower(w.FromStation),
				to:        strings.ToLower(w.ToStation),
				watchDate: w.WatchDate,
				startTime: w.StartTime,
			}
			activeByRoute[key] = append(activeByRoute[key], w)
		}
	}

	if len(activeByRoute) == 0 {
		return
	}

	for _, groupWatches := range activeByRoute {
		sample := groupWatches[0]
		startT, _, err := parseWatchWindow(sample.WatchDate, sample.StartTime, sample.EndTime, now.Location())
		if err != nil {
			continue
		}

		// Jeśli okno już trwa i przesunęło się >20 min od startTime, pytaj o aktualną godzinę, by widzieć dalsze kursy
		queryT := startT
		if now.After(startT.Add(15 * time.Minute)) {
			queryT = now
		}
		bilkomTime := queryT.Format("15:04")
		bilkomDate := queryT.Format("020120061504")

		cacheKey := fmt.Sprintf("rw_conn:%s:%s:%s:%s", strings.ToLower(sample.FromStation), strings.ToLower(sample.ToStation), bilkomTime, bilkomDate[:8])
		var conns []connections.Connection
		if cached, ok := cache.DefaultCache.Get(cacheKey); ok {
			if casted, ok := cached.([]connections.Connection); ok {
				conns = casted
			}
		}
		if len(conns) == 0 {
			fetched, fErr := connections.FetchConnections(sample.FromStation, sample.FromID, sample.ToStation, sample.ToID, bilkomTime, bilkomDate, false)
			if fErr == nil && len(fetched) > 0 {
				conns = fetched
				cache.DefaultCache.Set(cacheKey, conns, 60*time.Second)
			}
		}

		if len(conns) == 0 {
			continue
		}

		for _, w := range groupWatches {
			wStart, wEnd, wErr := parseWatchWindow(w.WatchDate, w.StartTime, w.EndTime, now.Location())
			if wErr != nil {
				continue
			}

			for _, conn := range conns {
				// Dopasuj godzinę odjazdu połączenia do okna [wStart, wEnd]
				depT, dErr := time.ParseInLocation("2006-01-02 15:04", w.WatchDate+" "+conn.DepartureTime, now.Location())
				if dErr != nil {
					continue
				}
				if wEnd.Day() != wStart.Day() && depT.Before(wStart.Add(-2*time.Hour)) {
					depT = depT.Add(24 * time.Hour)
				}
				if depT.Before(wStart) || depT.After(wEnd) {
					continue
				}

				delayMin := conn.DelayMinutes
				if delayMin <= 0 && conn.IsLate {
					delayMin = 1
				}
				if delayMin < w.MinDelay {
					continue
				}

				// Kubełek histerezy (próg początkowy + kolejne skoki co 5 min)
				bucket := 1
				if delayMin >= 5 {
					bucket = (delayMin / 5) * 5
				}

				trainIdent := conn.TrainNumber
				if trainIdent == "" {
					trainIdent = conn.Line
				}
				rawHash := fmt.Sprintf("rw_%d_%s_%s_%s_%s_%d", w.ID, w.WatchDate, trainIdent, conn.DepartureTime, w.Endpoint, bucket)
				h := sha256.Sum256([]byte(rawHash))
				alertHash := hex.EncodeToString(h[:])

				if isAlertSent(alertHash) {
					continue
				}

				lineLabel := conn.Line
				if lineLabel == "" {
					lineLabel = conn.Operator
				}
				title := fmt.Sprintf("Opóźnienie +%d min: %s (%s)", delayMin, lineLabel, conn.DepartureTime)
				if conn.TrainNumber != "" {
					title = fmt.Sprintf("Opóźnienie +%d min: %s %s (%s)", delayMin, lineLabel, conn.TrainNumber, conn.DepartureTime)
				}

				var details []string
				details = append(details, fmt.Sprintf("%s ➔ %s", w.FromStation, w.ToStation))
				if conn.EstimatedDepartureTime != "" && conn.EstimatedDepartureTime != conn.DepartureTime {
					details = append(details, fmt.Sprintf("Nowy odjazd: %s", conn.EstimatedDepartureTime))
				}
				if conn.DeparturePlatform != nil && *conn.DeparturePlatform != "" {
					details = append(details, *conn.DeparturePlatform)
				}
				if conn.IsTransfer && conn.TransferStation != nil && *conn.TransferStation != "" {
					details = append(details, fmt.Sprintf("Przesiadka: %s", *conn.TransferStation))
				}
				body := strings.Join(details, " • ")

				targetURL := fmt.Sprintf("/?view=route&from=%s&to=%s", url.QueryEscape(w.FromStation), url.QueryEscape(w.ToStation))
				sent := SendPushMessage(StoredSubscription{
					Endpoint: w.Endpoint,
					P256dh:   w.P256dh,
					Auth:     w.Auth,
				}, map[string]interface{}{
					"title": title,
					"body":  body,
					"tag":   fmt.Sprintf("rw-%s-%s", trainIdent, conn.DepartureTime),
					"url":   targetURL,
					"data": map[string]interface{}{
						"url": targetURL,
					},
				})
				if sent {
					markAlertSent(alertHash)
				}
			}
		}
	}
}

func checkAndSendAlerts() {
	allDisruptions := disruptions.GetAllDisruptions()
	if len(allDisruptions) == 0 {
		return
	}

	subs := GetSubscriptions()
	if len(subs) == 0 {
		return
	}

	for _, d := range allDisruptions {
		rawHash := fmt.Sprintf("%s_%s_%s", d.Title, d.Source, d.Published)
		h := sha256.Sum256([]byte(rawHash))
		alertHash := hex.EncodeToString(h[:])

		if isAlertSent(alertHash) {
			continue
		}

		// Send to matched subscribers
		for _, s := range subs {
			isMatch := false
			for _, subLine := range s.Lines {
				if subLine == "ALL" {
					isMatch = true
					break
				}
				if lines.MatchesLine(subLine, d.Lines, d.Title, d.Description) {
					isMatch = true
					break
				}
			}

			if isMatch {
				SendPushMessage(s, map[string]interface{}{
					"title": fmt.Sprintf("⚠️ %s: %s", d.Source, d.Title),
					"body":  d.Description,
					"data": map[string]interface{}{
						"url": "/",
					},
				})
			}
		}

		markAlertSent(alertHash)
	}
}
