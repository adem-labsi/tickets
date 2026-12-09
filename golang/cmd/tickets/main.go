package main

import (
	"log"
	"net/http"

	"ticket/internal/auth"
	"ticket/internal/db"
	"ticket/internal/events"
	"ticket/internal/handler"
	"ticket/internal/media"
	"ticket/internal/status"
)

func main() {
	db.Setup()
	auth.EnsureAdmin()
	media.Setup()
	events.Start()
	status.Start()

	admin := func(h http.HandlerFunc) http.HandlerFunc { return handler.Require(h, auth.RoleAdmin) }
	staff := func(h http.HandlerFunc) http.HandlerFunc {
		return handler.Require(h, auth.RoleAdmin, auth.RoleGuichet)
	}

	// System (public): clock, and everything a client shows in one read
	http.HandleFunc("GET /health", handler.System.Health)
	http.HandleFunc("GET /live", handler.System.Live)

	// Kiosk (public)
	http.HandleFunc("GET /ticket/reserve/{id}", handler.Ticket.Reserve)
	http.HandleFunc("GET /services", handler.Service.List)

	// Auth
	http.HandleFunc("POST /auth/login", handler.Auth.Login)
	http.HandleFunc("POST /auth/logout", staff(handler.Auth.Logout))
	http.HandleFunc("GET /auth/me", staff(handler.Auth.Me))

	// User management
	http.HandleFunc("GET /users", admin(handler.User.List))
	http.HandleFunc("POST /users", admin(handler.User.Create))
	http.HandleFunc("PUT /users/{id}", admin(handler.User.Update))
	http.HandleFunc("DELETE /users/{id}", admin(handler.User.Delete))

	// Ghuchet
	http.HandleFunc("GET /services/{id}/queue", staff(handler.Service.Queue))
	http.HandleFunc("POST /services/{id}/queue/next", staff(handler.Service.CallNext))
	http.HandleFunc("POST /tickets/{id}/recall", staff(handler.Ticket.Recall))
	http.HandleFunc("PATCH /tickets/{id}", staff(handler.Ticket.Finish))

	// Ads management
	http.HandleFunc("GET /ads", admin(handler.Ad.List))
	http.HandleFunc("POST /ads", admin(handler.Ad.Create))
	http.HandleFunc("PUT /ads/{id}", admin(handler.Ad.Update))
	http.HandleFunc("DELETE /ads/{id}", admin(handler.Ad.Delete))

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
