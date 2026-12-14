package lines

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"kolej-pwa/internal/timesync"
	_ "modernc.org/sqlite"
)

const PromotionThreshold = 3

type CatalogVersion struct {
	Version                string `json:"version"`
	ETag                   string `json:"etag"`
	UpdatedAt              string `json:"updated_at"`
	BaseLinesCount         int    `json:"base_lines_count"`
	OverlayDirectionsCount int    `json:"overlay_directions_count"`
}

type OverlayDirection struct {
	LineID      string   `json:"line_id"`
	Direction   string   `json:"direction"`
	Operator    string   `json:"operator"`
	SampleFrom  string   `json:"sample_from"`
	Stations    []string `json:"stations"`
	Occurrences int      `json:"occurrences"`
	Promoted    bool     `json:"promoted"`
	Source      string   `json:"source"`
	FirstSeen   string   `json:"first_seen"`
	LastSeen    string   `json:"last_seen"`
}

type ScheduleDrift struct {
	LineID      string `json:"line_id"`
	Operator    string `json:"operator"`
	DriftType   string `json:"drift_type"`
	Direction   string `json:"direction"`
	Details     string `json:"details"`
	Horizon     string `json:"horizon"`
	Occurrences int    `json:"occurrences"`
	Promoted    bool   `json:"promoted"`
	FirstSeen   string `json:"first_seen"`
	LastSeen    string `json:"last_seen"`
}

var (
	overlayMu      sync.RWMutex
	overlayDB      *sql.DB
	overlayDBPath  = filepath.Join("data", "lines_overlay.db")
	cachedVersion  *CatalogVersion
	baseDataDigest string
)

func init() {
	_ = InitOverlayDB(overlayDBPath)
}

// InitOverlayDB initializes (or re-initializes) the SQLite overlay database.
func InitOverlayDB(dbPath string) error {
	overlayMu.Lock()
	defer overlayMu.Unlock()

	if overlayDB != nil {
		_ = overlayDB.Close()
		overlayDB = nil
	}

	overlayDBPath = dbPath
	if dir := filepath.Dir(dbPath); dir != "" && dir != "." {
		_ = os.MkdirAll(dir, 0755)
	}

	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		log.Printf("[lines] Failed to open overlay DB %s: %v", dbPath, err)
		return err
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	_, _ = db.Exec("PRAGMA cache_size = -1000; PRAGMA temp_store = MEMORY;")

	schema := `
	CREATE TABLE IF NOT EXISTS line_directions_overlay (
		line_id TEXT NOT NULL,
		direction_name TEXT NOT NULL,
		operator TEXT NOT NULL,
		sample_from TEXT NOT NULL DEFAULT '',
		stations_json TEXT NOT NULL DEFAULT '[]',
		occurrences INTEGER NOT NULL DEFAULT 1,
		promoted INTEGER NOT NULL DEFAULT 0,
		source TEXT NOT NULL DEFAULT 'live',
		first_seen TEXT NOT NULL,
		last_seen TEXT NOT NULL,
		PRIMARY KEY (line_id, direction_name)
	);
	CREATE TABLE IF NOT EXISTS schedule_drifts (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		line_id TEXT NOT NULL,
		operator TEXT NOT NULL,
		drift_type TEXT NOT NULL,
		direction TEXT NOT NULL DEFAULT '',
		details TEXT NOT NULL DEFAULT '',
		horizon TEXT NOT NULL DEFAULT 'live',
		occurrences INTEGER NOT NULL DEFAULT 1,
		promoted INTEGER NOT NULL DEFAULT 0,
		first_seen TEXT NOT NULL,
		last_seen TEXT NOT NULL,
		UNIQUE(line_id, drift_type, direction, horizon)
	);`

	if _, err := db.Exec(schema); err != nil {
		_ = db.Close()
		log.Printf("[lines] Failed to init overlay schema: %v", err)
		return err
	}

	overlayDB = db
	cachedVersion = nil
	return nil
}

// CloseOverlayDB closes the SQLite overlay database handle.
func CloseOverlayDB() {
	overlayMu.Lock()
	defer overlayMu.Unlock()
	if overlayDB != nil {
		_ = overlayDB.Close()
		overlayDB = nil
	}
}

func invalidateVersionCacheLocked() {
	cachedVersion = nil
}

