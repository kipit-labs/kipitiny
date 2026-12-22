package http

import (
	"net/http"
	"time"

	"github.com/kipit-labs/kipitiny/internal/usecase/data"
)

func (a *API) recovery(w http.ResponseWriter, r *http.Request) {
	v, err := a.core.Recovery(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (a *API) setRecovery(w http.ResponseWriter, r *http.Request) {
	var in data.RecoveryInput
	if !decode(w, r, &in) {
		return
	}
	v, err := a.core.SetRecovery(r.Context(), r.PathValue("id"), in)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (a *API) recoverBackup(w http.ResponseWriter, r *http.Request) {
	var in struct {
		// At is the past moment the backup shows.
		At       time.Time `json:"at"`
		Database string    `json:"database"`
	}
	if !decode(w, r, &in) {
		return
	}
	b, err := a.core.RecoverBackup(r.Context(), r.PathValue("id"), in.At, in.Database)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, b)
}
