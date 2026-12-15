//go:build !unix

package unsent

import "os"

func openAttachmentFile(path string) (*os.File, error) {
	return os.Open(path)
}
