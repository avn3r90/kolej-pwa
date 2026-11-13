package push

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"kolej-pwa/internal/disruptions"
	"kolej-pwa/internal/lines"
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