// RecordObservedDirection records an observed line+direction pair and promotes it to the
// dynamic catalog overlay once occurrences reach PromotionThreshold.
// Returns (promotedNow bool, occurrences int).
func RecordObservedDirection(lineID, operator, direction, sampleFrom string, stations []string, source string) (bool, int) {
	lineID = strings.ToUpper(strings.TrimSpace(lineID))
	direction = strings.TrimSpace(direction)
	operator = strings.ToUpper(strings.TrimSpace(operator))
	if lineID == "" || direction == "" {
		return false, 0
	}

	stationsBytes, _ := json.Marshal(stations)
	stationsJSON := string(stationsBytes)
	if stations == nil {
		stationsJSON = "[]"
	}
	nowStr := timesync.GetWarsawNow().Format("2006-01-02 15:04:05")

	overlayMu.Lock()
	defer overlayMu.Unlock()

	if overlayDB == nil {
		return false, 0
	}

	var occ int
	var prevPromoted int
	var prevStations string
	err := overlayDB.QueryRow(
		`SELECT occurrences, promoted, stations_json FROM line_directions_overlay WHERE line_id = ? AND direction_name = ?`,
		lineID, direction,
	).Scan(&occ, &prevPromoted, &prevStations)

	if err == sql.ErrNoRows {
		promoted := 0
		if PromotionThreshold <= 1 {
			promoted = 1
		}
		_, err = overlayDB.Exec(
			`INSERT INTO line_directions_overlay (line_id, direction_name, operator, sample_from, stations_json, occurrences, promoted, source, first_seen, last_seen)
			 VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
			lineID, direction, operator, sampleFrom, stationsJSON, promoted, source, nowStr, nowStr,
		)
		if err != nil {
			return false, 0
		}
		if promoted == 1 {
			invalidateVersionCacheLocked()
			return true, 1
		}
		return false, 1
	} else if err != nil {
		return false, 0
	}

	occ++
	newPromoted := prevPromoted
	if occ >= PromotionThreshold {
		newPromoted = 1
	}

	finalStations := prevStations
	if len(stations) > 0 && (prevStations == "[]" || prevStations == "") {
		finalStations = stationsJSON
	}

	_, err = overlayDB.Exec(
		`UPDATE line_directions_overlay
		 SET occurrences = ?, promoted = ?, stations_json = ?, sample_from = CASE WHEN sample_from = '' THEN ? ELSE sample_from END, source = ?, last_seen = ?
		 WHERE line_id = ? AND direction_name = ?`,
		occ, newPromoted, finalStations, sampleFrom, source, nowStr, lineID, direction,
	)
	if err != nil {
		return false, occ
	}

	if newPromoted == 1 && prevPromoted == 0 {
		invalidateVersionCacheLocked()
		return true, occ
	}
	if newPromoted == 1 && finalStations != prevStations {
		invalidateVersionCacheLocked()
	}
	return false, occ
}

// RecordScheduleDrift upserts a detected schedule or route drift event.
func RecordScheduleDrift(lineID, operator, driftType, direction, details, horizon string, promoted bool) {
	lineID = strings.ToUpper(strings.TrimSpace(lineID))
	if lineID == "" {
		return
	}
	if horizon == "" {
		horizon = "live"
	}
	nowStr := timesync.GetWarsawNow().Format("2006-01-02 15:04:05")
	promInt := 0
	if promoted {
		promInt = 1
	}

	overlayMu.Lock()
	defer overlayMu.Unlock()

	if overlayDB == nil {
		return
	}

	_, _ = overlayDB.Exec(
		`INSERT INTO schedule_drifts (line_id, operator, drift_type, direction, details, horizon, occurrences, promoted, first_seen, last_seen)
		 VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
		 ON CONFLICT(line_id, drift_type, direction, horizon) DO UPDATE SET
			occurrences = schedule_drifts.occurrences + 1,
			details = excluded.details,
			promoted = MAX(schedule_drifts.promoted, excluded.promoted),
			last_seen = excluded.last_seen`,
		lineID, operator, driftType, direction, details, horizon, promInt, nowStr, nowStr,
	)
}

// GetPromotedOverlayDirections returns all promoted dynamic directions grouped by line ID.
func GetPromotedOverlayDirections() map[string][]OverlayDirection {
	overlayMu.RLock()
	defer overlayMu.RUnlock()

	res := make(map[string][]OverlayDirection)
	if overlayDB == nil {
		return res
	}

	rows, err := overlayDB.Query(
		`SELECT line_id, direction_name, operator, sample_from, stations_json, occurrences, promoted, source, first_seen, last_seen
		 FROM line_directions_overlay WHERE promoted = 1 ORDER BY line_id, direction_name`,
	)
	if err != nil {
		return res
	}
	defer rows.Close()

	for rows.Next() {
		var d OverlayDirection
		var stJSON string
		var prom int
		if err := rows.Scan(&d.LineID, &d.Direction, &d.Operator, &d.SampleFrom, &stJSON, &d.Occurrences, &prom, &d.Source, &d.FirstSeen, &d.LastSeen); err == nil {
			d.Promoted = prom == 1
			_ = json.Unmarshal([]byte(stJSON), &d.Stations)
			res[d.LineID] = append(res[d.LineID], d)
		}
	}
	return res
}

// GetRecentDrifts returns the most recent schedule drifts ordered by last_seen DESC.
func GetRecentDrifts(limit int) []ScheduleDrift {
	overlayMu.RLock()
	defer overlayMu.RUnlock()

	if limit <= 0 {
		limit = 25
	}
	var res []ScheduleDrift
	if overlayDB == nil {
		return res
	}

	rows, err := overlayDB.Query(
		`SELECT line_id, operator, drift_type, direction, details, horizon, occurrences, promoted, first_seen, last_seen
		 FROM schedule_drifts ORDER BY last_seen DESC LIMIT ?`,
		limit,
	)
	if err != nil {
		return res
	}
	defer rows.Close()

	for rows.Next() {
		var d ScheduleDrift
		var prom int
		if err := rows.Scan(&d.LineID, &d.Operator, &d.DriftType, &d.Direction, &d.Details, &d.Horizon, &d.Occurrences, &prom, &d.FirstSeen, &d.LastSeen); err == nil {
			d.Promoted = prom == 1
			res = append(res, d)
		}
	}
	return res
}

// GetCatalogVersion returns the deterministic version & ETag of the merged lines catalog.
func GetCatalogVersion() CatalogVersion {
	overlayMu.RLock()
	if cachedVersion != nil {
		v := *cachedVersion
		overlayMu.RUnlock()
		return v
	}
	overlayMu.RUnlock()

	linesMu.RLock()
	baseCount := len(allLines)
	if baseDataDigest == "" {
		b, _ := json.Marshal(allLines)
		sum := sha256.Sum256(b)
		baseDataDigest = hex.EncodeToString(sum[:8])
	}
	bDigest := baseDataDigest
	linesMu.RUnlock()

	promoted := GetPromotedOverlayDirections()
	overlayCount := 0
	for _, list := range promoted {
		overlayCount += len(list)
	}

	h := sha256.New()
	h.Write([]byte(bDigest))
	if overlayCount > 0 {
		pBytes, _ := json.Marshal(promoted)
		h.Write(pBytes)
	}
	verHash := hex.EncodeToString(h.Sum(nil)[:8])

	v := CatalogVersion{
		Version:                verHash,
		ETag:                   fmt.Sprintf(`"%s"`, verHash),
		UpdatedAt:              timesync.GetWarsawNow().Format("2006-01-02 15:04:05"),
		BaseLinesCount:         baseCount,
		OverlayDirectionsCount: overlayCount,
	}

	overlayMu.Lock()
	cachedVersion = &v
	overlayMu.Unlock()

	return v
}

// HasKnownDirection checks whether directionName matches any direction or station in the base catalog or promoted overlay.
func HasKnownDirection(lineID, directionName string) bool {
	normTarget := normalizeStationName(directionName)
	if normTarget == "" {
		return true
	}

	l, ok := GetLineByID(lineID)
	if !ok {
		return false
	}

	for _, d := range l.Directions {
		if normalizeStationName(d.Direction) == normTarget || normalizeStationName(d.To) == normTarget {
			return true
		}
		for _, st := range d.Stations {
			if normalizeStationName(st) == normTarget {
				return true
			}
		}
	}
	for _, ks := range l.KeyStations {
		if normalizeStationName(ks) == normTarget {
			return true
		}
	}
	return false
}

// HasKnownStationOnLine checks whether stationName is present in any direction of the line (base or overlay).
func HasKnownStationOnLine(lineID, stationName string) bool {
	normTarget := normalizeStationName(stationName)
	if normTarget == "" {
		return true
	}

	l, ok := GetLineByID(lineID)
	if !ok {
		return false
	}

	for _, d := range l.Directions {
		for _, st := range d.Stations {
			if normalizeStationName(st) == normTarget {
				return true
			}
		}
	}
	return false
}

func normalizeStationName(name string) string {
	s := strings.ToLower(strings.TrimSpace(name))
	s = strings.ReplaceAll(s, "w-wa ", "warszawa ")
	s = strings.ReplaceAll(s, "w-wa", "warszawa")
	return s
}

func sanitizeID(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else if r == ' ' || r == '-' {
			b.WriteRune('_')
		}
	}
	return b.String()
}
