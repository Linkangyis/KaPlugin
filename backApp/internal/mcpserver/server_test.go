package mcpserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"image"
	"image/png"
	"kaplugineditor/internal/localapi"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestExplicitPreviewBecomesImageContent(t *testing.T) {
	var imageBytes bytes.Buffer
	if err := png.Encode(&imageBytes, image.NewRGBA(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(map[string]any{"projectId": "project-preview", "revision": 7, "_mcpImage": map[string]string{"mimeType": "image/png", "data": base64.StdEncoding.EncodeToString(imageBytes.Bytes())}})
	for _, name := range []string{"kap_preview_image", "kap_preview_texture"} {
		t.Run(name, func(t *testing.T) {
			result := toolResultForTool(name, localapi.CallResult{Result: encoded})
			if result.IsError || len(result.Content) != 2 {
				t.Fatalf("preview conversion: %+v", result)
			}
			preview, ok := result.Content[1].(*mcp.ImageContent)
			if !ok || preview.MIMEType != "image/png" || !bytes.Equal(preview.Data, imageBytes.Bytes()) {
				t.Fatal("invalid MCP image content")
			}
			if strings.Contains(result.Content[0].(*mcp.TextContent).Text, "_mcpImage") {
				t.Fatal("base64 leaked into text")
			}
			if _, exists := result.StructuredContent.(map[string]any)["_mcpImage"]; exists {
				t.Fatal("base64 leaked into structured content")
			}
		})
	}
	ordinary := toolResultForTool("kap_project_get", localapi.CallResult{Result: json.RawMessage(`{"projectId":"x"}`)})
	if len(ordinary.Content) != 1 {
		t.Fatal("ordinary tool returned an unsolicited image")
	}
	unsolicited := toolResultForTool("kap_project_get", localapi.CallResult{Result: encoded})
	if !unsolicited.IsError || len(unsolicited.Content) != 1 || strings.Contains(unsolicited.Content[0].(*mcp.TextContent).Text, "_mcpImage") {
		t.Fatal("non-preview tool returned an unsolicited image payload")
	}
	invalid := toolResultForTool("kap_preview_image", localapi.CallResult{Result: json.RawMessage(`{"_mcpImage":{"mimeType":"image/png","data":"not-base64"}}`)})
	if !invalid.IsError {
		t.Fatal("invalid image accepted")
	}
}

func TestMCPSubprocessHelper(t *testing.T) {
	if os.Getenv("KAP_TEST_MCP_HELPER") != "1" {
		return
	}
	err := Run(context.Background(), Options{StaticDir: os.Getenv("KAP_TEST_STATIC"), DataDir: os.Getenv("KAP_TEST_DATA")})
	if err != nil {
		os.Exit(2)
	}
	os.Exit(0)
}
func TestStdioInitializeListCallWithoutLaunchingEditor(t *testing.T) {
	static := t.TempDir()
	data := filepath.Join(t.TempDir(), "not-created")
	catalog := `[{"name":"kap_test","inputSchema":{"type":"object","properties":{},"additionalProperties":false}}]`
	_ = os.WriteFile(filepath.Join(static, "tool-catalog.json"), []byte(catalog), 0600)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestMCPSubprocessHelper$")
	cmd.Env = append(os.Environ(), "KAP_TEST_MCP_HELPER=1", "KAP_TEST_STATIC="+static, "KAP_TEST_DATA="+data)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	input, _ := cmd.StdinPipe()
	output, _ := cmd.StdoutPipe()
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	scanner := bufio.NewScanner(output)
	send := func(value any) {
		t.Helper()
		data, _ := json.Marshal(value)
		if _, err := input.Write(append(data, '\n')); err != nil {
			t.Fatal(err)
		}
	}
	receive := func() map[string]any {
		t.Helper()
		if !scanner.Scan() {
			t.Fatalf("no response: %s", stderr.String())
		}
		var response map[string]any
		if err := json.Unmarshal(scanner.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response
	}
	send(map[string]any{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": map[string]any{"protocolVersion": "2025-11-25", "capabilities": map[string]any{}, "clientInfo": map[string]any{"name": "test", "version": "1"}}})
	initialized := receive()
	if initialized["error"] != nil || initialized["result"] == nil {
		t.Fatal(initialized)
	}
	send(map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized"})
	send(map[string]any{"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": map[string]any{}})
	listed := receive()
	if listed["result"] == nil {
		t.Fatal(listed)
	}
	send(map[string]any{"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": map[string]any{"name": "kap_test", "arguments": map[string]any{}}})
	response := receive()
	result := response["result"].(map[string]any)
	if result["isError"] != true {
		t.Fatal("offline tool should return tool error")
	}
	structured := result["structuredContent"].(map[string]any)
	failure := structured["error"].(map[string]any)
	if failure["code"] != "EDITOR_NOT_STARTED" {
		t.Fatal(failure)
	}
	input.Close()
	if err := cmd.Wait(); err != nil {
		t.Fatalf("exit: %v %s", err, stderr.String())
	}
	if stderr.Len() != 0 {
		t.Fatal(stderr.String())
	}
	if _, err := os.Stat(data); !os.IsNotExist(err) {
		t.Fatal("MCP mode must not create a client/data directory")
	}
}
func TestProxyUsesLiveBridge(t *testing.T) {
	static, data := t.TempDir(), t.TempDir()
	_ = os.WriteFile(filepath.Join(static, "tool-catalog.json"), []byte(`[{"name":"kap_test","inputSchema":{"type":"object"}}]`), 0600)
	host, err := localapi.StartHost(static, data, "serve")
	if err != nil {
		t.Fatal(err)
	}
	defer host.Close()
	if err = localapi.WriteDiscovery(data, host.Info()); err != nil {
		t.Fatal(err)
	}
	response := proxy(context.Background(), data, "kap_test", map[string]any{})
	if response.Error == nil || response.Error.Code != "EDITOR_OFFLINE" {
		t.Fatalf("%+v", response)
	}
}
