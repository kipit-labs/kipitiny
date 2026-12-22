package http

import (
	"net/http"

	"github.com/kipit-labs/kipitiny/internal/domain"
	"github.com/kipit-labs/kipitiny/internal/usecase/deploy"
)

func (a *API) signInProviders(w http.ResponseWriter, r *http.Request) {
	ps, err := a.core.SignInProviders(r.Context())
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ps)
}

func (a *API) addSignInProvider(w http.ResponseWriter, r *http.Request) {
	var req struct{ Name, Issuer string }
	if !decode(w, r, &req) {
		return
	}
	p, err := a.core.AddSignInProvider(r.Context(), req.Name, req.Issuer)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (a *API) deleteSignInProvider(w http.ResponseWriter, r *http.Request) {
	if err := a.core.DeleteSignInProvider(r.Context(), r.PathValue("id")); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) signIn(w http.ResponseWriter, r *http.Request) {
	v, err := a.core.SignInOf(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		SignIn *deploy.SignInView `json:"signIn"`
	}{v})
}

func (a *API) linkSignIn(w http.ResponseWriter, r *http.Request) {
	var req deploy.SignInRequest
	if !decode(w, r, &req) {
		return
	}
	v, err := a.core.LinkSignIn(r.Context(), r.PathValue("id"), req)
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (a *API) signInGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := a.core.SignInGroups(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, groups)
}

func (a *API) signInAccess(w http.ResponseWriter, r *http.Request) {
	access, err := a.core.SignInAccess(r.Context(), r.PathValue("id"))
	if err != nil {
		a.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, access)
}

func (a *API) setSignInAccess(w http.ResponseWriter, r *http.Request) {
	var access domain.SignInAccess
	if !decode(w, r, &access) {
		return
	}
	if err := a.core.SetSignInAccess(r.Context(), r.PathValue("id"), access); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) unlinkSignIn(w http.ResponseWriter, r *http.Request) {
	if err := a.core.UnlinkSignIn(r.Context(), r.PathValue("id"), r.URL.Query().Get("force") == "true"); err != nil {
		a.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
