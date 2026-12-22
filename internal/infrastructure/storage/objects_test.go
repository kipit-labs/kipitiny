package storage

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/minio/minio-go/v7"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// TestObjects browses the S3 server of TestS3.
func TestObjects(t *testing.T) {
	endpoint := os.Getenv("KIPITINY_TEST_S3_ENDPOINT")
	if endpoint == "" {
		t.Skip("KIPITINY_TEST_S3_ENDPOINT not set")
	}
	ctx := t.Context()
	server := domain.ObjectServer{Addr: "127.0.0.1:9000", Region: os.Getenv("KIPITINY_TEST_S3_REGION"),
		AccessKey: os.Getenv("KIPITINY_TEST_S3_ACCESS_KEY"), SecretKey: os.Getenv("KIPITINY_TEST_S3_SECRET_KEY")}
	dial := func(ctx context.Context) (net.Conn, error) { return new(net.Dialer).DialContext(ctx, "tcp", endpoint) }
	o, err := OpenObjects(server, dial)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(o.Close)
	const bucket = "kipitiny-objects"
	if err := o.core.MakeBucket(ctx, bucket, minio.MakeBucketOptions{Region: server.Region}); err != nil {
		if ok, _ := o.core.BucketExists(ctx, bucket); !ok {
			t.Fatal(err)
		}
	}
	if bs, err := o.Buckets(ctx); err != nil || !strings.Contains(func() (s string) {
		for _, b := range bs {
			s += b.Name + " "
		}
		return s
	}(), bucket) {
		t.Fatalf("buckets: %+v %v", bs, err)
	}

	big := strings.Repeat("0123456789abcdef", 1<<21) // 32 MiB: several parts
	for key, body := range map[string]string{"readme é+ .txt": "hello", "photos/a.jpg": "a", "photos/b.jpg": "b", "photos/2026/c.jpg": big} {
		if err := o.Put(ctx, bucket, key, "image/jpeg", strings.NewReader(body), int64(len(body))); err != nil {
			t.Fatalf("put %s: %v", key, err)
		}
	}
	p, err := o.List(bucket, "", "", 100)
	if err != nil || len(p.Prefixes) != 1 || p.Prefixes[0] != "photos/" || len(p.Objects) != 1 || p.Objects[0].Key != "readme é+ .txt" || p.Next != "" {
		t.Fatalf("root: %+v %v", p, err)
	}
	// Page by page.
	var seen []string
	page := ""
	for range 5 {
		p, err := o.List(bucket, "photos/", page, 1)
		if err != nil {
			t.Fatal(err)
		}
		seen = append(seen, p.Prefixes...)
		for _, obj := range p.Objects {
			seen = append(seen, obj.Key)
		}
		if page = p.Next; page == "" {
			break
		}
	}
	if got := strings.Join(seen, " "); got != "photos/2026/ photos/a.jpg photos/b.jpg" {
		t.Errorf("pages: %q", got)
	}

	if obj, err := o.Stat(ctx, bucket, "photos/2026/c.jpg"); err != nil || obj.Size != int64(len(big)) || obj.ContentType != "image/jpeg" || obj.ETag == "" {
		t.Errorf("stat: %+v %v", obj, err)
	}
	r, err := o.Get(ctx, bucket, "photos/2026/c.jpg")
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(r)
	r.Close()
	if err != nil || string(b) != big {
		t.Errorf("get: %d bytes, %v", len(b), err)
	}

	for _, key := range []string{"readme é+ .txt", "photos/a.jpg", "photos/b.jpg", "photos/2026/c.jpg"} {
		if err := o.Delete(ctx, bucket, key); err != nil {
			t.Errorf("delete %s: %v", key, err)
		}
	}
	if _, err := o.Stat(ctx, bucket, "photos/a.jpg"); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("deleted object: %v", err)
	}
	if _, err := o.List("no-such-bucket", "", "", 10); !errors.Is(err, domain.ErrNotFound) {
		t.Errorf("missing bucket: %v", err)
	}
	if _, err := o.List("Bad_Bucket/..", "", "", 10); !errors.Is(err, domain.ErrInvalid) {
		t.Errorf("invalid bucket: %v", err)
	}
	server.SecretKey = "wrong"
	bad, err := OpenObjects(server, dial)
	if err != nil {
		t.Fatal(err)
	}
	defer bad.Close()
	if _, err := bad.Buckets(ctx); !errors.Is(err, domain.ErrInvalid) {
		t.Errorf("wrong key: %v", err)
	}
}

// An app may answer a listing with anything: it is read up to a limit.
func TestObjectsEndlessList(t *testing.T) {
	var sent atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "<ListBucketResult><Name>")
		chunk := bytes.Repeat([]byte("a"), 1<<20)
		for {
			n, err := w.Write(chunk)
			if err != nil {
				return
			}
			sent.Add(int64(n))
		}
	}))
	defer srv.Close()
	addr := srv.Listener.Addr().String()
	o, err := OpenObjects(domain.ObjectServer{Addr: addr, Region: "x", AccessKey: "key", SecretKey: "secret-key"}, func(ctx context.Context) (net.Conn, error) {
		return new(net.Dialer).DialContext(ctx, "tcp", addr)
	})
	if err != nil {
		t.Fatal(err)
	}
	defer o.Close()
	if _, err := o.List("photos", "", "", 10); err == nil {
		t.Fatal("an endless listing passed")
	}
	if n := sent.Load(); n > 4*listMax {
		t.Fatalf("read %d bytes", n)
	}
}
