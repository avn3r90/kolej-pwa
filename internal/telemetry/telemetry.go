package telemetry

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"kolej-pwa/internal/geofilter"

	_ "modernc.org/sqlite"
)

type GeoInfo struct {
	Country string `json:"country"`
	City    string `json:"city"`
	ISP     string `json:"isp"`
}

type CountItem struct {
	Name  string `json:"name"`
	Count int    `json:"count"`
}

type EventItem struct {
	ID        int64  `json:"id"`
	Timestamp string `json:"timestamp"`
	Type      string `json:"type"` // "Wizyta", "Stacja", "Trasa", "Linia"
	Query     string `json:"query"`
	Details   string `json:"details"`
	City      string `json:"city"`
	Country   string `json:"country"`
	Device    string `json:"device"`
	IPMasked  string `json:"ip_masked"`
}

type DashboardStats struct {
	VisitsToday         int         `json:"visits_today"`
	VisitsWeek          int         `json:"visits_week"`
	VisitsTotal         int         `json:"visits_total"`
	UniqueVisitorsToday int         `json:"unique_today"`
	UniqueVisitorsTotal int         `json:"unique_total"`
	SearchesToday       int         `json:"searches_today"`
	SearchesTotal       int         `json:"searches_total"`
	TopStations         []CountItem `json:"top_stations"`
	TopRoutes           []CountItem `json:"top_routes"`
	TopCities           []CountItem `json:"top_cities"`
	DeviceStats         []CountItem `json:"device_stats"`
	RecentEvents        []EventItem `json:"recent_events"`
	DBSizeKB            int64       `json:"db_size_kb"`
}

var (
	dbMu        sync.Mutex
	db          *sql.DB
	geoCache    sync.Map // ipPrefix -> GeoInfo
	httpClient  = &http.Client{Timeout: 2 * time.Second}
	secretSalt  = fmt.Sprintf("kolej-live-%d", time.Now().UnixNano())
)

func init() {
	initDB()
}

