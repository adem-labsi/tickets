package handler

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"ticket/internal/db"
	"ticket/internal/queue"
	"ticket/internal/serializers"
	"ticket/internal/settings"
	"ticket/internal/shared"
)

// recent_calls_limit is how many calls /live returns: a display announces the
// calls it didn't have in its previous read.
const recent_calls_limit = 20

// next_tickets_limit is how many waiting tickets each queue in /live shows.
const next_tickets_limit = 20

// Health is a liveness check. The installed system has no NTP: clients set
// their clock from server_time.
// GET /health
func (v *System_view) Health(w http.ResponseWriter, req *http.Request) {
	write_json(w, http.StatusOK, struct {
		Status      string    `json:"status"`
		Version     string    `json:"version"`
		Server_time time.Time `json:"server_time"`
	}{"ok", shared.Version, time.Now()})
}

type recent_call struct {
	Ticket_id      int64     `json:"ticket_id"`
	Number         string    `json:"number"` // as printed and shown, e.g. "A-012"
	Service_id     int       `json:"service_id"`
	Counter_id     int       `json:"counter_id"`
	Counter_number int       `json:"counter_number"`
	Called_at      time.Time `json:"called_at"`
	Recall         bool      `json:"recall"`
}

func to_recent_call(t db.Ticket_table) recent_call {
	c := recent_call{Ticket_id: t.ID, Number: t.Code, Service_id: t.Service_id,
		Called_at: *t.Called_at, Recall: t.Recall_count > 0}
	if t.Counter_id != nil { // every called ticket has one
		c.Counter_id, c.Counter_number = *t.Counter_id, *t.Counter_number
	}
	return c
}

type queue_summary struct {
	Branch_id          int               `json:"branch_id"`
	Service_id         int               `json:"service_id"`
	Waiting_count      int               `json:"waiting_count"`
	Estimated_wait_sec int               `json:"estimated_wait_sec"` // for a ticket issued now
	Next_tickets       []db.Ticket_table `json:"next_tickets"`
	Last_call          *recent_call      `json:"last_call"` // null = nobody called today
}

type live struct {
	Server_time         time.Time                    `json:"server_time"`
	Branch              *db.Branch_table             `json:"branch"`
	Closed              string                       `json:"closed"` // why no ticket is issued now, "" = open
	Services            []db.Service_table           `json:"services"`
	Priority_categories []db.Priority_category_table `json:"priority_categories"`
	Counters            []db.Counter_table           `json:"counters"`
	Queues              []queue_summary              `json:"queues"`
	Recent_calls        []recent_call                `json:"recent_calls"`
	Settings            map[string]any               `json:"settings"`
	Texts               map[string]map[string]string `json:"texts"`
	Assets              []db.Asset_table             `json:"assets"`
	Display             *db.Display_table            `json:"display,omitempty"`
	Playlist            *db.Playlist_table           `json:"playlist,omitempty"`
	// any, so they are left out for other clients but sent as [] when empty.
	Displays any `json:"displays,omitempty"`
	Commands any `json:"commands,omitempty"`
}

var live_clients = []string{"dashboard", "display", "kiosk", "counter"}

// Live answers everything a client shows, in one read. Clients read it when
// /events opens, after each event and after a reconnect; it replaces their
// state.
//
//   - dashboard, counter: Bearer token required. dashboard also gets displays.
//   - kiosk: public.
//   - display: public, with display_key (1-128 characters). An unknown key
//     registers a new display (headers X-Device-Name, X-App-Version). It
//     also gets its own record, its playlist (the items whose ad plays
//     now, with the ad), and its pending commands, each once. Its settings
//     include its layout_overrides.
//
// settings and texts are the ones the client's audience sees.
// GET /live?client=dashboard|display|kiosk|counter[&branch_id=1][&display_key=]
func (v *System_view) Live(w http.ResponseWriter, req *http.Request) {
	query := req.URL.Query()
	client := query.Get("client")
	if err := (serializers.Field_serializer_map{
		"client": &serializers.String_serializer{Value: client, Serialize: func(s *serializers.String_serializer) {
			s.One_of(live_clients...)
		}},
	}).Map_serialize(); err != nil {
		invalid(w, err)
		return
	}
	if b := query.Get("branch_id"); b != "" && b != "1" {
		not_found(w, "branch not found")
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
		if key, ok = valid_display_key(w, "display_key", query.Get("display_key")); !ok {
			return
		}
	}

	res, err := read_live(client, key, req.Header)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, res)
}

