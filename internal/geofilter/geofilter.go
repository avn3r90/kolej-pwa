package geofilter

import (
	"fmt"
	"html"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/oschwald/geoip2-golang"
)

var (
	dbMu             sync.RWMutex
	db               *geoip2.Reader
	enabled          bool
	allowedCountries = map[string]bool{"PL": true}
)

// Init initializes the GeoIP database and configuration from environment.
func Init(customPath ...string) error {
	dbMu.Lock()
	defer dbMu.Unlock()

	// Check enabled flag (default: true if set to true/1/yes, or if unset check .env)
	envVal := strings.ToLower(strings.TrimSpace(os.Getenv("GEO_FILTER_ENABLED")))
	if envVal == "true" || envVal == "1" || envVal == "yes" {
		enabled = true
	} else if envVal == "false" || envVal == "0" || envVal == "no" {
		enabled = false
	} else {
		// Default to true if not specified
		enabled = true
	}

	// Parse allowed countries
	allowedStr := strings.TrimSpace(os.Getenv("GEO_ALLOWED_COUNTRIES"))
	if allowedStr == "" {
		allowedStr = "PL"
	}
	allowedCountries = make(map[string]bool)
	for _, c := range strings.Split(allowedStr, ",") {
		clean := strings.ToUpper(strings.TrimSpace(c))
		if clean != "" {
			allowedCountries[clean] = true
		}
	}

	// Find mmdb database file
	candidatePaths := []string{}
	if len(customPath) > 0 && customPath[0] != "" {
		candidatePaths = append(candidatePaths, customPath[0])
	}
	if envPath := os.Getenv("GEO_DATABASE_PATH"); envPath != "" {
		candidatePaths = append(candidatePaths, envPath)
	}
	candidatePaths = append(candidatePaths,
		filepath.Join("data", "GeoLite2-Country.mmdb"),
		filepath.Join("..", "data", "GeoLite2-Country.mmdb"),
		filepath.Join("..", "..", "data", "GeoLite2-Country.mmdb"),
		"GeoLite2-Country.mmdb",
	)

	var foundPath string
	for _, p := range candidatePaths {
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
			foundPath = p
			break
		}
	}

	if foundPath == "" {
		log.Printf("[geofilter] Warning: GeoLite2-Country.mmdb not found. Geofiltering will run in permissive mode.")
		return nil
	}

	reader, err := geoip2.Open(foundPath)
	if err != nil {
		log.Printf("[geofilter] Error opening mmdb database at %s: %v", foundPath, err)
		return err
	}

	if db != nil {
		_ = db.Close()
	}
	db = reader
	log.Printf("[geofilter] Initialized using %s (enabled=%v, allowed=%s)", foundPath, enabled, allowedStr)
	return nil
}

// Close closes the GeoIP database.
func Close() {
	dbMu.Lock()
	defer dbMu.Unlock()
	if db != nil {
		_ = db.Close()
		db = nil
	}
}

// IsEnabled returns whether geofiltering is active.
func IsEnabled() bool {
	dbMu.RLock()
	defer dbMu.RUnlock()
	return enabled && db != nil
}

// SetEnabled toggles geofiltering (useful for testing or runtime toggle).
func SetEnabled(val bool) {
	dbMu.Lock()
	defer dbMu.Unlock()
	enabled = val
}

// LookupCountry returns ISO 3166-1 alpha-2 country code (e.g. "PL", "DE", "US") and country name.
func LookupCountry(rawIP string) (isoCode string, countryName string, err error) {
	dbMu.RLock()
	defer dbMu.RUnlock()

	parsed := net.ParseIP(rawIP)
	if parsed == nil {
		return "", "", fmt.Errorf("invalid ip: %s", rawIP)
	}

	if IsPrivateIP(parsed) {
		return "LAN", "Lokalna sieć", nil
	}

	if db == nil {
		return "UNKNOWN", "Nieznana lokalizacja", nil
	}

	record, err := db.Country(parsed)
	if err != nil {
		return "", "", err
	}

	iso := record.Country.IsoCode
	name := record.Country.Names["pl"]
	if name == "" {
		name = record.Country.Names["en"]
	}

	if iso == "" {
		iso = record.RegisteredCountry.IsoCode
		if name == "" {
			name = record.RegisteredCountry.Names["pl"]
			if name == "" {
				name = record.RegisteredCountry.Names["en"]
			}
		}
	}

	if iso == "" {
		iso = "UNKNOWN"
		name = "Nieznany kraj"
	}

	return strings.ToUpper(iso), name, nil
}