func initDB() {
	_ = os.MkdirAll("data", 0755)
	dbPath := filepath.Join("data", "telemetry.db")
	var err error
	db, err = sql.Open("sqlite", dbPath)
	if err != nil {
		log.Printf("Telemetry SQLite open note: %v", err)
		return
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	// Optimize SQLite for low-RAM concurrent reads/writes
	_, _ = db.Exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -1000; PRAGMA temp_store = MEMORY;")

	_, err = db.Exec(`
		CREATE TABLE IF NOT EXISTS telemetry_visits (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
			ip_masked TEXT NOT NULL,
			ip_hash TEXT NOT NULL,
			country TEXT DEFAULT '',
			city TEXT DEFAULT '',
			isp TEXT DEFAULT '',
			user_agent TEXT DEFAULT '',
			device_type TEXT DEFAULT 'Desktop',
			is_pwa INTEGER DEFAULT 0
		);

		CREATE TABLE IF NOT EXISTS telemetry_events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
			event_type TEXT NOT NULL,
			query TEXT NOT NULL,
			details TEXT DEFAULT '',
			ip_masked TEXT DEFAULT '',
			city TEXT DEFAULT ''
		);

		CREATE INDEX IF NOT EXISTS idx_visits_ts ON telemetry_visits(timestamp);
		CREATE INDEX IF NOT EXISTS idx_visits_ip_hash ON telemetry_visits(ip_hash);
		CREATE INDEX IF NOT EXISTS idx_events_ts ON telemetry_events(timestamp);
		CREATE INDEX IF NOT EXISTS idx_events_type ON telemetry_events(event_type);
	`)
	if err != nil {
		log.Printf("Telemetry DB table init error: %v", err)
	}
}

// GetClientIP resolves the actual public IP considering reverse proxies (Cloudflare, Caddy, Nginx).
func GetClientIP(r *http.Request) string {
	if cf := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cf != "" {
		return cf
	}
	if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
		parts := strings.Split(xff, ",")
		if len(parts) > 0 && strings.TrimSpace(parts[0]) != "" {
			return strings.TrimSpace(parts[0])
		}
	}
	if xrip := strings.TrimSpace(r.Header.Get("X-Real-IP")); xrip != "" {
		return xrip
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	return r.RemoteAddr
}

// MaskIP strips the last octet (or IPv6 tail) to ensure privacy.
func MaskIP(rawIP string) string {
	parsed := net.ParseIP(rawIP)
	if parsed == nil {
		return "xxx.xxx.xxx.xxx"
	}
	if ipv4 := parsed.To4(); ipv4 != nil {
		return fmt.Sprintf("%d.%d.%d.xxx", ipv4[0], ipv4[1], ipv4[2])
	}
	// IPv6: keep first 3 segments
	parts := strings.Split(parsed.String(), ":")
	if len(parts) > 3 {
		return strings.Join(parts[:3], ":") + "::xxx"
	}
	return "ipv6::xxx"
}

// HashIP creates a one-way anonymized fingerprint for unique daily visitors.
func HashIP(rawIP string) string {
	h := sha256.Sum256([]byte(rawIP + "kolej-salt"))
	return hex.EncodeToString(h[:12])
}

// DetectDevice categorizes the client user agent.
func DetectDevice(ua string) string {
	uaLower := strings.ToLower(ua)
	if strings.Contains(uaLower, "ipad") || (strings.Contains(uaLower, "android") && !strings.Contains(uaLower, "mobile")) {
		return "Tablet"
	}
	if strings.Contains(uaLower, "mobile") || strings.Contains(uaLower, "iphone") || strings.Contains(uaLower, "android") {
		return "Smartfon"
	}
	return "Komputer"
}

// ResolveGeo resolves country and city asynchronously or via proxy headers.
func ResolveGeo(r *http.Request, rawIP string) GeoInfo {
	// 1. Direct proxy headers (e.g. Cloudflare)
	cCity := strings.TrimSpace(r.Header.Get("CF-IPCity"))
	cCountry := strings.TrimSpace(r.Header.Get("CF-IPCountry"))
	if cCity != "" || cCountry != "" {
		if cCountry == "" {
			cCountry = "PL"
		}
		if cCity == "" {
			cCity = "Polska"
		}
		return GeoInfo{Country: cCountry, City: cCity, ISP: "Cloudflare"}
	}

	// 2. Local network check
	parsed := net.ParseIP(rawIP)
	if parsed == nil || parsed.IsLoopback() || parsed.IsPrivate() || rawIP == "127.0.0.1" || rawIP == "::1" {
		return GeoInfo{Country: "Lokalna sieć", City: "LAN / Localhost", ISP: "Sieć lokalna"}
	}

	// 3. Cache check
	masked := MaskIP(rawIP)
	if val, ok := geoCache.Load(masked); ok {
		if gi, ok := val.(GeoInfo); ok {
			return gi
		}
	}

	// Default placeholder while background lookup proceeds
	geo := GeoInfo{Country: "Polska", City: "Mazowieckie", ISP: "Internet"}
	if iso, cName, err := geofilter.LookupCountry(rawIP); err == nil && iso != "" && iso != "UNKNOWN" && iso != "LAN" {
		geo.Country = cName
	}
	geoCache.Store(masked, geo)

	// 4. Background non-blocking IP resolution
	go func(targetIP, maskedKey string) {
		reqURL := fmt.Sprintf("http://ip-api.com/json/%s?fields=status,country,city,isp", targetIP)
		resp, err := httpClient.Get(reqURL)
		if err != nil || resp.StatusCode != http.StatusOK {
			return
		}
		defer resp.Body.Close()

		var res struct {
			Status  string `json:"status"`
			Country string `json:"country"`
			City    string `json:"city"`
			ISP     string `json:"isp"`
		}
		if err := json.NewDecoder(resp.Body).Decode(&res); err == nil && res.Status == "success" {
			fetched := GeoInfo{
				Country: res.Country,
				City:    res.City,
				ISP:     res.ISP,
			}
			geoCache.Store(maskedKey, fetched)

			// Update the most recent visit with resolved geo info
			dbMu.Lock()
			if db != nil {
				_, _ = db.Exec(`
					UPDATE telemetry_visits 
					SET country = ?, city = ?, isp = ? 
					WHERE ip_masked = ? AND city IN ('', 'Mazowieckie')
				`, fetched.Country, fetched.City, fetched.ISP, maskedKey)

				_, _ = db.Exec(`
					UPDATE telemetry_events 
					SET city = ? 
					WHERE ip_masked = ? AND city IN ('', 'Mazowieckie')
				`, fetched.City, maskedKey)
			}
			dbMu.Unlock()
		}
	}(rawIP, masked)

	return geo
}

// RecordVisit logs an incoming page request.
func RecordVisit(r *http.Request, isPWA bool) {
	if db == nil {
		return
	}
	rawIP := GetClientIP(r)
	masked := MaskIP(rawIP)
	ipHash := HashIP(rawIP)
	ua := r.UserAgent()
	dev := DetectDevice(ua)
	geo := ResolveGeo(r, rawIP)

	pwaFlag := 0
	if isPWA {
		pwaFlag = 1
	}

	go func() {
		dbMu.Lock()
		defer dbMu.Unlock()
		if db == nil {
			return
		}
		_, _ = db.Exec(`
			INSERT INTO telemetry_visits (timestamp, ip_masked, ip_hash, country, city, isp, user_agent, device_type, is_pwa)
			VALUES (CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, ?)
		`, masked, ipHash, geo.Country, geo.City, geo.ISP, ua, dev, pwaFlag)
	}()
}

// RecordEvent logs an application interaction (station departure check, connection search, line view).
func RecordEvent(r *http.Request, eventType, query, details string) {
	if db == nil || strings.TrimSpace(query) == "" {
		return
	}
	rawIP := GetClientIP(r)
	masked := MaskIP(rawIP)
	geo := ResolveGeo(r, rawIP)

	go func() {
		dbMu.Lock()
		defer dbMu.Unlock()
		if db == nil {
			return
		}
		_, _ = db.Exec(`
			INSERT INTO telemetry_events (timestamp, event_type, query, details, ip_masked, city)
			VALUES (CURRENT_TIMESTAMP, ?, ?, ?, ?, ?)
		`, eventType, query, details, masked, geo.City)
	}()
}

// GetStats returns aggregated telemetry metrics for the admin panel.
func GetStats() (*DashboardStats, error) {
	dbMu.Lock()
	defer dbMu.Unlock()

	stats := &DashboardStats{
		TopStations:  []CountItem{},
		TopRoutes:    []CountItem{},
		TopCities:    []CountItem{},
		DeviceStats:  []CountItem{},
		RecentEvents: []EventItem{},
	}

	if db == nil {
		return stats, fmt.Errorf("database not initialized")
	}

	// 1. Visit counters
	_ = db.QueryRow("SELECT COUNT(*) FROM telemetry_visits WHERE timestamp >= date('now', 'start of day')").Scan(&stats.VisitsToday)
	_ = db.QueryRow("SELECT COUNT(*) FROM telemetry_visits WHERE timestamp >= date('now', '-7 days')").Scan(&stats.VisitsWeek)
	_ = db.QueryRow("SELECT COUNT(*) FROM telemetry_visits").Scan(&stats.VisitsTotal)

	// 2. Unique visitors (by IP hash)
	_ = db.QueryRow("SELECT COUNT(DISTINCT ip_hash) FROM telemetry_visits WHERE timestamp >= date('now', 'start of day')").Scan(&stats.UniqueVisitorsToday)
	_ = db.QueryRow("SELECT COUNT(DISTINCT ip_hash) FROM telemetry_visits").Scan(&stats.UniqueVisitorsTotal)

	// 3. Searches counters
	_ = db.QueryRow("SELECT COUNT(*) FROM telemetry_events WHERE timestamp >= date('now', 'start of day')").Scan(&stats.SearchesToday)
	_ = db.QueryRow("SELECT COUNT(*) FROM telemetry_events").Scan(&stats.SearchesTotal)

	// 4. Top 10 Searched Stations
	rows, err := db.Query(`
		SELECT query, COUNT(*) as cnt 
		FROM telemetry_events 
		WHERE event_type = 'stacja' 
		GROUP BY query 
		ORDER BY cnt DESC 
		LIMIT 10
	`)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var item CountItem
			if err := rows.Scan(&item.Name, &item.Count); err == nil {
				stats.TopStations = append(stats.TopStations, item)
			}
		}
	}

	// 5. Top 10 Searched Routes (A ➔ B)
	rowsR, err := db.Query(`
		SELECT query, COUNT(*) as cnt 
		FROM telemetry_events 
		WHERE event_type = 'trasa' 
		GROUP BY query 
		ORDER BY cnt DESC 
		LIMIT 10
	`)
	if err == nil {
		defer rowsR.Close()
		for rowsR.Next() {
			var item CountItem
			if err := rowsR.Scan(&item.Name, &item.Count); err == nil {
				stats.TopRoutes = append(stats.TopRoutes, item)
			}
		}
	}

	// 6. Top Cities
	rowsC, err := db.Query(`
		SELECT city, COUNT(*) as cnt 
		FROM telemetry_visits 
		WHERE city != '' AND city != 'LAN / Localhost' 
		GROUP BY city 
		ORDER BY cnt DESC 
		LIMIT 10
	`)
	if err == nil {
		defer rowsC.Close()
		for rowsC.Next() {
			var item CountItem
			if err := rowsC.Scan(&item.Name, &item.Count); err == nil {
				stats.TopCities = append(stats.TopCities, item)
			}
		}
	}

	// 7. Device stats
	rowsD, err := db.Query(`
		SELECT device_type, COUNT(*) as cnt 
		FROM telemetry_visits 
		GROUP BY device_type 
		ORDER BY cnt DESC
	`)
	if err == nil {
		defer rowsD.Close()
		for rowsD.Next() {
			var item CountItem
			if err := rowsD.Scan(&item.Name, &item.Count); err == nil {
				stats.DeviceStats = append(stats.DeviceStats, item)
			}
		}
	}

	// 8. Recent Activity Feed (merged events and visits, limit 50)
	rowsE, err := db.Query(`
		SELECT id, strftime('%Y-%m-%d %H:%M:%S', timestamp), event_type, query, details, ip_masked, city, '' as country, '' as device 
		FROM telemetry_events 
		ORDER BY id DESC 
		LIMIT 50
	`)
	if err == nil {
		defer rowsE.Close()
		for rowsE.Next() {
			var item EventItem
			if err := rowsE.Scan(&item.ID, &item.Timestamp, &item.Type, &item.Query, &item.Details, &item.IPMasked, &item.City, &item.Country, &item.Device); err == nil {
				switch item.Type {
				case "stacja":
					item.Type = "Rozkład stacji"
				case "trasa":
					item.Type = "Wyszukanie trasy"
				case "linia":
					item.Type = "Przegląd linii"
				}
				stats.RecentEvents = append(stats.RecentEvents, item)
			}
		}
	}

	// 9. DB size in KB
	dbPath := filepath.Join("data", "telemetry.db")
	if fi, err := os.Stat(dbPath); err == nil {
		stats.DBSizeKB = fi.Size() / 1024
	}

	return stats, nil
}

