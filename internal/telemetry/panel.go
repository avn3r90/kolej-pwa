package telemetry

import (
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"time"
)

// HandlePanelRoutes registers /panel endpoints and protects them with session cookie auth.
var scheduleSectionProvider func() string

// RegisterScheduleSectionProvider registers an optional HTML card builder for the /panel dashboard.
func RegisterScheduleSectionProvider(fn func() string) {
	scheduleSectionProvider = fn
}

func HandlePanelPage(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("telemetry_session")
	isAuth := err == nil && ValidateSessionToken(cookie.Value)

	if !isAuth {
		renderLoginPage(w, r)
		return
	}

	stats, err := GetStats()
	if err != nil {
		http.Error(w, "Błąd pobierania statystyk telemetrii: "+err.Error(), http.StatusInternalServerError)
		return
	}

	renderDashboardPage(w, r, stats)
}

func HandlePanelLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Redirect(w, r, "/panel", http.StatusSeeOther)
		return
	}

	_ = r.ParseForm()
	password := r.FormValue("password")

	if CheckPassword(password) {
		http.SetCookie(w, &http.Cookie{
			Name:     "telemetry_session",
			Value:    GenerateSessionToken(),
			Path:     "/panel",
			HttpOnly: true,
			SameSite: http.SameSiteLaxMode,
			MaxAge:   30 * 24 * 3600, // 30 days
		})
		http.Redirect(w, r, "/panel", http.StatusSeeOther)
		return
	}

	http.Redirect(w, r, "/panel?err=1", http.StatusSeeOther)
}

func HandlePanelLogout(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     "telemetry_session",
		Value:    "",
		Path:     "/panel",
		HttpOnly: true,
		MaxAge:   -1,
	})
	http.Redirect(w, r, "/panel", http.StatusSeeOther)
}

func HandlePanelClean(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("telemetry_session")
	if err != nil || !ValidateSessionToken(cookie.Value) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	deleted, err := CleanOldData(30)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"status":  "ok",
		"deleted": deleted,
	})
}

