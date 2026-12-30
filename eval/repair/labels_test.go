package repro

import (
	"sync"

	"github.com/containerd/containerd/v2/plugins/content/local"
	digest "github.com/opencontainers/go-digest"
)

type labels struct {
	mu sync.Mutex
	m  map[digest.Digest]map[string]string
}

func newLabels() local.LabelStore { return &labels{m: map[digest.Digest]map[string]string{}} }
func (l *labels) Get(d digest.Digest) (map[string]string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.m[d], nil
}
func (l *labels) Set(d digest.Digest, v map[string]string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.m[d] = v
	return nil
}
func (l *labels) Update(d digest.Digest, u map[string]string) (map[string]string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.m[d] == nil {
		l.m[d] = map[string]string{}
	}
	for k, v := range u {
		l.m[d][k] = v
	}
	return l.m[d], nil
}
