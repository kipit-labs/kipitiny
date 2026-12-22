package domain

import "time"

// ObjectServer is how to sign in to an S3 server.
type ObjectServer struct {
	// Addr is its host:port, as its dialer takes it; plain HTTP.
	Addr string
	// Region is "" to ask the server.
	Region               string
	AccessKey, SecretKey string
}

type Bucket struct {
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"createdAt"`
}

// Object is an object in a bucket. Its content type and metadata are only
// known once it is looked at on its own.
type Object struct {
	Key          string            `json:"key"`
	Size         int64             `json:"size"`
	Modified     time.Time         `json:"modified"`
	ETag         string            `json:"etag"`
	StorageClass string            `json:"storageClass,omitempty"`
	ContentType  string            `json:"contentType,omitempty"`
	Metadata     map[string]string `json:"metadata,omitempty"`
}

// ObjectPage is what a bucket holds right under a prefix.
type ObjectPage struct {
	// Prefixes are the "folders", ending in "/".
	Prefixes []string `json:"prefixes"`
	Objects  []Object `json:"objects"`
	// Next asks for the page after this one; "" on the last.
	Next string `json:"next,omitempty"`
}