// IsAllowed checks if the IP address is allowed to access the service.
func IsAllowed(rawIP string) (bool, string, string) {
	if !IsEnabled() {
		return true, "DISABLED", "Geofiltr wyłączony"
	}

	parsed := net.ParseIP(rawIP)
	if parsed == nil {
		// If cannot parse, don't block arbitrarily
		return true, "INVALID", "Błędne IP"
	}

	if IsPrivateIP(parsed) {
		return true, "LAN", "Lokalna sieć"
	}

	iso, name, err := LookupCountry(rawIP)
	if err != nil || iso == "UNKNOWN" {
		// In case of unknown or error, be permissive to avoid false blocks
		return true, iso, name
	}

	dbMu.RLock()
	allowed := allowedCountries[iso]
	dbMu.RUnlock()

	return allowed, iso, name
}

// IsPrivateIP checks if an IP belongs to private, loopback, or local ranges.
func IsPrivateIP(ip net.IP) bool {
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified()
}

// GetClientIP extracts the real client IP considering reverse proxy headers.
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

// MaskIP masks the last octet of an IP address for safe public display.
func MaskIP(rawIP string) string {
	parsed := net.ParseIP(rawIP)
	if parsed == nil {
		return "xxx.xxx.xxx.xxx"
	}
	if ipv4 := parsed.To4(); ipv4 != nil {
		return fmt.Sprintf("%d.%d.%d.xxx", ipv4[0], ipv4[1], ipv4[2])
	}
	parts := strings.Split(parsed.String(), ":")
	if len(parts) > 3 {
		return strings.Join(parts[:3], ":") + "::xxx"
	}
	return "ipv6::xxx"
}

// Middleware returns an HTTP handler that enforces geographic filtering.
func Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !IsEnabled() {
			next.ServeHTTP(w, r)
			return
		}

		path := r.URL.Path

		// Exempt monitoring and healthchecks
		if path == "/health" || strings.HasPrefix(path, "/api/health") {
			next.ServeHTTP(w, r)
			return
		}

		// Exempt admin panel completely (allow admin login from anywhere in the world)
		if strings.HasPrefix(path, "/panel") || strings.HasPrefix(path, "/api/panel") {
			next.ServeHTTP(w, r)
			return
		}

		clientIP := GetClientIP(r)

		// Check Cloudflare country header first if present
		if cfCountry := strings.ToUpper(strings.TrimSpace(r.Header.Get("CF-IPCountry"))); cfCountry != "" && len(cfCountry) == 2 {
			dbMu.RLock()
			allowed := allowedCountries[cfCountry]
			dbMu.RUnlock()

			if !allowed {
				renderBlockedPage(w, r, clientIP, cfCountry, "Cloudflare GeoIP")
				return
			}
			next.ServeHTTP(w, r)
			return
		}

		allowed, isoCode, countryName := IsAllowed(clientIP)
		if !allowed {
			log.Printf("[geofilter] Blocked access from IP %s (%s, %s) to %s", MaskIP(clientIP), isoCode, countryName, path)
			renderBlockedPage(w, r, clientIP, isoCode, countryName)
			return
		}

		next.ServeHTTP(w, r)
	})
}

