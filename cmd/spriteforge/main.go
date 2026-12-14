package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/vonam007/2d-sprite-maker/internal/launcher"
	"github.com/vonam007/2d-sprite-maker/internal/mcp"
	"github.com/vonam007/2d-sprite-maker/internal/server"
	"github.com/vonam007/2d-sprite-maker/internal/store"
)

var Version = "2.0.0"

func resolveDataDir(flagVal string) string {
	if s := strings.TrimSpace(flagVal); s != "" {
		return s
	}
	if s := strings.TrimSpace(os.Getenv("SPRITE_MAKER_DATA_DIR")); s != "" {
		return s
	}
	if s := strings.TrimSpace(store.LoadSettings().WorkspaceDir); s != "" {
		return s
	}
	return store.DefaultWorkspaceDir()
}

func resolveDefaultPort() int {
	if raw := strings.TrimSpace(os.Getenv("SPRITE_MAKER_PORT")); raw != "" {
		if p, err := strconv.Atoi(raw); err == nil && p >= 0 {
			return p
		}
	}
	return 0
}

func main() {
	log.SetOutput(os.Stderr)

	args := os.Args[1:]
	positionalMcp := len(args) > 0 && args[0] == "mcp"
	if positionalMcp {
		args = args[1:]
	}

	fs := flag.NewFlagSet("spriteforge", flag.ExitOnError)
	mcpFlag := fs.Bool("mcp", false, "Run zero-port MCP stdio bridge (connects to live GUI via .runtime.json or falls back to disk)")
	portFlag := fs.Int("port", resolveDefaultPort(), "HTTP port (0 = ephemeral)")
	hostFlag := fs.String("host", "127.0.0.1", "HTTP bind host")
	dataDirFlag := fs.String("data-dir", "", "Workspace directory for projects and exports")
	noOpenFlag := fs.Bool("no-open", false, "Do not automatically launch browser app window")
	versionFlag := fs.Bool("version", false, "Print version and exit")
	_ = fs.Parse(args)

	if *versionFlag {
		fmt.Println(Version)
		return
	}

	dataDir := resolveDataDir(*dataDirFlag)

	if positionalMcp || *mcpFlag {
		exec := mcp.NewHybridStdioExecutor(dataDir)
		mcpSrv := mcp.NewServer(exec, Version)
		if err := mcpSrv.ServeStdio(os.Stdin, os.Stdout); err != nil {
			log.Fatalf("mcp stdio error: %v", err)
		}
		return
	}

	st, err := store.NewProjectStore(dataDir, true)
	if err != nil {
		log.Fatalf("failed to initialize project store at %s: %v", dataDir, err)
	}

	exePath, _ := os.Executable()
	mode := "desktop"
	if *noOpenFlag {
		mode = "headless"
	}

	addr := fmt.Sprintf("%s:%d", *hostFlag, *portFlag)
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("failed to listen on %s: %v", addr, err)
	}
	actualPort := ln.Addr().(*net.TCPAddr).Port

	srv := server.NewServer(st, Version, *hostFlag, actualPort, mode, exePath)
	srv.SetPort(actualPort)
	defer srv.Close()

	baseURL := srv.BaseURL()
	if err := store.WriteRuntimeInfo(store.RuntimeInfo{
		PID:       os.Getpid(),
		Port:      actualPort,
		Host:      *hostFlag,
		URL:       baseURL,
		DataDir:   st.DataDir(),
		StartedAt: time.Now().UnixMilli(),
	}); err != nil {
		log.Printf("warning: failed to write .runtime.json: %v", err)
	}

	defer func() {
		store.RemoveRuntimeInfo(st.DataDir(), os.Getpid())
	}()

	httpServer := &http.Server{
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 15 * time.Second,
	}

	log.Printf("SpriteForge v%s listening at %s (workspace: %s)", Version, baseURL, st.DataDir())

	if !*noOpenFlag {
		launcher.OpenAppWindow(baseURL)
	}

	errCh := make(chan error, 1)
	go func() {
		errCh <- httpServer.Serve(ln)
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	select {
	case sig := <-sigCh:
		log.Printf("shutting down (%v)...", sig)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		_ = httpServer.Shutdown(ctx)
		cancel()
	case serveErr := <-errCh:
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			log.Fatalf("server error: %v", serveErr)
		}
	}
}
