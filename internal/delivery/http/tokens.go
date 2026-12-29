package http

import (
	"net/http"
	"strconv"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/identity"
)

func (a *API) listTokens(w http.ResponseWriter, r *http.Request) {
	ts, err := a.core.ListAPITokens(r.Context())
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ts)
}

func (a *API) createToken(w http.ResponseWriter, r *http.Request) {
	var body identity.TokenInput
	if !decode(w, r, &body) {
		return
	}
	t, err := a.core.CreateAPIToken(r.Context(), body)
	if err != nil {
		a.fail(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusCreated, t)
}

func (a *API) updateToken(w http.ResponseWriter, r *http.Request) {
	var body identity.TokenInput
	if !decode(w, r, &body) {
		return
	}
	t, err := a.core.UpdateAPIToken(r.Context(), r.PathValue("id"), body)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (a *API) rollToken(w http.ResponseWriter, r *http.Request) {
	t, err := a.core.RollAPIToken(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, t)
}

func (a *API) deleteToken(w http.ResponseWriter, r *http.Request) {
	if err := a.core.DeleteAPIToken(r.Context(), r.PathValue("id")); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) listAudit(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	es, err := a.core.ListAudit(r.Context(), domain.AuditFilter{
		Query: q.Get("q"), Actor: q.Get("actor"), Result: q.Get("result"), Before: q.Get("before"), Limit: limit,
	})
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, es)
}

func (a *API) listAuditActors(w http.ResponseWriter, r *http.Request) {
	actors, err := a.core.ListAuditActors(r.Context())
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, actors)
}
