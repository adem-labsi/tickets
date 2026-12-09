// Package shared has small helpers used by several packages.
package shared

import (
	"net"
	"net/http"
	"os"
	"strings"
)

// Version is the API version, set at build time:
// go build -ldflags "-X ticket/internal/shared.Version=1.2.3"
var Version = "dev"

// Env returns the environment variable key, or def when it is unset or empty.
func Env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// Client_ip is the request's remote address without the port. Behind the
// local nginx (a loopback peer) it is nginx's X-Real-IP header instead.
func Client_ip(r *http.Request) string {
	host := r.RemoteAddr
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	if ip := net.ParseIP(host); ip != nil && ip.IsLoopback() {
		if real := r.Header.Get("X-Real-IP"); real != "" {
			return real
		}
	}
	return host
}

// Timezone is the system's IANA time zone name (TZ, else /etc/localtime),
// or "UTC" when unknown.
func Timezone() string {
	if tz := os.Getenv("TZ"); tz != "" {
		return strings.TrimPrefix(tz, ":")
	}
	if target, err := os.Readlink("/etc/localtime"); err == nil {
		if _, name, ok := strings.Cut(target, "zoneinfo/"); ok {
			return name
		}
	}
	return "UTC"
}
