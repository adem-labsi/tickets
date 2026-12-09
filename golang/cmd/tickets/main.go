package main

import (
	"log"
	"net/http"
	"os"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/events"
	"ticket/internal/handler"
	"ticket/internal/media"
	"ticket/internal/queue"
	"ticket/internal/settings"
	"ticket/internal/status"
)

func main() {
	db.Setup()
	auth.Ensure_admin()
	media.Setup()
	settings.Setup() // before events.Start: it hooks into the listener
	events.Start()
	status.Start()
	queue.Start()

	// Roles, lowest first: viewer, agent, branch_manager, bank_admin, superadmin.
	any_user := func(h http.HandlerFunc) http.HandlerFunc { return handler.Require(h, "") }
	staff := handler.Staff // every role but agent
	manager := func(h http.HandlerFunc) http.HandlerFunc { return handler.Require(h, auth.Role_branch_manager) }
	admin := func(h http.HandlerFunc) http.HandlerFunc { return handler.Require(h, auth.Role_bank_admin) }
	public := handler.Optional_user // devices; a token narrows to the user's branches

	// System
	http.HandleFunc("GET /health", handler.System.Health)
	http.HandleFunc("GET /live", handler.System.Live)
	http.HandleFunc("GET /events", handler.Event.Stream)
	http.HandleFunc("GET /status", admin(handler.Status.Get))
	http.HandleFunc("GET /status/stream", admin(handler.Status.Stream))

	// Auth and users
	http.HandleFunc("POST /auth/login", handler.Auth.Login)
	http.HandleFunc("POST /auth/logout", any_user(handler.Auth.Logout))
	http.HandleFunc("GET /auth/me", any_user(handler.Auth.Me))
	http.HandleFunc("GET /users", admin(handler.User.List))
	http.HandleFunc("POST /users", admin(handler.User.Create))
	http.HandleFunc("PATCH /users/{id}", admin(handler.User.Update))
	http.HandleFunc("DELETE /users/{id}", admin(handler.User.Delete))
	http.HandleFunc("GET /agents", staff(handler.User.Agents))

	// Branches
	http.HandleFunc("GET /branches", public(handler.Branch.List))
	http.HandleFunc("POST /branches", admin(handler.Branch.Create))
	http.HandleFunc("GET /branches/{id}", public(handler.Branch.Get))
	http.HandleFunc("PATCH /branches/{id}", admin(handler.Branch.Update))
	http.HandleFunc("GET /branches/{id}/status", handler.Branch.Status)

	// Services and priority categories (bank-wide)
	http.HandleFunc("GET /services", public(handler.Service.List))
	http.HandleFunc("POST /services", admin(handler.Service.Create))
	http.HandleFunc("GET /services/{id}", any_user(handler.Service.Get))
	http.HandleFunc("PATCH /services/{id}", admin(handler.Service.Update))
	http.HandleFunc("DELETE /services/{id}", admin(handler.Service.Delete))
	http.HandleFunc("POST /services/{id}/reset", manager(handler.Service.Reset))
	http.HandleFunc("GET /priority-categories", public(handler.Priority.List))
	http.HandleFunc("POST /priority-categories", admin(handler.Priority.Create))
	http.HandleFunc("PATCH /priority-categories/{id}", admin(handler.Priority.Update))
	http.HandleFunc("DELETE /priority-categories/{id}", admin(handler.Priority.Delete))

	// Counters and their actions (the counter's agent, or branch_manager+)
	http.HandleFunc("GET /counters", any_user(handler.Counter.List))
	http.HandleFunc("POST /counters", admin(handler.Counter.Create))
	http.HandleFunc("GET /counters/{id}", any_user(handler.Counter.Get))
	http.HandleFunc("PATCH /counters/{id}", admin(handler.Counter.Update))
	http.HandleFunc("DELETE /counters/{id}", admin(handler.Counter.Delete))
	http.HandleFunc("POST /counters/{id}/open", any_user(handler.Counter.Open))
	http.HandleFunc("POST /counters/{id}/pause", any_user(handler.Counter.Pause))
	http.HandleFunc("POST /counters/{id}/close", any_user(handler.Counter.Close))
	http.HandleFunc("POST /counters/{id}/call-next", any_user(handler.Counter.Call_next))
	http.HandleFunc("POST /counters/{id}/call-ticket", any_user(handler.Counter.Call_ticket))
	http.HandleFunc("POST /counters/{id}/recall", any_user(handler.Counter.Recall))
	http.HandleFunc("POST /counters/{id}/start", any_user(handler.Counter.Start))
	http.HandleFunc("POST /counters/{id}/complete", any_user(handler.Counter.Complete))
	http.HandleFunc("POST /counters/{id}/miss", any_user(handler.Counter.Miss))
	http.HandleFunc("POST /counters/{id}/transfer", any_user(handler.Counter.Transfer))

	// Tickets and queues
	http.HandleFunc("POST /tickets", handler.Ticket.Issue)
	http.HandleFunc("GET /tickets", any_user(handler.Ticket.List))
	http.HandleFunc("GET /tickets/{id}", any_user(handler.Ticket.Get))
	http.HandleFunc("POST /tickets/{id}/cancel", manager(handler.Ticket.Cancel))
	http.HandleFunc("GET /queues", public(handler.Ticket.Queues))

	// Settings, texts, assets, client profile
	http.HandleFunc("GET /settings/schema", any_user(handler.Setting.Schema))
	http.HandleFunc("GET /settings", staff(handler.Setting.Get))
	http.HandleFunc("PATCH /settings", admin(handler.Setting.Update))
	http.HandleFunc("GET /texts/catalog", any_user(handler.Text.Catalog))
	http.HandleFunc("GET /texts", staff(handler.Text.Get))
	http.HandleFunc("PATCH /texts", admin(handler.Text.Update))
	http.HandleFunc("GET /assets", any_user(handler.Asset.List))
	http.HandleFunc("POST /assets", admin(handler.Asset.Create))
	http.HandleFunc("GET /assets/{id}", any_user(handler.Asset.Get))
	http.HandleFunc("DELETE /assets/{id}", admin(handler.Asset.Delete))
	http.HandleFunc("GET /assets/{id}/file", handler.Asset.File)
	http.HandleFunc("GET /client-profile/export", admin(handler.Profile.Export))
	http.HandleFunc("POST /client-profile/import", admin(handler.Profile.Import))

	// Displays, ads, playlists
	http.HandleFunc("GET /displays", staff(handler.Display.List))
	http.HandleFunc("GET /displays/{id}", staff(handler.Display.Get))
	http.HandleFunc("PATCH /displays/{id}", manager(handler.Display.Update))
	http.HandleFunc("DELETE /displays/{id}", manager(handler.Display.Delete))
	http.HandleFunc("POST /displays/{id}/command", manager(handler.Display.Command))
	http.HandleFunc("GET /ads", staff(handler.Ad.List))
	http.HandleFunc("POST /ads", manager(handler.Ad.Create))
	http.HandleFunc("DELETE /ads/{id}", manager(handler.Ad.Delete))
	http.HandleFunc("GET /ads/{id}/file", handler.Ad.File)
	http.HandleFunc("GET /playlists", staff(handler.Playlist.List))
	http.HandleFunc("POST /playlists", manager(handler.Playlist.Create))
	http.HandleFunc("GET /playlists/{id}", staff(handler.Playlist.Get))
	http.HandleFunc("PATCH /playlists/{id}", manager(handler.Playlist.Update))
	http.HandleFunc("DELETE /playlists/{id}", manager(handler.Playlist.Delete))

	// Statistics and audit
	http.HandleFunc("GET /stats/summary", staff(handler.Stats.Summary))
	http.HandleFunc("GET /stats/timeseries", staff(handler.Stats.Timeseries))
	http.HandleFunc("GET /stats/breakdown", staff(handler.Stats.Breakdown))
	http.HandleFunc("GET /stats/export", staff(handler.Stats.Export))
	http.HandleFunc("GET /audit", manager(handler.Audit.List))

	// Development only (dashboard e2e tests): never set on an installed system.
	if os.Getenv("BQ_DEV_ENDPOINTS") == "1" {
		log.Println("WARNING: BQ_DEV_ENDPOINTS=1, the /_test/ endpoints can empty the database")
		http.HandleFunc("POST /_test/reset", handler.Dev.Reset)
		http.HandleFunc("POST /_test/drop-streams", handler.Dev.Drop_streams)
		http.HandleFunc("POST /_test/profile/{name}", handler.Dev.Profile)
	}

	log.Println("Server is running on http://localhost:8080")
	log.Fatal(http.ListenAndServe(":8080", nil))
}
