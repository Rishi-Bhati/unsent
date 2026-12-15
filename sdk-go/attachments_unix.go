//go:build unix

package unsent

import (
	"os"
	"syscall"
)

func openAttachmentFile(path string) (*os.File, error) {
	return os.OpenFile(path, os.O_RDONLY|syscall.O_NONBLOCK, 0)
}
