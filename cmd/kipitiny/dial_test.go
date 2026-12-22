package main

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDial(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "hello") }))
	defer srv.Close()
	addr := strings.TrimPrefix(srv.URL, "http://")

	in, send := io.Pipe()
	defer send.Close()
	go func() { _, _ = io.WriteString(send, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n") }()
	var out strings.Builder
	// The server ends the connection, stdin is still open.
	if err := dial(addr, in, &out); err != nil || !strings.HasSuffix(out.String(), "hello") {
		t.Errorf("got %q, %v", out.String(), err)
	}
	// Stdin ends it.
	if err := dial(addr, strings.NewReader(""), io.Discard); err != nil {
		t.Error(err)
	}

	l, _ := net.Listen("tcp", "127.0.0.1:0")
	closed := l.Addr().String()
	l.Close()
	if dial(closed, strings.NewReader(""), io.Discard) == nil {
		t.Error("connected to a closed port")
	}
}
