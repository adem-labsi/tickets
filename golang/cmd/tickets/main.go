package main

import (
	"log"
	"net/http"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/events"
	"ticket/internal/handler"
	"ticket/internal/media"
	"ticket/internal/settings"
	"ticket/internal/status"
)

func main() {
	db.Setup()
	auth.Ensure_admin()
	media.Setup()
	events.Start()
	settings.Setup()
	status.Start()

	admin := func(h http.HandlerFunc) http.HandlerFunc { return handler.Require(h, auth.Role_admin) }
	staff := func(h http.HandlerFunc) http.HandlerFunc {
		return handler.Require(h, auth.Role_admin, auth.Role_guichet)
	}

	// System (public): clock, and everything a client shows in one read
	http.HandleFunc("GET /health", handler.System.Health)
	http.HandleFunc("GET /live", handler.System.Live)

	// Kiosk (public)
	http.HandleFunc("GET /services", handler.Service.List)
	http.HandleFunc("POST /tickets", handler.Ticket.Issue)
	http.HandleFunc("GET /tickets/{id}", handler.Ticket.Get)

	// Auth
	http.HandleFunc("POST /auth/login", handler.Auth.Login)
	http.HandleFunc("POST /auth/logout", staff(handler.Auth.Logout))
	http.HandleFunc("GET /auth/me", staff(handler.Auth.Me))

	// User management
	http.HandleFunc("GET /users", admin(handler.User.List))
	http.HandleFunc("POST /users", admin(handler.User.Create))
	http.HandleFunc("PUT /users/{id}", admin(handler.User.Update))
	http.HandleFunc("DELETE /users/{id}", admin(handler.User.Delete))

	// Branch, services, priority categories, counters (admin setup)
	http.HandleFunc("GET /branch", staff(handler.Branch.Get))
	http.HandleFunc("PATCH /branch", admin(handler.Branch.Update))
	http.HandleFunc("POST /services", admin(handler.Service.Create))
	http.HandleFunc("PATCH /services/{id}", admin(handler.Service.Update))
	http.HandleFunc("DELETE /services/{id}", admin(handler.Service.Delete))
	http.HandleFunc("GET /priority-categories", staff(handler.Priority.List))
	http.HandleFunc("POST /priority-categories", admin(handler.Priority.Create))
	http.HandleFunc("PATCH /priority-categories/{id}", admin(handler.Priority.Update))
	http.HandleFunc("GET /counters", staff(handler.Counter.List))
	http.HandleFunc("POST /counters", admin(handler.Counter.Create))
	http.HandleFunc("PATCH /counters/{id}", admin(handler.Counter.Update))

	// Ghuchet: counters and the queue
	http.HandleFunc("POST /counters/{id}/open", staff(handler.Counter.Open))
	http.HandleFunc("POST /counters/{id}/pause", staff(handler.Counter.Pause))
	http.HandleFunc("POST /counters/{id}/close", staff(handler.Counter.Close))
	http.HandleFunc("POST /counters/{id}/call-next", staff(handler.Counter.Call_next))
	http.HandleFunc("GET /services/{id}/queue", staff(handler.Service.Queue))
	http.HandleFunc("POST /services/{id}/queue/next", staff(handler.Service.Call_next))
	http.HandleFunc("POST /tickets/{id}/recall", staff(handler.Ticket.Recall))
	http.HandleFunc("PATCH /tickets/{id}", staff(handler.Ticket.Finish))

	// Settings, UI texts, branding assets
	http.HandleFunc("GET /settings", admin(handler.Setting.List))
	http.HandleFunc("PATCH /settings", admin(handler.Setting.Update))
	http.HandleFunc("GET /texts", admin(handler.Text.List))
	http.HandleFunc("PATCH /texts", admin(handler.Text.Update))
	http.HandleFunc("GET /assets", admin(handler.Asset.List))
	http.HandleFunc("POST /assets", admin(handler.Asset.Create))
	http.HandleFunc("DELETE /assets/{id}", admin(handler.Asset.Delete))

	// Ads and playlists
	http.HandleFunc("GET /ads", admin(handler.Ad.List))
	http.HandleFunc("POST /ads", admin(handler.Ad.Create))
	http.HandleFunc("PUT /ads/{id}", admin(handler.Ad.Update))
	http.HandleFunc("DELETE /ads/{id}", admin(handler.Ad.Delete))
	http.HandleFunc("GET /playlists", admin(handler.Playlist.List))
	http.HandleFunc("POST /playlists", admin(handler.Playlist.Create))
	http.HandleFunc("PATCH /playlists/{id}", admin(handler.Playlist.Update))
	http.HandleFunc("DELETE /playlists/{id}", admin(handler.Playlist.Delete))

	// Displays (Monitor Preview): registered by their /live reads
	http.HandleFunc("GET /displays", admin(handler.Display.List))
	http.HandleFunc("PATCH /displays/{id}", admin(handler.Display.Update))
	http.HandleFunc("DELETE /displays/{id}", admin(handler.Display.Delete))
	http.HandleFunc("POST /displays/{id}/command", admin(handler.Display.Command))

	// Monitor Preview (public, read only)
	http.HandleFunc("GET /monitor/tickets", handler.Monitor.Tickets)
	http.HandleFunc("GET /monitor/ads", handler.Monitor.Ads)

	// Live updates (public). Displays add ?monitor=<display key>.
	http.HandleFunc("GET /events", handler.Event.Stream)

	// Apps status + connected displays
	http.HandleFunc("GET /status", admin(handler.Status.Get))
	http.HandleFunc("GET /status/stream", admin(handler.Status.Stream))

	log.Println("Server is running on http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
