// verify talks to the built server over real subprocess stdin/stdout.
// Raw JSON-RPC frames intentionally test interoperability independently of the SDK client.
package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

type frame struct {
	Direction string          `json:"direction"`
	Message   json.RawMessage `json:"message"`
}

type report struct {
	VerifiedAt string   `json:"verified_at"`
	Server     string   `json:"server"`
	Protocol   string   `json:"protocol"`
	Passed     bool     `json:"passed"`
	Checks     []string `json:"checks"`
	Transcript []frame  `json:"transcript"`
	Stderr     string   `json:"stderr"`
}

func main() {
	server := flag.String("server", "bin/mcp-proof.exe", "built proof server executable")
	output := flag.String("out", "evidence/mcp-transcript.json", "local report path")
	flag.Parse()
	if err := verify(*server, *output); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func verify(server, output string) error {
	absolute, err := filepath.Abs(server)
	if err != nil {
		return err
	}
	cmd := exec.Command(absolute)
	configureHidden(cmd)
	input, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	defer cmd.Process.Kill()
	defer input.Close()
	r := report{VerifiedAt: time.Now().UTC().Format(time.RFC3339), Server: absolute, Protocol: "2025-11-25"}
	lines := make(chan []byte, 16)
	errs := make(chan error, 1)
	go func() {
		scanner := bufio.NewScanner(stdout)
		for scanner.Scan() {
			lines <- append([]byte(nil), scanner.Bytes()...)
		}
		errs <- scanner.Err()
		close(lines)
	}()
	send := func(message any) error {
		data, err := json.Marshal(message)
		if err != nil {
			return err
		}
		r.Transcript = append(r.Transcript, frame{Direction: "client_to_server", Message: data})
		_, err = input.Write(append(data, '\n'))
		return err
	}
	receive := func(id float64) (map[string]any, error) {
		select {
		case data, ok := <-lines:
			if !ok {
				return nil, fmt.Errorf("server closed stdout: %v", <-errs)
			}
			var response map[string]any
			if err := json.Unmarshal(data, &response); err != nil {
				return nil, fmt.Errorf("stdout is not JSON-RPC: %w", err)
			}
			r.Transcript = append(r.Transcript, frame{Direction: "server_to_client", Message: data})
			if response["jsonrpc"] != "2.0" || response["id"] != id {
				return nil, fmt.Errorf("unexpected response envelope: %v", response)
			}
			return response, nil
		case <-time.After(10 * time.Second):
			return nil, fmt.Errorf("response %g timed out", id)
		}
	}
	rpc := func(id int, method string, params any) (map[string]any, error) {
		if err := send(map[string]any{"jsonrpc": "2.0", "id": id, "method": method, "params": params}); err != nil {
			return nil, err
		}
		return receive(float64(id))
	}
	response, err := rpc(1, "initialize", map[string]any{"protocolVersion": r.Protocol, "capabilities": map[string]any{}, "clientInfo": map[string]any{"name": "native-proof-wire-check", "version": "0.0.1"}})
	if err != nil {
		return err
	}
	result, ok := response["result"].(map[string]any)
	if !ok || result["protocolVersion"] != r.Protocol {
		return fmt.Errorf("initialize failed: %v", response)
	}
	r.Checks = append(r.Checks, "initialize negotiated 2025-11-25")
	if err := send(map[string]any{"jsonrpc": "2.0", "method": "notifications/initialized"}); err != nil {
		return err
	}
	response, err = rpc(2, "tools/list", map[string]any{})
	if err != nil {
		return err
	}
	result, ok = response["result"].(map[string]any)
	if !ok {
		return fmt.Errorf("tools/list failed: %v", response)
	}
	toolList, ok := result["tools"].([]any)
	if !ok || len(toolList) != 1 {
		return fmt.Errorf("unexpected tool catalog: %v", response)
	}
	tool, ok := toolList[0].(map[string]any)
	if !ok || tool["name"] != "proof_measure_sheet" {
		return errors.New("proof tool missing")
	}
	if _, ok := tool["inputSchema"].(map[string]any); !ok {
		return errors.New("input schema missing")
	}
	r.Checks = append(r.Checks, "tools/list returned the typed proof tool and JSON Schema")
	call := func(id int, arguments map[string]any) (map[string]any, error) {
		return rpc(id, "tools/call", map[string]any{"name": "proof_measure_sheet", "arguments": arguments})
	}
	response, err = call(3, map[string]any{"width_mm": 210, "height_mm": 297})
	if err != nil {
		return err
	}
	result, ok = response["result"].(map[string]any)
	if !ok || result["isError"] == true {
		return fmt.Errorf("valid call failed: %v", response)
	}
	structured, ok := result["structuredContent"].(map[string]any)
	if !ok || structured["area_mm2"] != float64(62370) || structured["proof"] != true {
		return fmt.Errorf("wrong structured result: %v", response)
	}
	r.Checks = append(r.Checks, "tools/call: 210 x 297 mm returned 62370 mm^2 as structuredContent")
	response, err = call(4, map[string]any{"width_mm": 210})
	if err != nil {
		return err
	}
	result, ok = response["result"].(map[string]any)
	if !ok || result["isError"] != true {
		return fmt.Errorf("missing required field was not rejected: %v", response)
	}
	r.Checks = append(r.Checks, "missing height_mm rejected by JSON Schema validation with isError=true")
	response, err = call(5, map[string]any{"width_mm": -1, "height_mm": 297})
	if err != nil {
		return err
	}
	result, ok = response["result"].(map[string]any)
	if !ok || result["isError"] != true {
		return fmt.Errorf("negative dimension not returned as tool error: %v", response)
	}
	r.Checks = append(r.Checks, "negative dimensions returned isError=true")
	if err := input.Close(); err != nil {
		return err
	}
	// Drain stdout before Wait to avoid truncating pipe reads.
	select {
	case data, ok := <-lines:
		if ok {
			return fmt.Errorf("unexpected trailing stdout: %s", data)
		}
	case <-time.After(5 * time.Second):
		return errors.New("server did not exit after stdin EOF")
	}
	if err := <-errs; err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	if err := cmd.Wait(); err != nil {
		return fmt.Errorf("server exit failed: %w", err)
	}
	r.Stderr = stderr.String()
	if r.Stderr != "" {
		return fmt.Errorf("unexpected server stderr: %s", r.Stderr)
	}
	r.Checks = append(r.Checks, "stdin EOF caused clean exit 0; stdout was protocol-only; stderr empty")
	r.Passed = true
	data, err := json.MarshalIndent(r, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(output), 0755); err != nil {
		return err
	}
	if err := os.WriteFile(output, append(data, '\n'), 0644); err != nil {
		return err
	}
	fmt.Printf("PASS: %d checks; transcript: %s\n", len(r.Checks), output)
	return nil
}
