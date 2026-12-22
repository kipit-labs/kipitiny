package http

import (
	"errors"
	"fmt"
	"mime"
	"net/http"
	"path"
)

func (a *API) listBuckets(w http.ResponseWriter, r *http.Request) {
	bs, err := a.core.ListBuckets(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, bs)
}

func (a *API) listObjects(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	p, err := a.core.ListObjects(r.Context(), r.PathValue("id"), r.PathValue("bucket"), q.Get("prefix"), q.Get("page"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (a *API) statObject(w http.ResponseWriter, r *http.Request) {
	o, err := a.core.StatObject(r.Context(), r.PathValue("id"), r.PathValue("bucket"), r.URL.Query().Get("key"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, o)
}

// downloadObject always sends a file to save: an object's own type could be
// a page, run on the manager's origin.
func (a *API) downloadObject(w http.ResponseWriter, r *http.Request) {
	id, bucket, key := r.PathValue("id"), r.PathValue("bucket"), r.URL.Query().Get("key")
	out := &lazyHeaders{w: w, set: func(h http.Header) {
		h.Set("Content-Type", "application/octet-stream")
		h.Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(key)}))
		h.Set("X-Content-Type-Options", "nosniff")
	}}
	err := a.core.DownloadObject(r.Context(), id, bucket, key, out)
	switch {
	case err != nil && !out.wrote:
		a.fail(w, err)
	case err != nil:
		a.log.Warn("object download interrupted", "service", id, "bucket", bucket, "key", key, "err", err)
		// Cut the connection: a normal end would pass for a whole file.
		panic(http.ErrAbortHandler)
	case !out.wrote: // an empty object
		out.set(w.Header())
		w.WriteHeader(http.StatusOK)
	}
}

// uploadObject stores the request body, replacing an object with
// overwrite=true only.
func (a *API) uploadObject(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	tooLarge := fmt.Sprintf("files are limited to %d GiB", maxUpload>>30)
	if r.ContentLength > maxUpload {
		writeError(w, http.StatusRequestEntityTooLarge, tooLarge)
		return
	}
	err := a.core.UploadObject(r.Context(), r.PathValue("id"), r.PathValue("bucket"), q.Get("key"), r.Header.Get("Content-Type"),
		http.MaxBytesReader(w, r.Body, maxUpload), r.ContentLength, q.Get("overwrite") == "true")
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writeError(w, http.StatusRequestEntityTooLarge, tooLarge)
		return
	}
	if err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) deleteObjects(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Keys []string `json:"keys"`
	}
	if !decode(w, r, &body) {
		return
	}
	if err := a.core.DeleteObjects(r.Context(), r.PathValue("id"), r.PathValue("bucket"), body.Keys); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
