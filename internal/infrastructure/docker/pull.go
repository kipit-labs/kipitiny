package docker

import "github.com/moby/moby/api/types/jsonstream"

// pullLayers adds up a pull's download over its layers, by ID.
type pullLayers map[string]pullLayer

type pullLayer struct {
	done, total int64
	sized       bool
}

// add records msg and returns the bytes downloaded and to download, not ok
// while a layer's size is unknown: Docker gives it when its download starts,
// and a total that grows would move the progress back.
func (l pullLayers) add(msg jsonstream.Message) (done, total int64, ok bool) {
	switch msg.Status {
	case "Pulling fs layer", "Waiting":
		l[msg.ID] = pullLayer{}
	case "Downloading":
		if msg.Progress == nil || msg.Progress.Total <= 0 {
			return 0, 0, false
		}
		l[msg.ID] = pullLayer{done: msg.Progress.Current, total: msg.Progress.Total, sized: true}
	case "Download complete", "Already exists", "Pull complete":
		// A small or already present layer never gets a size: it counts for nothing.
		size := l[msg.ID].total
		l[msg.ID] = pullLayer{done: size, total: size, sized: true}
	default:
		return 0, 0, false
	}
	for _, layer := range l {
		if !layer.sized {
			return 0, 0, false
		}
		done += layer.done
		total += layer.total
	}
	return done, total, total > 0
}
