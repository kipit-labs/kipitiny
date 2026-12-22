package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
	"github.com/minio/minio-go/v7/pkg/s3utils"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// Objects browses every bucket of an S3 server.
type Objects struct {
	core *minio.Core
	http *http.Transport
}

// OpenObjects returns a client of s, connected through dial. Close it.
func OpenObjects(s domain.ObjectServer, dial func(ctx context.Context) (net.Conn, error)) (*Objects, error) {
	t := &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return dial(ctx) },
		// Objects come as they are stored.
		DisableCompression: true,
		// Counted once a request is sent, so not during uploads.
		ResponseHeaderTimeout: time.Minute,
	}
	core, err := minio.NewCore(s.Addr, &minio.Options{
		Creds:        credentials.NewStaticV4(s.AccessKey, s.SecretKey, ""),
		Region:       s.Region,
		Transport:    boundedLists{t},
		BucketLookup: minio.BucketLookupPath,
		// The browser shows an error at once rather than after retries.
		MaxRetries: 1,
	})
	if err != nil {
		return nil, err
	}
	return &Objects{core: core, http: t}, nil
}

const (
	listTimeout = time.Minute
	listMax     = 16 << 20
)

// boundedLists limits the listings, which minio-go reads whole into memory
// and without a context: the server is an app, which may answer anything.
type boundedLists struct{ *http.Transport }

func (t boundedLists) RoundTrip(r *http.Request) (*http.Response, error) {
	q := r.URL.Query()
	if r.Method != http.MethodGet || (r.URL.Path != "/" && !q.Has("list-type") && !q.Has("location")) {
		return t.Transport.RoundTrip(r)
	}
	ctx, cancel := context.WithTimeout(r.Context(), listTimeout)
	res, err := t.Transport.RoundTrip(r.WithContext(ctx))
	if err != nil {
		cancel()
		return nil, err
	}
	res.Body = &boundedBody{Reader: io.LimitReader(res.Body, listMax), body: res.Body, cancel: cancel}
	return res, nil
}

type boundedBody struct {
	io.Reader
	body   io.Closer
	cancel context.CancelFunc
}

func (b *boundedBody) Close() error {
	defer b.cancel()
	return b.body.Close()
}

// Close ends the connections.
func (o *Objects) Close() { o.http.CloseIdleConnections() }

func (o *Objects) Buckets(ctx context.Context) ([]domain.Bucket, error) {
	bs, err := o.core.ListBuckets(ctx)
	if err != nil {
		return nil, objectError(err)
	}
	out := make([]domain.Bucket, len(bs))
	for i, b := range bs {
		out[i] = domain.Bucket{Name: b.Name, CreatedAt: b.CreationDate}
	}
	return out, nil
}

func (o *Objects) List(bucket, prefix, page string, limit int) (domain.ObjectPage, error) {
	if err := validNames(bucket, "-"); err != nil {
		return domain.ObjectPage{}, err
	}
	res, err := o.core.ListObjectsV2(bucket, prefix, "", page, "/", limit)
	if err != nil {
		return domain.ObjectPage{}, objectError(err)
	}
	out := domain.ObjectPage{Prefixes: []string{}, Objects: []domain.Object{}, Next: res.NextContinuationToken}
	for _, p := range res.CommonPrefixes {
		out.Prefixes = append(out.Prefixes, p.Prefix)
	}
	for _, i := range res.Contents {
		out.Objects = append(out.Objects, toObject(i))
	}
	return out, nil
}

func (o *Objects) Stat(ctx context.Context, bucket, key string) (domain.Object, error) {
	if err := validNames(bucket, key); err != nil {
		return domain.Object{}, err
	}
	i, err := o.core.StatObject(ctx, bucket, key, minio.StatObjectOptions{})
	if err != nil {
		return domain.Object{}, objectError(err)
	}
	obj := toObject(i)
	obj.ContentType = i.ContentType
	if len(i.UserMetadata) > 0 {
		obj.Metadata = i.UserMetadata
	}
	return obj, nil
}

// Get streams an object; the caller closes it.
func (o *Objects) Get(ctx context.Context, bucket, key string) (io.ReadCloser, error) {
	if err := validNames(bucket, key); err != nil {
		return nil, err
	}
	r, _, _, err := o.core.GetObject(ctx, bucket, key, minio.GetObjectOptions{})
	if err != nil {
		return nil, objectError(err)
	}
	return r, nil
}

// Put stores size bytes of r (-1: until its end). A cut upload changes
// nothing: S3 keeps an object only once all of it arrived.
func (o *Objects) Put(ctx context.Context, bucket, key, contentType string, r io.Reader, size int64) error {
	if err := validNames(bucket, key); err != nil {
		return err
	}
	_, err := o.core.Client.PutObject(ctx, bucket, key, r, size, minio.PutObjectOptions{ContentType: contentType, PartSize: 16 << 20})
	return objectError(err)
}

func (o *Objects) Delete(ctx context.Context, bucket, key string) error {
	if err := validNames(bucket, key); err != nil {
		return err
	}
	return objectError(o.core.RemoveObject(ctx, bucket, key, minio.RemoveObjectOptions{}))
}

func validNames(bucket, key string) error {
	if err := s3utils.CheckValidBucketName(bucket); err != nil {
		return fmt.Errorf("%w: %w", domain.ErrInvalid, err)
	}
	if err := s3utils.CheckValidObjectName(key); err != nil {
		return fmt.Errorf("%w: %w", domain.ErrInvalid, err)
	}
	return nil
}

func toObject(i minio.ObjectInfo) domain.Object {
	return domain.Object{Key: i.Key, Size: i.Size, Modified: i.LastModified, ETag: strings.Trim(i.ETag, `"`), StorageClass: i.StorageClass}
}

// objectError makes what the server refused the caller's error.
func objectError(err error) error {
	if err == nil {
		return nil
	}
	var res minio.ErrorResponse
	if !errors.As(err, &res) {
		return err
	}
	switch {
	case res.Code == "NoSuchKey" || res.Code == "NoSuchBucket" || res.StatusCode == http.StatusNotFound:
		return fmt.Errorf("%w: %s", domain.ErrNotFound, res.Message)
	case res.StatusCode >= 500:
		return err
	}
	return fmt.Errorf("%w: the S3 server refused: %s", domain.ErrInvalid, res.Message)
}
