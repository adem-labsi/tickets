// Package events pushes database changes to clients over Server-Sent Events.
// Postgres triggers NOTIFY with the changed table name; every connected
// client receives it as an SSE event and refetches what it shows.
package events

import (
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/lib/pq"

	"ticket/internal/db"
	"ticket/internal/handler"
	"ticket/internal/status"
)

type hub struct {
	mu      sync.Mutex
	clients map[chan string]struct{}
}

var h = &hub{clients: map[chan string]struct{}{}}

func (h *hub) add() chan string {
	ch := make(chan string, 16)
	h.mu.Lock()
	h.clients[ch] = struct{}{}
	h.mu.Unlock()
	return ch
}

func (h *hub) remove(ch chan string) {
	h.mu.Lock()
	delete(h.clients, ch)
	h.mu.Unlock()
}

// broadcast sends to every client; a client too slow to keep up misses the
// event rather than blocking everyone.
func (h *hub) broadcast(event string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.clients {
		select {
		case ch <- event:
		default:
		}
	}
}

// Start listens on the Postgres notify channel in the background.
func Start() {
	l := pq.NewListener(db.DSN, time.Second, time.Minute, func(ev pq.ListenerEventType, err error) {
		if err != nil {
			log.Println("events listener:", err)
		}
	})
	if err := l.Listen(db.NotifyChannel); err != nil {
		log.Fatal("events listen: ", err)
	}
	go func() {
		for {
			select {
			case n := <-l.Notify:
				if n == nil {
					// Reconnected: notifications may have been missed, so
					// tell clients to refresh everything.
					for _, table := range []string{"tickets", "ads", "services"} {
						h.broadcast(table)
					}
					continue
				}
				h.broadcast(n.Extra)
			case <-time.After(90 * time.Second):
				go l.Ping()
			}
		}
	}()
}

// Stream is the SSE endpoint. Event names are table names ("tickets", "ads",
// "services"); data is empty. A comment line is sent every 25 s so proxies
// keep the connection open.
//
// A Monitor Preview connects with ?monitor=<name> so it shows up as
// connected in /status for as long as the stream stays open.
// GET /events[?monitor=<name>]
func Stream(w http.ResponseWriter, r *http.Request) {
	if name := r.URL.Query().Get("monitor"); r.URL.Query().Has("monitor") {
		name = strings.TrimSpace(name)
		if name == "" || len(name) > 50 {
			handler.WriteError(w, http.StatusBadRequest, "monitor: name must be 1-50 characters")
			return
		}
		addr := r.RemoteAddr
		if host, _, err := net.SplitHostPort(addr); err == nil {
			addr = host
		}
		defer status.MonitorConnected(name, addr)()
	}

	rc := http.NewResponseController(w)
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	if err := rc.Flush(); err != nil {
		return
	}

	ch := h.add()
	defer h.remove(ch)
	keepAlive := time.NewTicker(25 * time.Second)
	defer keepAlive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case event := <-ch:
			fmt.Fprintf(w, "event: %s\ndata:\n\n", event)
		case <-keepAlive.C:
			fmt.Fprint(w, ": keep-alive\n\n")
		}
		if err := rc.Flush(); err != nil {
			return
		}
	}
}
