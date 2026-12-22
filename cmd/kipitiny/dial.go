package main

import (
	"context"
	"io"
	"net"
)

// dial carries a TCP connection to addr over in and out, until either side
// ends it. It only fails when addr takes no connection.
func dial(addr string, in io.Reader, out io.Writer) error {
	ctx, cancel := context.WithTimeout(context.Background(), probeTimeout)
	defer cancel()
	conn, err := new(net.Dialer).DialContext(ctx, "tcp", addr)
	if err != nil {
		return err
	}
	go func() {
		_, _ = io.Copy(conn, in)
		conn.Close()
	}()
	_, _ = io.Copy(out, conn)
	return nil
}