func read_live(client, key string, header http.Header) (*live, error) {
	res := &live{Server_time: time.Now(), Settings: settings.Effective(client), Texts: settings.Effective_texts(client)}
	var err error
	if res.Branch, err = db.Branch.Main(); err != nil {
		return nil, err
	}
	res.Closed = queue.Closed(res.Server_time, res.Branch.Timezone)
	if res.Services, err = db.Service.List_active(); err != nil {
		return nil, err
	}
	if res.Priority_categories, err = db.Priority_category.List(true); err != nil {
		return nil, err
	}
	if res.Counters, err = db.Counter.List(true); err != nil {
		return nil, err
	}
	if res.Assets, err = db.Asset.List(); err != nil {
		return nil, err
	}

	calls, err := db.Ticket.Recent_calls(recent_calls_limit)
	if err != nil {
		return nil, err
	}
	res.Recent_calls = make([]recent_call, len(calls))
	for i, t := range calls {
		res.Recent_calls[i] = to_recent_call(t)
	}

	counts, err := db.Ticket.Waiting_counts()
	if err != nil {
		return nil, err
	}
	est, err := queue.New_estimator()
	if err != nil {
		return nil, err
	}
	by_priority := queue.By_priority()
	res.Queues = make([]queue_summary, len(res.Services))
	for i, s := range res.Services {
		q := queue_summary{Branch_id: db.Main_branch_id, Service_id: s.ID, Waiting_count: counts[s.ID],
			Estimated_wait_sec: est.Wait_sec(s.ID, counts[s.ID]+1)}
		if q.Next_tickets, err = db.Ticket.Waiting(int64(s.ID), by_priority, next_tickets_limit); err != nil {
			return nil, err
		}
		est.Annotate(q.Next_tickets, 1)
		if j := slices.IndexFunc(res.Recent_calls, func(c recent_call) bool { return c.Service_id == s.ID }); j >= 0 {
			q.Last_call = &res.Recent_calls[j]
		}
		res.Queues[i] = q
	}

	switch client {
	case "dashboard":
		displays, err := displays_with_status()
		if err != nil {
			return nil, err
		}
		res.Displays = displays
	case "display":
		if err := read_display(res, key, header); err != nil {
			return nil, err
		}
	}
	return res, nil
}

// read_display registers the display and adds its record, playlist, layout
// overrides and pending commands.
func read_display(res *live, key string, header http.Header) error {
	name := strings.TrimSpace(header.Get("X-Device-Name"))
	if name == "" || len(name) > 100 {
		name = key
	}
	app_version := strings.TrimSpace(header.Get("X-App-Version"))
	if len(app_version) > 50 {
		app_version = ""
	}
	d, err := db.Display.Register(key, name, app_version)
	if err != nil {
		return err
	}
	res.Display = with_status(d)

	var overrides map[string]any
	if err := json.Unmarshal(d.Layout_overrides, &overrides); err != nil {
		return err
	}
	for k, v := range overrides {
		res.Settings[k] = v
	}

	commands, err := db.Display_command.Take(d.ID)
	if err != nil {
		return err
	}
	res.Commands = commands

	p, err := db.Playlist.By_id(int64(d.Playlist_id))
	if err != nil {
		return err
	}
	if p != nil {
		playing, err := db.Ad.Playing()
		if err != nil {
			return err
		}
		items := []db.Playlist_item{}
		for _, it := range p.Items {
			i := slices.IndexFunc(playing, func(a db.Ad_table) bool { return a.ID == it.Ad_id })
			if i < 0 {
				continue // ad inactive or outside its dates
			}
			it.Ad = &playing[i]
			items = append(items, it)
		}
		p.Items = items
		res.Playlist = p
	}
	return nil
}
