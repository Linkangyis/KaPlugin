//go:build windows

package app

import (
	"context"
	"flag"
	"fmt"
	"io"
	"kaplugineditor/internal/desktop"
	"kaplugineditor/internal/filestore"
	"kaplugineditor/internal/localapi"
	"kaplugineditor/internal/mcpserver"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
)

type Options struct {
	MCP, Serve, Debug, Version, SafeMode bool
	StaticDir, DataDir, Executable       string
}

func Parse(args []string, executable string) (Options, error) {
	options := Options{Executable: executable}
	flags := flag.NewFlagSet("KaPluginEditor", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.BoolVar(&options.SafeMode, "safe-mode", false, "禁用扩展启动")
	flags.BoolVar(&options.MCP, "mcp", false, "STDIO MCP代理，不启动窗口")
	flags.BoolVar(&options.Serve, "serve", false, "只启动本机服务")
	flags.BoolVar(&options.Debug, "debug", false, "启用开发者工具")
	flags.BoolVar(&options.Version, "version", false, "输出版本")
	flags.StringVar(&options.StaticDir, "static-dir", filepath.Join(filepath.Dir(executable), "static"), "前端静态目录")
	dataRoot := os.Getenv("LOCALAPPDATA")
	if dataRoot == "" {
		dataRoot, _ = os.UserConfigDir()
	}
	flags.StringVar(&options.DataDir, "data-dir", filepath.Join(dataRoot, "KaPluginEditor"), "独立应用数据目录")
	if err := flags.Parse(args); err != nil {
		return options, err
	}
	if flags.NArg() != 0 {
		return options, fmt.Errorf("未知位置参数")
	}
	if options.MCP && options.Serve {
		return options, fmt.Errorf("--mcp与--serve不能同时使用")
	}
	var err error
	options.StaticDir, err = filepath.Abs(options.StaticDir)
	if err != nil {
		return options, err
	}
	options.DataDir, err = filestore.SafeWriteDirectory(options.DataDir)
	if err != nil {
		return options, err
	}
	return options, nil
}
func Run() error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	options, err := Parse(os.Args[1:], executable)
	if err != nil {
		return err
	}
	if options.Version {
		fmt.Fprintln(os.Stdout, localapi.AppName+" "+localapi.AppVersion)
		return nil
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt)
	defer cancel()
	// Deliberately precedes any directory creation, locks, HTTP host or WebView.
	if options.MCP {
		return mcpserver.Run(ctx, mcpserver.Options{StaticDir: options.StaticDir, DataDir: options.DataDir})
	}
	windowOptions := desktop.Options{SafeMode: options.SafeMode, Debug: options.Debug, StaticDir: options.StaticDir, DataDir: options.DataDir, Executable: options.Executable}
	if info, ok := localapi.Discover(ctx, options.DataDir); ok {
		if options.Serve {
			return fmt.Errorf("同一数据目录已有本机服务：%s", info.BaseURL)
		}
		if info.Mode == "window" {
			return localapi.RequestJSON(ctx, info, http.MethodPost, "/__kap/focus", map[string]any{}, nil)
		}
		var paths struct {
			Effective     filestore.Paths `json:"effective"`
			ActiveProfile string          `json:"activeProfile"`
		}
		load := func() error { return localapi.RequestJSON(ctx, info, http.MethodGet, "/__kap/paths", nil, &paths) }
		if load() == nil {
			windowOptions.ProfileDir = paths.ActiveProfile
			windowOptions.OutputDirectory = func(name string) string {
				_ = load()
				return paths.Effective.Output(name)
			}
		}
		return desktop.Run(ctx, windowOptions, info.BaseURL, nil)
	}
	lock, err := desktop.LockDataDirectory(options.DataDir)
	if err != nil {
		return err
	}
	defer lock.Close()
	mode := "window"
	if options.Serve {
		mode = "serve"
	}
	host, err := localapi.StartHost(options.StaticDir, options.DataDir, mode)
	if err != nil {
		return err
	}
	defer host.Close()
	if err = localapi.WriteDiscovery(options.DataDir, host.Info()); err != nil {
		return err
	}
	defer localapi.RemoveDiscovery(options.DataDir, host.Info())
	log.Printf("KaPluginEditor本机地址：%s/index.html?host=1", host.Info().BaseURL)
	if options.Serve {
		<-ctx.Done()
		return nil
	}
	windowOptions.ProfileDir = host.ProfileDirectory()
	windowOptions.OutputDirectory = host.OutputDirectory
	return desktop.Run(ctx, windowOptions, host.Info().BaseURL, host.SetFocusHandler)
}
