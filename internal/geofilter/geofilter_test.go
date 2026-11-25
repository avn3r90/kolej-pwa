package geofilter

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestGeofilter(t *testing.T) {
	// Initialize with path to test database
	err := Init("../../data/GeoLite2-Country.mmdb")
	if err != nil {
		t.Fatalf("failed to init geofilter: %v", err)
	}
	defer Close()

	if !IsEnabled() {
		t.Fatalf("expected geofilter to be enabled")
	}

	// 1. LAN / Localhost
	allowed, iso, _ := IsAllowed("127.0.0.1")
	if !allowed || iso != "LAN" {
		t.Errorf("expected LAN 127.0.0.1 to be allowed, got allowed=%v, iso=%s", allowed, iso)
	}

	allowed, iso, _ = IsAllowed("192.168.1.100")
	if !allowed || iso != "LAN" {
		t.Errorf("expected LAN 192.168.1.100 to be allowed, got allowed=%v, iso=%s", allowed, iso)
	}

	// 2. Polish IP (Orange Polska range: 89.64.22.1)
	allowed, iso, _ = IsAllowed("89.64.22.1")
	if !allowed || iso != "PL" {
		t.Errorf("expected Polish IP 89.64.22.1 to be allowed, got allowed=%v, iso=%s", allowed, iso)
	}

	// 3. German IP (Hetzner DE: 88.198.0.1)
	allowed, iso, _ = IsAllowed("88.198.0.1")
	if allowed || iso != "DE" {
		t.Errorf("expected German IP 88.198.0.1 to be blocked, got allowed=%v, iso=%s", allowed, iso)
	}

	// 4. US IP (Google DNS: 8.8.8.8)
	allowed, iso, _ = IsAllowed("8.8.8.8")
	if allowed || iso != "US" {
		t.Errorf("expected US IP 8.8.8.8 to be blocked, got allowed=%v, iso=%s", allowed, iso)
	}

	// 5. Test HTTP Middleware
	dummyHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("WELCOME"))
	})
	mw := Middleware(dummyHandler)

	// Case 5a: Polish user via X-Forwarded-For
	reqPL, _ := http.NewRequest("GET", "/", nil)
	reqPL.Header.Set("X-Forwarded-For", "89.64.22.1, 10.0.0.1")
	rrPL := httptest.NewRecorder()
	mw.ServeHTTP(rrPL, reqPL)
	if rrPL.Code != http.StatusOK || rrPL.Body.String() != "WELCOME" {
		t.Errorf("expected 200 OK for Polish user, got %d (body: %s)", rrPL.Code, rrPL.Body.String())
	}

	// Case 5b: German user via X-Forwarded-For
	reqDE, _ := http.NewRequest("GET", "/", nil)
	reqDE.Header.Set("X-Forwarded-For", "142.132.0.1")
	rrDE := httptest.NewRecorder()
	mw.ServeHTTP(rrDE, reqDE)
	if rrDE.Code != http.StatusForbidden {
		t.Errorf("expected 403 Forbidden for German user, got %d", rrDE.Code)
	}
	if !strings.Contains(rrDE.Body.String(), "Dostęp ograniczony") {
		t.Errorf("expected blocked HTML page, got %s", rrDE.Body.String())
	}
	if !strings.Contains(rrDE.Body.String(), "142.132.0.xxx") {
		t.Errorf("expected masked IP in response, got %s", rrDE.Body.String())
	}

	// Case 5c: German user accessing /health (must be allowed)
	reqHealth, _ := http.NewRequest("GET", "/health", nil)
	reqHealth.Header.Set("X-Forwarded-For", "142.132.0.1")
	rrHealth := httptest.NewRecorder()
	mw.ServeHTTP(rrHealth, reqHealth)
	if rrHealth.Code != http.StatusOK {
		t.Errorf("expected 200 OK for /health exemption, got %d", rrHealth.Code)
	}

	// Case 5d: German user accessing /panel (must be allowed so admin can log in)
	reqPanel, _ := http.NewRequest("GET", "/panel", nil)
	reqPanel.Header.Set("X-Forwarded-For", "142.132.0.1")
	rrPanel := httptest.NewRecorder()
	mw.ServeHTTP(rrPanel, reqPanel)
	if rrPanel.Code != http.StatusOK {
		t.Errorf("expected 200 OK for /panel exemption, got %d", rrPanel.Code)
	}

	// Case 5e: Cloudflare header CF-IPCountry: DE
	reqCF, _ := http.NewRequest("GET", "/", nil)
	reqCF.Header.Set("CF-IPCountry", "DE")
	reqCF.Header.Set("X-Forwarded-For", "89.64.22.1") // Even if IP is spoofed, CF header takes priority
	rrCF := httptest.NewRecorder()
	mw.ServeHTTP(rrCF, reqCF)
	if rrCF.Code != http.StatusForbidden {
		t.Errorf("expected 403 Forbidden for CF-IPCountry: DE, got %d", rrCF.Code)
	}

	// Case 5f: Disabled filter
	SetEnabled(false)
	reqDis, _ := http.NewRequest("GET", "/", nil)
	reqDis.Header.Set("X-Forwarded-For", "142.132.0.1")
	rrDis := httptest.NewRecorder()
	mw.ServeHTTP(rrDis, reqDis)
	if rrDis.Code != http.StatusOK {
		t.Errorf("expected 200 OK when geofilter is disabled, got %d", rrDis.Code)
	}
	SetEnabled(true)
}