func HandlePanelStatsAPI(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("telemetry_session")
	if err != nil || !ValidateSessionToken(cookie.Value) {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	stats, err := GetStats()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(stats)
}

func renderLoginPage(w http.ResponseWriter, r *http.Request) {
	hasError := r.URL.Query().Get("err") == "1"

	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)

	errMsg := ""
	if hasError {
		errMsg = `<div class="error-badge">⚠️ Nieprawidłowe hasło. Spróbuj ponownie.</div>`
	}

	htmlContent := fmt.Sprintf(`<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Panel Telemetrii • Kolej Live</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: rgba(17, 24, 39, 0.85);
      --border: rgba(255, 255, 255, 0.1);
      --primary: #f59e0b;
      --primary-hover: #d97706;
      --text: #f1f5f9;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body {
      background: radial-gradient(circle at 50%% 0%%, #1e293b 0%%, var(--bg) 75%%);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .login-card {
      background: var(--card-bg);
      backdrop-filter: blur(12px);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 32px 28px;
      width: 100%%;
      max-width: 400px;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.6);
      text-align: center;
    }
    .logo-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 1.25rem;
      font-weight: 800;
      color: #ffffff;
      margin-bottom: 8px;
    }
    .logo-badge span { color: var(--primary); }
    .subtitle {
      font-size: 0.82rem;
      color: var(--muted);
      margin-bottom: 24px;
    }
    .form-group {
      margin-bottom: 20px;
      text-align: left;
    }
    label {
      display: block;
      font-size: 0.78rem;
      font-weight: 600;
      color: #cbd5e1;
      margin-bottom: 8px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    input[type="password"] {
      width: 100%%;
      padding: 12px 14px;
      background: rgba(0, 0, 0, 0.4);
      border: 1px solid var(--border);
      border-radius: 10px;
      color: #ffffff;
      font-size: 0.95rem;
      outline: none;
      transition: all 0.2s ease;
    }
    input[type="password"]:focus {
      border-color: var(--primary);
      box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.25);
    }
    .btn-submit {
      width: 100%%;
      padding: 12px;
      background: var(--primary);
      color: #000000;
      font-size: 0.9rem;
      font-weight: 700;
      border: none;
      border-radius: 10px;
      cursor: pointer;
      transition: background 0.15s ease, transform 0.1s ease;
    }
    .btn-submit:hover {
      background: var(--primary-hover);
    }
    .btn-submit:active {
      transform: scale(0.98);
    }
    .error-badge {
      background: rgba(239, 68, 68, 0.15);
      border: 1px solid rgba(239, 68, 68, 0.35);
      color: #fca5a5;
      font-size: 0.78rem;
      padding: 10px;
      border-radius: 8px;
      margin-bottom: 18px;
    }
    .footer-note {
      margin-top: 24px;
      font-size: 0.72rem;
      color: #64748b;
      line-height: 1.4;
    }
  </style>
</head>
<body>
  <div class="login-card">
    <div class="logo-badge">🚆 Kolej <span>Live</span></div>
    <div class="subtitle">Wewnętrzny panel analityki i statystyk użytkowania</div>
    %s
    <form method="POST" action="/panel/login">
      <div class="form-group">
        <label for="password">Hasło administratora</label>
        <input type="password" id="password" name="password" placeholder="Wpisz hasło z .env..." required autofocus autocomplete="current-password">
      </div>
      <button type="submit" class="btn-submit">Zaloguj do panelu &rarr;</button>
    </form>
    <div class="footer-note">
      Dostęp zabezpieczony hasłem (zmienna <code>TELEMETRY_PASSWORD</code>).<br>
      Brak odnośników w aplikacji publicznej.
    </div>
  </div>
</body>
</html>`, errMsg)

	_, _ = w.Write([]byte(htmlContent))
}

