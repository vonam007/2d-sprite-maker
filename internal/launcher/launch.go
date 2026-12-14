package launcher

import (
	"bytes"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
)

func OpenAppWindow(targetURL string) {
	go func() {
		switch runtime.GOOS {
		case "windows":
			// Try Edge / Chrome chromeless app window first
			for _, browser := range []string{"msedge", "chrome"} {
				if p, err := exec.LookPath(browser); err == nil {
					if exec.Command(p, "--app="+targetURL).Start() == nil {
						return
					}
				}
			}
			_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", targetURL).Start()
		case "darwin":
			for _, app := range []string{"Google Chrome", "Microsoft Edge", "Brave Browser"} {
				if exec.Command("open", "-na", app, "--args", "--app="+targetURL).Start() == nil {
					return
				}
			}
			_ = exec.Command("open", targetURL).Start()
		default:
			for _, bin := range []string{"google-chrome", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"} {
				if p, err := exec.LookPath(bin); err == nil {
					if exec.Command(p, "--app="+targetURL).Start() == nil {
						return
					}
				}
			}
			_ = exec.Command("xdg-open", targetURL).Start()
		}
	}()
}

func OpenFolderInOS(dir string) error {
	switch runtime.GOOS {
	case "windows":
		return exec.Command("explorer", dir).Start()
	case "darwin":
		return exec.Command("open", dir).Start()
	default:
		return exec.Command("xdg-open", dir).Start()
	}
}

func PickFolderDialog(initialDir string) (string, error) {
	switch runtime.GOOS {
	case "windows":
		escaped := strings.ReplaceAll(initialDir, "'", "''")
		ps := fmt.Sprintf(
			`Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.SelectedPath = '%s'; $f.Description = 'Choose SpriteForge Workspace Folder'; if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath }`,
			escaped,
		)
		out, err := exec.Command("powershell", "-NoProfile", "-STA", "-Command", ps).Output()
		if err != nil {
			return "", err
		}
		return strings.TrimSpace(string(out)), nil

	case "darwin":
		script := `POSIX path of (choose folder with prompt "Choose SpriteForge Workspace Folder")`
		out, err := exec.Command("osascript", "-e", script).Output()
		if err != nil {
			return "", nil
		}
		return strings.TrimSpace(string(out)), nil

	default:
		if p, err := exec.LookPath("zenity"); err == nil {
			var out bytes.Buffer
			cmd := exec.Command(p, "--file-selection", "--directory", "--title=Choose SpriteForge Workspace Folder")
			cmd.Stdout = &out
			if err := cmd.Run(); err != nil {
				return "", nil
			}
			return strings.TrimSpace(out.String()), nil
		}
		if p, err := exec.LookPath("kdialog"); err == nil {
			out, err := exec.Command(p, "--getexistingdirectory", initialDir).Output()
			if err != nil {
				return "", nil
			}
			return strings.TrimSpace(string(out)), nil
		}
		return "", errors.New("no OS folder dialog available; set SPRITE_MAKER_DATA_DIR or --data-dir")
	}
}
