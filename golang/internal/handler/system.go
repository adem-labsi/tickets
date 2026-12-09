package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/settings"
	"ticket/internal/shared"
)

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

// resolved_item is a playlist item with its ad, for displays.
type resolved_item struct {
	Ad           db.Ad_table           `json:"ad"`
	Duration_sec *int                  `json:"duration_sec"`
	Weight       int                   `json:"weight"`
	Schedule     *db.Playlist_schedule `json:"schedule"`
}

// resolved_playlist is what a display plays (contract ResolvedPlaylist):
// it evaluates weight and schedule itself, with the server time.
type resolved_playlist struct {
	ID         int             `json:"id"`
	Name       string          `json:"name"`
	Updated_at time.Time       `json:"updated_at"`
	Items      []resolved_item `json:"items"`
}

type live struct {
	Server_time         time.Time                    `json:"server_time"`
	Branch              db.Branch_table              `json:"branch"`
	Services            []db.Service_table           `json:"services"`
	Priority_categories []db.Priority_category_table `json:"priority_categories"`
	Counters            []db.Counter_table           `json:"counters"`
	Queues              []queue_summary              `json:"queues"`
	Recent_calls        []recent_call                `json:"recent_calls"`
	Settings            map[string]any               `json:"settings"`
	Texts               map[string]map[string]string `json:"texts"`
	Assets              []db.Asset_table             `json:"assets"`
	Display             *db.Display_table            `json:"display,omitempty"`
	// any: left out for other clients, null or [] when empty for theirs.
	Playlist any `json:"playlist,omitempty"`
	Displays any `json:"displays,omitempty"`
	Commands any `json:"commands,omitempty"`
}

var live_clients = []string{"dashboard", "display", "kiosk", "counter"}

// Live answers everything a client shows for one branch, in one read.
// Clients read it when /events opens, after each event and after a
// reconnect; it replaces their state.
//
//   - dashboard, counter: Bearer token; the user must have access to the
//     branch. dashboard also gets displays.
//   - kiosk: no auth.
//   - display: no auth, display_key (1-128 characters). An unknown key
//     registers a new display of the branch (headers X-Device-Name,
//     X-App-Version); a key of another branch gives 409 display_key_taken.
//     It also gets its record, its playlist and its pending commands, each
//     once; its settings include its layout_overrides.
//
// settings and texts are the ones the client's audience sees.
// GET /live?client=&branch_id=&display_key=
func (v *System_view) Live(w http.ResponseWriter, req *http.Request) {
	q := req.URL.Query()
	client := q.Get("client")
	if !slices.Contains(live_clients, client) {
		invalid_field(w, "client", "not_in_options", "dashboard, display, kiosk or counter")
		return
	}
	if client == "dashboard" || client == "counter" {
		u, ok := authenticate(w, req)
		if !ok {
			return
		}
		if client == "dashboard" && u.Role == auth.Role_agent {
			forbidden(w, "agents use client=counter")
			return
		}
		req = req.WithContext(with_user(req, u))
	}
	key := ""
	if client == "display" {
		key = strings.TrimSpace(q.Get("display_key"))
		if key == "" || len(key) > max_display_key {
			invalid_field(w, "display_key", "out_of_range", "1-128 characters")
			return
		}
	}
	b, ok := resolve_branch(w, req)
	if !ok {
		return
	}
	if client == "display" {
		d, err := db.Display.By_key(key)
		if err != nil {
			internal_error(w, err)
			return
		}
		if d != nil && d.Branch_id != b.ID {
			conflict(w, code_display_key_taken, "this display key belongs to another branch", nil)
			return
		}
	}
	res, err := read_live(client, b, key, req.Header)
	if err != nil {
		internal_error(w, err)
		return
	}
	write_json(w, http.StatusOK, res)
}

func read_live(client string, b db.Branch_table, key string, header http.Header) (*live, error) {
	res := &live{Server_time: time.Now(), Branch: b, Settings: settings.Effective(client, b.ID, 0),
		Texts: settings.Effective_texts(client, b.ID)}
	var err error
	if res.Services, err = db.Service.List(true); err != nil {
		return nil, err
	}
	if res.Priority_categories, err = db.Priority_category.List(true); err != nil {
		return nil, err
	}
	if res.Counters, err = db.Counter.List(b.ID, true); err != nil {
		return nil, err
	}
	if res.Assets, err = db.Asset.List(""); err != nil {
		return nil, err
	}
	if res.Queues, res.Recent_calls, err = queues(b, res.Services); err != nil {
		return nil, err
	}
	switch client {
	case "dashboard":
		displays, err := displays_with_status(b.ID)
		if err != nil {
			return nil, err
		}
		res.Displays = displays
	case "display":
		if err := read_display(res, b, key, header); err != nil {
			return nil, err
		}
	}
	return res, nil
}

// read_display registers the display and adds its record, playlist, layout
// overrides and pending commands.
func read_display(res *live, b db.Branch_table, key string, header http.Header) error {
	name := strings.TrimSpace(header.Get("X-Device-Name"))
	if name == "" || len(name) > 100 {
		name = key
	}
	version := strings.TrimSpace(header.Get("X-App-Version"))
	if len(version) > 50 {
		version = ""
	}
	d, err := db.Display.Register(b.ID, key, name, version)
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

	var playlist *resolved_playlist
	if d.Playlist_id != nil {
		p, err := db.Playlist.By_id(*d.Playlist_id)
		if err != nil {
			return err
		}
		if p != nil {
			playlist = &resolved_playlist{ID: p.ID, Name: p.Name, Updated_at: p.Updated_at, Items: []resolved_item{}}
			for _, it := range p.Items {
				a, err := db.Ad.By_id(it.Ad_id)
				if err != nil {
					return err
				}
				if a != nil {
					playlist.Items = append(playlist.Items, resolved_item{*a, it.Duration_sec, it.Weight, it.Schedule})
				}
			}
		}
	}
	res.Playlist = playlist
	return nil
}

// with_user returns the request context carrying the user.
func with_user(req *http.Request, u *db.User_table) context.Context {
	return context.WithValue(req.Context(), ctx_key{}, u)
}
