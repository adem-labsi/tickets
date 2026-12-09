package handler

import (
	"net/http"
	"slices"
	"time"

	"ticket/internal/db"
	"ticket/internal/serializers"
	"ticket/internal/shared"
)

// recentCallsLimit is how many calls /live returns: a display announces the
// calls it didn't have in its previous read.
const recentCallsLimit = 20

// nextTicketsLimit is how many waiting tickets each queue in /live shows.
const nextTicketsLimit = 20

// Health is a liveness check. The installed system has no NTP: clients set
// their clock from server_time.
// GET /health
func (v *SystemView) Health(w http.ResponseWriter, req *http.Request) {
	writeJSON(w, http.StatusOK, struct {
		Status     string    `json:"status"`
		Version    string    `json:"version"`
		ServerTime time.Time `json:"server_time"`
	}{"ok", shared.Version, time.Now()})
}

type branch struct {
	ID       int    `json:"id"`
	Code     string `json:"code"`
	Name     string `json:"name"`
	Timezone string `json:"timezone"`
	Active   bool   `json:"active"`
}

type recentCall struct {
	TicketID      int64     `json:"ticket_id"`
	Number        string    `json:"number"` // as printed and shown, e.g. "A-012"
	ServiceID     int       `json:"service_id"`
	CounterID     *int      `json:"counter_id"` // no counters table yet: always null
	CounterNumber *int      `json:"counter_number"`
	CalledAt      time.Time `json:"called_at"`
	Recall        bool      `json:"recall"`
}

func toRecentCall(t db.TicketTable) recentCall {
	return recentCall{
		TicketID: t.ID, Number: t.Code, ServiceID: t.ServiceID,
		CounterNumber: t.Counter, CalledAt: *t.CalledAt, Recall: t.RecallCount > 0,
	}
}

type queueSummary struct {
	BranchID         int              `json:"branch_id"`
	ServiceID        int              `json:"service_id"`
	WaitingCount     int              `json:"waiting_count"`
	EstimatedWaitSec *int             `json:"estimated_wait_sec"` // no estimate yet: always null
	NextTickets      []db.TicketTable `json:"next_tickets"`
	LastCall         *recentCall      `json:"last_call"`
}

type playlistItem struct {
	Ad       db.AdTable `json:"ad"`
	Weight   int        `json:"weight"`
	Schedule any        `json:"schedule"` // the ad's start_at/end_at already apply
}

// playlist is every ad playing now, in order: there are no playlists yet,
// so every display gets the same one.
type playlist struct {
	ID        int            `json:"id"`
	Name      string         `json:"name"`
	UpdatedAt time.Time      `json:"updated_at"`
	Items     []playlistItem `json:"items"`
}

type live struct {
	ServerTime         time.Time         `json:"server_time"`
	Branch             branch            `json:"branch"`
	Services           []db.ServiceTable `json:"services"`
	PriorityCategories []any             `json:"priority_categories"`
	Counters           []any             `json:"counters"`
	Queues             []queueSummary    `json:"queues"`
	RecentCalls        []recentCall      `json:"recent_calls"`
	Settings           map[string]any    `json:"settings"`
	Texts              map[string]any    `json:"texts"`
	Assets             []any             `json:"assets"`
	Display            *db.DisplayTable  `json:"display,omitempty"`
	Playlist           *playlist         `json:"playlist,omitempty"`
	// any, so they are left out for other clients but sent as [] when empty.
	Displays any `json:"displays,omitempty"`
	Commands any `json:"commands,omitempty"`
}

var liveClients = []string{"dashboard", "display", "kiosk", "counter"}