func renderDashboardPage(w http.ResponseWriter, r *http.Request, s *DashboardStats) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusOK)

	scheduleSection := ""
	if scheduleSectionProvider != nil {
		scheduleSection = scheduleSectionProvider()
	}

	// Build Station rows
	maxStCnt := 1
	for _, item := range s.TopStations {
		if item.Count > maxStCnt {
			maxStCnt = item.Count
		}
	}
	stHtml := ""
	if len(s.TopStations) == 0 {
		stHtml = `<div class="empty-state">Brak zarejestrowanych wyszukiwań stacji.</div>`
	} else {
		for i, item := range s.TopStations {
			pct := (item.Count * 100) / maxStCnt
			stHtml += fmt.Sprintf(`
				<div class="ranking-row">
					<span class="rank-pos">%d.</span>
					<div class="rank-info">
						<div class="rank-title-row">
							<span class="rank-name">%s</span>
							<span class="rank-count">%d zapytań</span>
						</div>
						<div class="bar-wrap"><div class="bar-fill" style="width: %d%%;"></div></div>
					</div>
				</div>`, i+1, html.EscapeString(item.Name), item.Count, pct)
		}
	}

	// Build Route rows
	maxRtCnt := 1
	for _, item := range s.TopRoutes {
		if item.Count > maxRtCnt {
			maxRtCnt = item.Count
		}
	}
	rtHtml := ""
	if len(s.TopRoutes) == 0 {
		rtHtml = `<div class="empty-state">Brak zarejestrowanych wyszukiwań relacji A ➔ B.</div>`
	} else {
		for i, item := range s.TopRoutes {
			pct := (item.Count * 100) / maxRtCnt
			rtHtml += fmt.Sprintf(`
				<div class="ranking-row">
					<span class="rank-pos">%d.</span>
					<div class="rank-info">
						<div class="rank-title-row">
							<span class="rank-name">%s</span>
							<span class="rank-count">%d razy</span>
						</div>
						<div class="bar-wrap"><div class="bar-fill amber" style="width: %d%%;"></div></div>
					</div>
				</div>`, i+1, html.EscapeString(item.Name), item.Count, pct)
		}
	}

	// Build City rows
	maxCtCnt := 1
	for _, item := range s.TopCities {
		if item.Count > maxCtCnt {
			maxCtCnt = item.Count
		}
	}
	ctHtml := ""
	if len(s.TopCities) == 0 {
		ctHtml = `<div class="empty-state">Brak danych lokalizacyjnych.</div>`
	} else {
		for i, item := range s.TopCities {
			pct := (item.Count * 100) / maxCtCnt
			ctHtml += fmt.Sprintf(`
				<div class="ranking-row">
					<span class="rank-pos">%d.</span>
					<div class="rank-info">
						<div class="rank-title-row">
							<span class="rank-name">📍 %s</span>
							<span class="rank-count">%d wizyt</span>
						</div>
						<div class="bar-wrap"><div class="bar-fill cyan" style="width: %d%%;"></div></div>
					</div>
				</div>`, i+1, html.EscapeString(item.Name), item.Count, pct)
		}
	}

	// Build Activity feed rows
	feedHtml := ""
	if len(s.RecentEvents) == 0 {
		feedHtml = `<tr><td colspan="5" class="empty-table">Brak ostatnich aktywności w bazie.</td></tr>`
	} else {
		for _, ev := range s.RecentEvents {
			badgeClass := "type-station"
			if ev.Type == "Wyszukanie trasy" {
				badgeClass = "type-route"
			} else if ev.Type == "Przegląd linii" {
				badgeClass = "type-line"
			}
			feedHtml += fmt.Sprintf(`
				<tr>
					<td class="td-time">%s</td>
					<td><span class="type-badge %s">%s</span></td>
					<td class="td-query"><strong>%s</strong> %s</td>
					<td class="td-geo">📍 %s</td>
					<td class="td-ip">%s</td>
				</tr>`,
				html.EscapeString(ev.Timestamp),
				badgeClass,
				html.EscapeString(ev.Type),
				html.EscapeString(ev.Query),
				func() string {
					if ev.Details != "" {
						return "<span class=\"ev-sub\">(" + html.EscapeString(ev.Details) + ")</span>"
					}
					return ""
				}(),
				func() string {
					if ev.City != "" {
						return html.EscapeString(ev.City)
					}
					return "Polska"
				}(),
				html.EscapeString(ev.IPMasked),
			)
		}
	}

	nowWarsaw := time.Now().Format("2006-01-02 15:04:05")

	htmlContent := fmt.Sprintf(`<!DOCTYPE html>
<html lang="pl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Panel Analityki • Kolej Live</title>
  <style>
    :root {
      --bg: #090d16;
      --card-bg: rgba(17, 24, 39, 0.7);
      --card-hover: rgba(30, 41, 59, 0.8);
      --border: rgba(255, 255, 255, 0.08);
      --border-active: rgba(245, 158, 11, 0.4);
      --primary: #f59e0b;
      --cyan: #38bdf8;
      --green: #10b981;
      --text: #f1f5f9;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    body {
      background: radial-gradient(circle at 50%% 0%%, #1e293b 0%%, var(--bg) 60%%);
      color: var(--text);
      min-height: 100vh;
      padding: 20px;
    }
    .container {
      max-width: 1200px;
      margin: 0 auto;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 16px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand h1 {
      font-size: 1.35rem;
      font-weight: 800;
      color: #ffffff;
    }
    .brand h1 span { color: var(--primary); }
    .header-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 0.75rem;
      color: var(--muted);
    }
    .badge-tag {
      background: rgba(255, 255, 255, 0.07);
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 0.8rem;
      font-weight: 600;
      padding: 7px 14px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: rgba(255, 255, 255, 0.05);
      color: #cbd5e1;
      cursor: pointer;
      text-decoration: none;
      transition: all 0.15s ease;
    }
    .btn:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #ffffff;
    }
    .btn.primary {
      background: rgba(245, 158, 11, 0.2);
      border-color: rgba(245, 158, 11, 0.4);
      color: var(--primary);
    }
    .btn.primary:hover {
      background: rgba(245, 158, 11, 0.3);
    }
    .btn.danger {
      color: #fca5a5;
      border-color: rgba(239, 68, 68, 0.3);
    }
    .btn.danger:hover {
      background: rgba(239, 68, 68, 0.2);
    }

    /* KPI Cards */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 16px;
      margin-bottom: 28px;
    }
    .kpi-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px 20px;
      backdrop-filter: blur(8px);
      transition: transform 0.15s ease, border-color 0.15s ease;
    }
    .kpi-card:hover {
      transform: translateY(-2px);
      border-color: var(--border-active);
    }
    .kpi-title {
      font-size: 0.76rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      margin-bottom: 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .kpi-value {
      font-size: 1.85rem;
      font-weight: 800;
      color: #ffffff;
      line-height: 1.1;
      font-variant-numeric: tabular-nums;
    }
    .kpi-sub {
      font-size: 0.74rem;
      color: #94a3b8;
      margin-top: 6px;
    }

    /* Main Sections Grid */
    .main-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
      gap: 20px;
      margin-bottom: 28px;
    }
    .panel-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 20px;
      backdrop-filter: blur(8px);
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 16px;
      padding-bottom: 10px;
      border-bottom: 1px solid var(--border);
    }
    .card-head h2 {
      font-size: 0.95rem;
      font-weight: 700;
      color: #f8fafc;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .ranking-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
    }
    .ranking-row:last-child { margin-bottom: 0; }
    .rank-pos {
      font-size: 0.8rem;
      font-weight: 800;
      color: var(--muted);
      min-width: 20px;
      text-align: right;
    }
    .rank-info { flex: 1; min-width: 0; }
    .rank-title-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 4px;
    }
    .rank-name {
      font-size: 0.82rem;
      font-weight: 600;
      color: #ffffff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .rank-count {
      font-size: 0.74rem;
      font-weight: 700;
      color: var(--muted);
      white-space: nowrap;
    }
    .bar-wrap {
      width: 100%%;
      height: 5px;
      background: rgba(255, 255, 255, 0.06);
      border-radius: 3px;
      overflow: hidden;
    }
    .bar-fill {
      height: 100%%;
      background: var(--green);
      border-radius: 3px;
    }
    .bar-fill.amber { background: var(--primary); }
    .bar-fill.cyan { background: var(--cyan); }

    /* Feed Table */
    .table-wrap {
      width: 100%%;
      overflow-x: auto;
    }
    table {
      width: 100%%;
      border-collapse: collapse;
      font-size: 0.78rem;
      text-align: left;
    }
    th {
      padding: 10px 12px;
      color: var(--muted);
      font-size: 0.72rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid var(--border);
    }
    td {
      padding: 10px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.04);
      color: #e2e8f0;
      vertical-align: middle;
    }
    tr:hover td {
      background: rgba(255, 255, 255, 0.02);
    }
    .td-time { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; font-size: 0.73rem; }
    .td-query { color: #ffffff; max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ev-sub { color: var(--muted); font-size: 0.7rem; font-weight: 400; margin-left: 4px; }
    .td-geo { color: var(--cyan); white-space: nowrap; font-weight: 500; }
    .td-ip { color: #64748b; font-family: monospace; font-size: 0.73rem; white-space: nowrap; }
    .type-badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 4px;
      font-size: 0.68rem;
      font-weight: 700;
      white-space: nowrap;
    }
    .type-station { background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); }
    .type-route { background: rgba(245, 158, 11, 0.15); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.3); }
    .type-line { background: rgba(56, 189, 248, 0.15); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); }
    .empty-state { text-align: center; padding: 24px 0; color: var(--muted); font-size: 0.8rem; }
    .empty-table { text-align: center; padding: 32px 0; color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <h1>🚆 Kolej <span>Live</span> • Telemetria</h1>
        <div class="header-meta">
          <span class="badge-tag">SQLite: %d KB</span>
          <span class="badge-tag">Serwer: %s</span>
        </div>
      </div>
      <div class="header-actions">
        <button type="button" class="btn primary" onclick="location.reload();">🔄 Odśwież</button>
        <button type="button" class="btn danger" onclick="cleanOld();">🧹 Wyczyść >30 dni</button>
        <a href="/panel/logout" class="btn">🚪 Wyloguj</a>
      </div>
    </header>

    <!-- KPI Summary Grid -->
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-title">Odwiedziny dzisiaj <span>👥</span></div>
        <div class="kpi-value">%d</div>
        <div class="kpi-sub">W tym tygodniu: <strong>%d</strong> • Łącznie: <strong>%d</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Unikalni pasażerowie <span>👤</span></div>
        <div class="kpi-value">%d</div>
        <div class="kpi-sub">Łącznie unikalnych: <strong>%d</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Wyszukania dzisiaj <span>🔍</span></div>
        <div class="kpi-value">%d</div>
        <div class="kpi-sub">Łączna liczba wyszukań: <strong>%d</strong></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-title">Baza SQLite <span>💾</span></div>
        <div class="kpi-value">%d <span style="font-size: 0.95rem; font-weight: 500; color: var(--muted);">KB</span></div>
        <div class="kpi-sub">Zero-CGO SQLite WAL • <code>data/telemetry.db</code></div>
      </div>
    </div>

    <!-- Main Insights Grid -->
    <div class="main-grid">
      <!-- Top Stations -->
      <div class="panel-card">
        <div class="card-head">
          <h2>🚉 Najczęściej sprawdzane stacje</h2>
        </div>
        %s
      </div>

      <!-- Top Routes A -> B -->
      <div class="panel-card">
        <div class="card-head">
          <h2>🛤️ Najczęstsze relacje (A ➔ B)</h2>
        </div>
        %s
      </div>

      <!-- Geolocation Cities -->
      <div class="panel-card">
        <div class="card-head">
          <h2>📍 Przybliżone lokalizacje</h2>
        </div>
        %s
      </div>
    </div>

    %s

    <!-- Live Activity Feed -->
    <div class="panel-card" style="margin-top: 10px;">
      <div class="card-head">
        <h2>🕒 Ostatnia zarejestrowana aktywność pasażerów</h2>
        <span style="font-size: 0.74rem; color: var(--muted);">Ostatnie 50 zdarzeń</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Czas</th>
              <th>Typ akcji</th>
              <th>Zapytanie / Szczegóły</th>
              <th>Lokalizacja</th>
              <th>Zamaskowane IP</th>
            </tr>
          </thead>
          <tbody>
            %s
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <script>
    async function cleanOld() {
      if (!confirm('Czy na pewno chcesz usunąć wpisy telemetrii starsze niż 30 dni?')) return;
      try {
        const res = await fetch('/panel/clean', { method: 'POST' });
        const data = await res.json();
        alert('Wyczyszczono rekordów: ' + (data.deleted || 0));
        location.reload();
      } catch (e) {
        alert('Błąd czyszczenia: ' + e.message);
      }
    }
  </script>
</body>
</html>`,
		s.DBSizeKB,
		nowWarsaw,
		s.VisitsToday,
		s.VisitsWeek,
		s.VisitsTotal,
		s.UniqueVisitorsToday,
		s.UniqueVisitorsTotal,
		s.SearchesToday,
		s.SearchesTotal,
		s.DBSizeKB,
		stHtml,
		rtHtml,
		ctHtml,
		scheduleSection,
		feedHtml,
	)

	_, _ = w.Write([]byte(htmlContent))
}
