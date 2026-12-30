package repro

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"

	contentapi "github.com/containerd/containerd/api/services/content/v1"
	"github.com/containerd/containerd/v2/core/content"
	"github.com/containerd/containerd/v2/core/content/proxy"
	"github.com/containerd/containerd/v2/core/content/testsuite"
	"github.com/containerd/containerd/v2/plugins/content/local"
	"github.com/containerd/containerd/v2/plugins/services/content/contentserver"
	"github.com/containerd/errdefs"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

var n atomic.Uint64

// The real local store, behind the real content server and the real client, over a unix socket, as in the containerd daemon.
func store(ctx context.Context, root string) (context.Context, content.Store, func() error, error) {
	ls, err := local.NewLabeledStore(root, newLabels())
	if err != nil {
		return nil, nil, nil, err
	}
	sock := filepath.Join(os.TempDir(), fmt.Sprintf("r%d.sock", n.Add(1)))
	l, err := net.Listen("unix", sock)
	if err != nil {
		return nil, nil, nil, err
	}
	s := grpc.NewServer()
	contentapi.RegisterContentServer(s, contentserver.New(ls))
	go s.Serve(l)
	conn, err := grpc.NewClient("unix://"+sock, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, nil, nil, err
	}
	cs := proxy.NewContentStore(conn)
	return ctx, cs, func() error {
		defer func() { conn.Close(); s.Stop(); os.Remove(sock) }()
		// the same cleanup as integration/client/content_test.go
		statuses, err := cs.ListStatuses(ctx)
		if err != nil {
			return err
		}
		var all error
		for _, st := range statuses {
			if err := cs.Abort(ctx, st.Ref); err != nil && !errdefs.IsNotFound(err) {
				all = errors.Join(all, fmt.Errorf("failed to abort %s: %w", st.Ref, err))
			}
		}
		return all
	}, nil
}

func TestRepro(t *testing.T) { testsuite.ContentSuite(t, "Repro", store) }