// Live answers everything a client shows, in one read. Clients read it when
// /events opens, after each event and after a reconnect; it replaces their
// state.
//
//   - dashboard, counter: Bearer token required. dashboard also gets displays.
//   - kiosk: public.
//   - display: public, with display_key (1-128 characters). An unknown key
//     registers a new display (headers X-Device-Name, X-App-Version). It
//     also gets its own record, the playlist, and its pending commands,
//     each once.
//
// GET /live?client=dashboard|display|kiosk|counter[&branch_id=1][&display_key=]
func (v *SystemView) Live(w http.ResponseWriter, req *http.Request) {
	query := req.URL.Query()
	client := query.Get("client")
	if err := (serializers.FieldSerializerMap{
		"client": &serializers.StringSerializer{Value: client, Serialize: func(s *serializers.StringSerializer) {
			s.OneOf(liveClients...)
		}},
	}).MapSerialize(); err != nil {
		invalid(w, err)
		return
	}
	if b := query.Get("branch_id"); b != "" && b != "1" {
		notFound(w, "branch not found")
		return
	}
	if client == "dashboard" || client == "counter" {
		if _, ok := authenticate(w, req); !ok {
			return
		}
	}
	var key string
	if client == "display" {
		var ok bool
		if key, ok = validDisplayKey(w, "display_key", query.Get("display_key")); !ok {
			return
		}
	}

	res, err := readLive(client, key, req.Header)
	if err != nil {
		internalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func readLive(client, key string, header http.Header) (*live, error) {
	res := &live{
		ServerTime:         time.Now(),
		Branch:             branch{ID: db.MainBranchID, Code: "main", Name: "Main", Timezone: shared.Timezone(), Active: true},
		PriorityCategories: []any{},
		Counters:           []any{},
		Settings:           map[string]any{},
		Texts:              map[string]any{},
		Assets:             []any{},
	}

	var err error
	if res.Services, err = db.Service.ListActive(); err != nil {
		return nil, err
	}

	calls, err := db.Ticket.RecentCalls(recentCallsLimit)
	if err != nil {
		return nil, err
	}
	res.RecentCalls = make([]recentCall, len(calls))
	for i, t := range calls {
		res.RecentCalls[i] = toRecentCall(t)
	}

	counts, err := db.Ticket.WaitingCounts()
	if err != nil {
		return nil, err
	}
	res.Queues = make([]queueSummary, len(res.Services))
	for i, s := range res.Services {
		q := queueSummary{BranchID: db.MainBranchID, ServiceID: s.ID, WaitingCount: counts[s.ID]}
		if q.NextTickets, err = db.Ticket.Waiting(int64(s.ID), nextTicketsLimit); err != nil {
			return nil, err
		}
		if i := slices.IndexFunc(res.RecentCalls, func(c recentCall) bool { return c.ServiceID == s.ID }); i >= 0 {
			q.LastCall = &res.RecentCalls[i]
		}
		res.Queues[i] = q
	}

	switch client {
	case "dashboard":
		displays, err := displaysWithStatus()
		if err != nil {
			return nil, err
		}
		res.Displays = displays
	case "display":
		name := header.Get("X-Device-Name")
		if name == "" || len(name) > 100 {
			name = key
		}
		appVersion := header.Get("X-App-Version")
		if len(appVersion) > 50 {
			appVersion = ""
		}
		if res.Display, err = db.Display.Register(key, name, appVersion); err != nil {
			return nil, err
		}
		withStatus(res.Display)
		commands, err := db.DisplayCommand.Take(res.Display.ID)
		if err != nil {
			return nil, err
		}
		res.Commands = commands
		if res.Playlist, err = currentPlaylist(); err != nil {
			return nil, err
		}
	}
	return res, nil
}

func currentPlaylist() (*playlist, error) {
	ads, err := db.Ad.Playing()
	if err != nil {
		return nil, err
	}
	p := &playlist{ID: 1, Name: "default", Items: make([]playlistItem, len(ads))}
	for i, a := range ads {
		p.Items[i] = playlistItem{Ad: a, Weight: 1}
		if a.CreatedAt.After(p.UpdatedAt) {
			p.UpdatedAt = a.CreatedAt
		}
	}
	return p, nil
}
