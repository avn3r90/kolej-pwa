package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"kolej-pwa/internal/geofilter"
)

func TestHealth(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/health", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}

	if data["status"] != "healthy" {
		t.Errorf("expected status 'healthy', got '%v'", data["status"])
	}
	if data["app"] != "Kolej Live" {
		t.Errorf("expected app 'Kolej Live', got '%v'", data["app"])
	}
	if data["version"] != "v"+AppVersion {
		t.Errorf("expected version 'v%s', got '%v'", AppVersion, data["version"])
	}
}

func TestStationRestrictions(t *testing.T) {
	r := setupRouter()

	// 1. Test Kraków should be excluded (outside KM & SKM)
	req1, _ := http.NewRequest("GET", "/api/stations?q=Kraków", nil)
	rr1 := httptest.NewRecorder()
	r.ServeHTTP(rr1, req1)

	if rr1.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr1.Code)
	}
	var krakowStations []map[string]interface{}
	_ = json.Unmarshal(rr1.Body.Bytes(), &krakowStations)
	if len(krakowStations) != 0 {
		t.Errorf("expected 0 stations for Kraków outside KM/SKM, got %d", len(krakowStations))
	}

	// 2. Test 'młyn' should return Warszawa Młynów and NOT Kraków Młynówka
	req2, _ := http.NewRequest("GET", "/api/stations?q=młyn", nil)
	rr2 := httptest.NewRecorder()
	r.ServeHTTP(rr2, req2)

	if rr2.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr2.Code)
	}
	var mlynStations []map[string]interface{}
	_ = json.Unmarshal(rr2.Body.Bytes(), &mlynStations)

	foundMlynow := false
	for _, s := range mlynStations {
		name, _ := s["name"].(string)
		if strings.Contains(name, "Młynów") {
			foundMlynow = true
		}
		if strings.Contains(name, "Kraków") {
			t.Errorf("unexpected station outside KM/SKM in results: %s", name)
		}
	}
	if !foundMlynow {
		t.Errorf("expected 'Warszawa Młynów' in search results for 'młyn'")
	}
}

func TestTimeNtpEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/time", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}

	if data["timezone"] != "Europe/Warsaw" {
		t.Errorf("expected timezone Europe/Warsaw, got %v", data["timezone"])
	}
	if data["time_str"] == "" {
		t.Errorf("expected non-empty time_str")
	}
}

func TestDisruptionsEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/disruptions", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var list []map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &list); err != nil {
		t.Fatalf("failed to decode disruptions json array: %v", err)
	}
}

func TestDelaysEndpoint(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/delays", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr.Code)
	}

	var data map[string]interface{}
	if err := json.Unmarshal(rr.Body.Bytes(), &data); err != nil {
		t.Fatalf("failed to decode json: %v", err)
	}
	if _, ok := data["delayed_trains"]; !ok {
		t.Errorf("expected 'delayed_trains' key in delays summary")
	}
	if _, ok := data["stations"]; !ok {
		t.Errorf("expected 'stations' key in delays summary")
	}
}

func TestPushEndpoints(t *testing.T) {
	r := setupRouter()

	req1, _ := http.NewRequest("GET", "/api/push/vapid-public-key", nil)
	rr1 := httptest.NewRecorder()
	r.ServeHTTP(rr1, req1)
	if rr1.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr1.Code)
	}
	var vapid map[string]string
	_ = json.Unmarshal(rr1.Body.Bytes(), &vapid)
	if vapid["publicKey"] == "" {
		t.Errorf("expected non-empty vapid publicKey")
	}

	req2, _ := http.NewRequest("GET", "/api/push/lines", nil)
	rr2 := httptest.NewRecorder()
	r.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rr2.Code)
	}
	var lines []string
	_ = json.Unmarshal(rr2.Body.Bytes(), &lines)
	if len(lines) == 0 {
		t.Errorf("expected lines list in push/lines")
	}
}

func TestDeparturesValidation(t *testing.T) {
	r := setupRouter()
	req, _ := http.NewRequest("GET", "/api/departures", nil)
	rr := httptest.NewRecorder()
	r.ServeHTTP(rr, req)

	if rr.Code != http.StatusBadRequest {
		t.Errorf("expected status 400 when missing station id/name, got %d", rr.Code)
	}
}

func TestStaticRoutes(t *testing.T) {
	r := setupRouter()

	routes := []string{"/", "/manifest.json", "/sw.js"}
	for _, route := range routes {
		req, _ := http.NewRequest("GET", route, nil)
		rr := httptest.NewRecorder()
		r.ServeHTTP(rr, req)
		if rr.Code != http.StatusOK {
			t.Errorf("expected 200 for route %s, got %d", route, rr.Code)
		}
	}
}

