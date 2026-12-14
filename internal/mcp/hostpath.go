package mcp

import (
	"fmt"
	"regexp"
	"strings"
)

var wslDriveRe = regexp.MustCompile(`^/mnt/([a-zA-Z])(/.*)?$`)

// hostPath adapts a caller-supplied path to the OS the server runs on. A Windows
// build driven from WSL receives Unix paths, which Windows would silently resolve
// against the current drive (/home/x becomes C:\home\x).
func hostPath(p, goos string) (string, error) {
	if goos != "windows" || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") {
		return p, nil
	}
	if m := wslDriveRe.FindStringSubmatch(p); m != nil {
		rest := m[2]
		if rest == "" {
			rest = "/"
		}
		return strings.ToUpper(m[1]) + ":" + strings.ReplaceAll(rest, "/", `\`), nil
	}
	return "", fmt.Errorf(`%q is a Linux/WSL path but SpriteForge runs on Windows; pass \\wsl.localhost\<distro>%s or a Windows path`, p, strings.ReplaceAll(p, "/", `\`))
}
