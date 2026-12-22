package data

import (
	"fmt"
	"time"

	"github.com/kipit-labs/kipitiny/internal/domain"
)

// chainFiles are a chain's bases and logs, each oldest first.
func chainFiles(files []domain.RecoveryFile, chain int) (bases, logs []domain.RecoveryFile) {
	for _, f := range files {
		switch {
		case f.Chain != chain:
		case f.Kind == domain.RecoveryBase:
			bases = append(bases, f)
		default:
			logs = append(logs, f)
		}
	}
	return bases, logs
}

func chains(files []domain.RecoveryFile) []int {
	var cs []int
	for _, f := range files { // ordered by chain
		if len(cs) == 0 || cs[len(cs)-1] != f.Chain {
			cs = append(cs, f.Chain)
		}
	}
	return cs
}

// recoveryRanges are the moments files can recover to: in each chain, from
// the end of its first base to its last log.
func recoveryRanges(r domain.Recovery, files []domain.RecoveryFile) []RecoveryRange {
	rs := []RecoveryRange{}
	for _, chain := range chains(files) {
		bases, logs := chainFiles(files, chain)
		if len(bases) == 0 || len(logs) == 0 {
			continue
		}
		rg := RecoveryRange{From: bases[0].At, Until: logs[len(logs)-1].At, chain: chain}
		if rg.Until.Before(rg.From) {
			continue // its base's own WAL isn't stored yet
		}
		// Nothing was written since the last log.
		if chain == r.Chain && r.Until != nil && r.Until.After(rg.Until) {
			rg.Until = *r.Until
		}
		rs = append(rs, rg)
	}
	return rs
}

// recoveryPlan picks what recovering to at takes: the newest base before it
// and the logs from there. at is brought back to the last log when nothing
// was written since: recovery only stops at a transaction after its target.
func recoveryPlan(r domain.Recovery, files []domain.RecoveryFile, at time.Time) (base domain.RecoveryFile, logs []domain.RecoveryFile, target time.Time, err error) {
	for _, rg := range recoveryRanges(r, files) {
		if at.Before(rg.From) || at.After(rg.Until) {
			continue
		}
		bases, all := chainFiles(files, rg.chain)
		target = at
		if last := all[len(all)-1].At; target.After(last) {
			target = last
		}
		for _, b := range bases {
			if !b.At.After(target) {
				base = b
			}
		}
		for _, l := range all {
			if l.EndLSN <= base.StartLSN {
				continue
			}
			logs = append(logs, l)
			if !l.At.Before(target) {
				break
			}
		}
		return base, logs, target, nil
	}
	return base, nil, at, fmt.Errorf("%w: the database can't be recovered to %s", ErrInvalid, at.UTC().Format("2006-01-02 15:04:05 UTC"))
}

// baseDue reports whether the current chain needs a base backup: it has
// none, or its last one is a day old and something was written since.
func baseDue(r domain.Recovery, files []domain.RecoveryFile, now time.Time) bool {
	if r.BaseError != "" && r.BaseTriedAt != nil && now.Sub(*r.BaseTriedAt) < baseRetryEvery {
		return false
	}
	bases, logs := chainFiles(files, r.Chain)
	if len(bases) == 0 {
		return true
	}
	last := bases[len(bases)-1]
	// The first log after a base holds the base's own end.
	written := 0
	for _, l := range logs {
		if l.At.After(last.At) {
			written++
		}
	}
	return now.Sub(last.At) >= baseEvery && written > 1
}

// expiredRecovery picks the files no moment of the last r.Days needs. The
// current chain always keeps its newest base and the logs since, however
// old: archiving that fails must not eat what is left.
func expiredRecovery(r domain.Recovery, files []domain.RecoveryFile, now time.Time, baseRunning bool) []domain.RecoveryFile {
	cutoff := now.Add(-time.Duration(r.Days) * 24 * time.Hour)
	var gone []domain.RecoveryFile
	for _, chain := range chains(files) {
		bases, logs := chainFiles(files, chain)
		current := chain == r.Chain
		switch {
		case len(bases) == 0 && current && baseRunning:
			continue // the base being made needs them
		case len(bases) == 0:
			gone = append(gone, logs...) // useless without a base before them
			continue
		case !current && (len(logs) == 0 || logs[len(logs)-1].At.Before(cutoff)):
			gone = append(append(gone, bases...), logs...)
			continue
		}
		// The base that recovers to the cutoff, and the later ones.
		first := 0
		for i, b := range bases {
			if !b.At.After(cutoff) {
				first = i
			}
		}
		gone = append(gone, bases[:first]...)
		for _, l := range logs {
			if l.EndLSN <= bases[first].StartLSN {
				gone = append(gone, l)
			}
		}
	}
	return gone
}