func TestPanelAuthAndRoutes(t *testing.T) {
	r := setupRouter()

	// 1. Unauthenticated /panel returns login page
	req1, _ := http.NewRequest("GET", "/panel", nil)
	rr1 := httptest.NewRecorder()
	r.ServeHTTP(rr1, req1)
	if rr1.Code != http.StatusOK {
		t.Fatalf("expected 200 for /panel login page, got %d", rr1.Code)
	}
	if !strings.Contains(rr1.Body.String(), "Hasło administratora") {
		t.Errorf("expected login form in body")
	}

	// 2. Wrong password redirects to /panel?err=1
	bodyWrong := strings.NewReader("password=zlehaslo")
	req2, _ := http.NewRequest("POST", "/panel/login", bodyWrong)
	req2.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rr2 := httptest.NewRecorder()
	r.ServeHTTP(rr2, req2)
	if rr2.Code != http.StatusSeeOther {
		t.Errorf("expected 303 redirect on wrong login, got %d", rr2.Code)
	}
	if loc := rr2.Header().Get("Location"); loc != "/panel?err=1" {
		t.Errorf("expected redirect to /panel?err=1, got %s", loc)
	}

	// 3. Correct password sets cookie and redirects to /panel
	bodyOk := strings.NewReader("password=kolej2026")
	req3, _ := http.NewRequest("POST", "/panel/login", bodyOk)
	req3.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	rr3 := httptest.NewRecorder()
	r.ServeHTTP(rr3, req3)
	if rr3.Code != http.StatusSeeOther {
		t.Errorf("expected 303 redirect on success login, got %d", rr3.Code)
	}
	cookie := rr3.Result().Cookies()
	var authCookie *http.Cookie
	for _, c := range cookie {
		if c.Name == "telemetry_session" {
			authCookie = c
			break
		}
	}
	if authCookie == nil || authCookie.Value == "" {
		t.Fatalf("expected telemetry_session cookie to be set")
	}

	// 4. Authenticated /panel returns dashboard HTML
	req4, _ := http.NewRequest("GET", "/panel", nil)
	req4.AddCookie(authCookie)
	rr4 := httptest.NewRecorder()
	r.ServeHTTP(rr4, req4)
	if rr4.Code != http.StatusOK {
		t.Fatalf("expected 200 on authenticated /panel, got %d", rr4.Code)
	}
	if !strings.Contains(rr4.Body.String(), "Panel Analityki") {
		t.Errorf("expected dashboard title in body")
	}

	// 5. Client event beacon endpoint
	eventBody := strings.NewReader(`{"type":"stacja","query":"Warszawa Ochota","details":"test"}`)
	req5, _ := http.NewRequest("POST", "/api/telemetry/event", eventBody)
	req5.Header.Set("Content-Type", "application/json")
	rr5 := httptest.NewRecorder()
	r.ServeHTTP(rr5, req5)
	if rr5.Code != http.StatusOK {
		t.Errorf("expected 200 for /api/telemetry/event, got %d", rr5.Code)
	}
}

func TestGeofilterMiddlewareIntegration(t *testing.T) {
	_ = geofilter.Init("data/GeoLite2-Country.mmdb")
	defer geofilter.Close()

	r := setupRouter()

	// 1. Foreign client (Germany: Hetzner 88.198.0.1) accessing home page -> 403 Forbidden
	reqDE, _ := http.NewRequest("GET", "/", nil)
	reqDE.Header.Set("X-Forwarded-For", "88.198.0.1")
	rrDE := httptest.NewRecorder()
	r.ServeHTTP(rrDE, reqDE)
	if rrDE.Code != http.StatusForbidden {
		t.Fatalf("expected 403 Forbidden for German IP on /, got %d", rrDE.Code)
	}
	if !strings.Contains(rrDE.Body.String(), "Dostęp ograniczony") {
		t.Errorf("expected blocked HTML page body")
	}

	// 2. Foreign client accessing /health -> 200 OK (exempt)
	reqHealth, _ := http.NewRequest("GET", "/health", nil)
	reqHealth.Header.Set("X-Forwarded-For", "88.198.0.1")
	rrHealth := httptest.NewRecorder()
	r.ServeHTTP(rrHealth, reqHealth)
	if rrHealth.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for /health exemption, got %d", rrHealth.Code)
	}

	// 3. Foreign client accessing /panel -> 200 OK (exempt for admin)
	reqPanel, _ := http.NewRequest("GET", "/panel", nil)
	reqPanel.Header.Set("X-Forwarded-For", "88.198.0.1")
	rrPanel := httptest.NewRecorder()
	r.ServeHTTP(rrPanel, reqPanel)
	if rrPanel.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for /panel exemption, got %d", rrPanel.Code)
	}

	// 4. Polish client (Orange: 89.64.22.1) accessing home page -> 200 OK
	reqPL, _ := http.NewRequest("GET", "/", nil)
	reqPL.Header.Set("X-Forwarded-For", "89.64.22.1")
	rrPL := httptest.NewRecorder()
	r.ServeHTTP(rrPL, reqPL)
	if rrPL.Code != http.StatusOK {
		t.Fatalf("expected 200 OK for Polish IP on /, got %d", rrPL.Code)
	}
}