// CleanOldData deletes visits and events older than N days.
func CleanOldData(days int) (int64, error) {
	dbMu.Lock()
	defer dbMu.Unlock()
	if db == nil {
		return 0, fmt.Errorf("database not initialized")
	}
	cutoff := fmt.Sprintf("-%d days", days)
	res1, _ := db.Exec("DELETE FROM telemetry_visits WHERE timestamp < date('now', ?)", cutoff)
	res2, _ := db.Exec("DELETE FROM telemetry_events WHERE timestamp < date('now', ?)", cutoff)
	var total int64
	if res1 != nil {
		n1, _ := res1.RowsAffected()
		total += n1
	}
	if res2 != nil {
		n2, _ := res2.RowsAffected()
		total += n2
	}
	_, _ = db.Exec("VACUUM;")
	return total, nil
}

// GetConfiguredPassword retrieves the admin panel password.
func GetConfiguredPassword() string {
	pass := strings.TrimSpace(os.Getenv("TELEMETRY_PASSWORD"))
	if pass == "" {
		pass = strings.TrimSpace(os.Getenv("PANEL_PASSWORD"))
	}
	if pass == "" {
		pass = "kolej2026"
	}
	return pass
}

// CheckPassword verifies whether the supplied password matches configuration.
func CheckPassword(input string) bool {
	return input == GetConfiguredPassword()
}

// GenerateSessionToken creates a cryptographically signed session token.
func GenerateSessionToken() string {
	pass := GetConfiguredPassword()
	h := sha256.Sum256([]byte(pass + secretSalt + "admin-auth"))
	return hex.EncodeToString(h[:])
}

// ValidateSessionToken verifies whether the cookie token is valid.
func ValidateSessionToken(token string) bool {
	expected := GenerateSessionToken()
	return token != "" && token == expected
}
