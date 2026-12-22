package http

import (
	"net/http"

	"github.com/kipit-labs/kipitiny/internal/usecase/monitoring"
)

func (a *API) statusPage(w http.ResponseWriter, r *http.Request) {
	v, err := a.core.StatusPage(r.Context())
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (a *API) setStatusPage(w http.ResponseWriter, r *http.Request) {
	var in monitoring.StatusPageSettings
	if !decode(w, r, &in) {
		return
	}
	v, err := a.core.SetStatusPage(r.Context(), in)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (a *API) setIncidentMessage(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Message string `json:"message"`
	}
	if !decode(w, r, &in) {
		return
	}
	if err := a.core.SetIncidentMessage(r.Context(), r.PathValue("id"), in.Message); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
