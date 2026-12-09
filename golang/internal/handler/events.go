package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"ticket/internal/events"
	"ticket/internal/shared"
	"ticket/internal/status"
)

// max_display_key is the longest display key: <machine-id>-<output> is at
// least 34 characters today.
const max_display_key = 128

// keep_alive is how often a comment line is sent so proxies keep a stream open.
const keep_alive = 25 * time.Second

// start_stream sends the event-stream headers and an opening comment.
func start_stream(w http.ResponseWriter) (*http.ResponseController, error) {
	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	// A first line at once: some proxies hold the headers back until the
	// body starts, and the client would not know the stream is open.
	fmt.Fprint(w, ": connected\n\n")
	return rc, rc.Flush()
}

// valid_display_key trims key and checks its length. It writes the error
// response itself and reports whether the caller should go on.
func valid_display_key(w http.ResponseWriter, path, key string) (string, bool) {
	key = strings.TrimSpace(key)
	if key == "" || len(key) > max_display_key {
		invalid_field(w, path, "out_of_range", fmt.Sprintf("must be 1-%d characters", max_display_key))
		return "", false
	}
	return key, true
}

// Stream is the live updates stream (Server-Sent Events). Event names are
// table names (events.Names); data is empty; the client re-reads what it
// shows. Names that change while the client is slow are merged, never lost.
//
// A display connects with ?monitor=<display key>: it is online, in /status
// and in its display record, for as long as the stream stays open, and the
// "displays" event is sent when that changes.
// GET /events[?monitor=<key>]
func (v *Event_view) Stream(w http.ResponseWriter, req *http.Request) {
	if req.URL.Query().Has("monitor") {
		key, ok := valid_display_key(w, "monitor", req.URL.Query().Get("monitor"))
		if !ok {
			return
		}
		disconnect := status.Monitor_connected(key, shared.Client_ip(req))
		events.Broadcast(events.Displays)
		defer func() {
			disconnect()
			events.Broadcast(events.Displays)
		}()
	}

	rc, err := start_stream(w)
	if err != nil {
		return
	}

	sub := events.Subscribe()
	defer sub.Close()
	ticker := time.NewTicker(keep_alive)
	defer ticker.Stop()
	for {
		select {
		case <-req.Context().Done():
			return
		case <-sub.Dropped():
			return
		case <-sub.Wake():
			for _, name := range sub.Take() {
				fmt.Fprintf(w, "event: %s\ndata:\n\n", name)
			}
		case <-ticker.C:
			fmt.Fprint(w, ": keep-alive\n\n")
		}
		if err := rc.Flush(); err != nil {
			return
		}
	}
}

// Get answers which local apps are up and which displays are connected.
// GET /status
func (v *Status_view) Get(w http.ResponseWriter, req *http.Request) {
	write_json(w, http.StatusOK, status.Current())
}

// Stream sends a "status" event with the snapshot now and on every change.
// GET /status/stream
func (v *Status_view) Stream(w http.ResponseWriter, req *http.Request) {
	rc, err := start_stream(w)
	if err != nil {
		return
	}
	wake, unsubscribe := status.Subscribe()
	defer unsubscribe()

	ticker := time.NewTicker(keep_alive)
	defer ticker.Stop()
	for {
		select {
		case <-req.Context().Done():
			return
		case <-wake:
			data, err := json.Marshal(status.Current())
			if err != nil {
				return
			}
			fmt.Fprintf(w, "event: status\ndata: %s\n\n", data)
		case <-ticker.C:
			fmt.Fprint(w, ": keep-alive\n\n")
		}
		if err := rc.Flush(); err != nil {
			return
		}
	}
}