// renderBlockedPage renders a sleek, dark-themed 403 Forbidden page.
func renderBlockedPage(w http.ResponseWriter, r *http.Request, rawIP, countryCode, countryName string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusForbidden)

	maskedIP := html.EscapeString(MaskIP(rawIP))
	code := html.EscapeString(countryCode)
	name := html.EscapeString(countryName)

	htmlContent := fmt.Sprintf(`<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=5.0">
  <title>Dostęp ograniczony • Kolej Live</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: rgba(21, 28, 46, 0.85);
      --border: #1e293b;
      --text: #f1f5f9;
      --text-muted: #94a3b8;
      --accent: #38bdf8;
      --accent-glow: rgba(56, 189, 248, 0.15);
      --badge-bg: rgba(239, 68, 68, 0.15);
      --badge-text: #f87171;
      --badge-border: rgba(239, 68, 68, 0.3);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: radial-gradient(circle at 50%% 0%%, #172554 0%%, var(--bg) 75%%);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
      line-height: 1.5;
    }
    .container {
      max-width: 520px;
      width: 100%%;
      background: var(--card-bg);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 2.25rem 2rem;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.6), 0 0 40px var(--accent-glow);
      text-align: center;
    }
    .icon-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 68px;
      height: 68px;
      background: rgba(30, 41, 59, 0.7);
      border: 1px solid var(--border);
      border-radius: 50%%;
      margin-bottom: 1.25rem;
      font-size: 2rem;
      box-shadow: inset 0 2px 4px rgba(255, 255, 255, 0.05);
    }
    h1 {
      font-size: 1.5rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin-bottom: 0.35rem;
      color: #fff;
    }
    h1 span {
      color: var(--accent);
    }
    .subtitle {
      font-size: 0.925rem;
      color: var(--text-muted);
      margin-bottom: 1.5rem;
      font-weight: 500;
    }
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.3rem 0.85rem;
      background: var(--badge-bg);
      color: var(--badge-text);
      border: 1px solid var(--badge-border);
      border-radius: 9999px;
      font-size: 0.8rem;
      font-weight: 600;
      letter-spacing: 0.03em;
      margin-bottom: 1.5rem;
      text-transform: uppercase;
    }
    .desc-box {
      background: rgba(15, 23, 42, 0.6);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 12px;
      padding: 1.2rem;
      text-align: left;
      font-size: 0.88rem;
      color: #cbd5e1;
      margin-bottom: 1.5rem;
      display: flex;
      flex-direction: column;
      gap: 0.85rem;
    }
    .desc-box p {
      margin: 0;
    }
    .desc-box .en {
      font-size: 0.82rem;
      color: #94a3b8;
      border-top: 1px solid rgba(255, 255, 255, 0.06);
      padding-top: 0.75rem;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 0.75rem;
      background: rgba(15, 23, 42, 0.4);
      border-radius: 10px;
      padding: 0.9rem 1rem;
      font-size: 0.8rem;
      text-align: left;
      margin-bottom: 1.5rem;
      border: 1px dashed var(--border);
    }
    .meta-item {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .meta-label {
      color: var(--text-muted);
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .meta-value {
      color: #f8fafc;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-weight: 600;
    }
    .footer-note {
      font-size: 0.75rem;
      color: #64748b;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="icon-badge">🚆</div>
    <h1>Kolej <span>Live</span></h1>
    <div class="subtitle">Dostęp ograniczony geograficznie</div>

    <div class="status-badge">
      <span>●</span> 403 Forbidden • Tylko z Polski
    </div>

    <div class="desc-box">
      <p>
        Aplikacja <strong>Kolej Live</strong> obsługuje rozkłady jazdy i opóźnienia pociągów aglomeracji warszawskiej (Koleje Mazowieckie, SKM Warszawa) i jest dostępna wyłącznie dla użytkowników łączących się z terytorium <strong>Polski</strong>.
      </p>
      <p class="en">
        The <strong>Kolej Live</strong> service provides real-time train updates for the Warsaw metropolitan area and is restricted to visitors connecting from within <strong>Poland</strong>.
      </p>
    </div>

    <div class="meta-grid">
      <div class="meta-item">
        <span class="meta-label">Twój adres IP</span>
        <span class="meta-value">%s</span>
      </div>
      <div class="meta-item">
        <span class="meta-label">Wykryty kraj</span>
        <span class="meta-value">%s (%s)</span>
      </div>
    </div>

    <div class="footer-note">
      Kolej Live • Zero-CGO Go PWA
    </div>
  </div>
</body>
</html>`, maskedIP, code, name)

	_, _ = w.Write([]byte(htmlContent))
}
