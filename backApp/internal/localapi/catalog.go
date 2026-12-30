package localapi

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"github.com/google/jsonschema-go/jsonschema"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"os"
	"path/filepath"
	"regexp"
)

type Catalog struct {
	Tools   []*mcp.Tool
	Schemas map[string]*jsonschema.Resolved
	Hash    string
}

func LoadCatalog(staticDir string) (*Catalog, error) {
	path := filepath.Join(staticDir, "tool-catalog.json")
	info, err := os.Stat(path)
	if err != nil {
		return nil, fmt.Errorf("读取工具目录：%w", err)
	}
	if info.Size() > 4<<20 {
		return nil, fmt.Errorf("工具目录超过4MB")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return parseCatalog(data, false)
}

func parseCatalog(data []byte, dynamic bool) (*Catalog, error) {
	var err error
	var entries []*mcp.Tool
	if err = json.Unmarshal(data, &entries); err != nil {
		var wrapper struct {
			Tools []*mcp.Tool `json:"tools"`
		}
		if err = json.Unmarshal(data, &wrapper); err != nil {
			return nil, err
		}
		entries = wrapper.Tools
	}
	if !dynamic && (len(entries) == 0 || len(entries) > 512) {
		return nil, fmt.Errorf("工具目录为空或超过512项")
	}
	hash := sha256.Sum256(data)
	c := &Catalog{Tools: entries, Schemas: map[string]*jsonschema.Resolved{}, Hash: hex.EncodeToString(hash[:])}
	pattern := regexp.MustCompile(`^kap_[a-z0-9_]{1,80}$`)
	for _, tool := range entries {
		if dynamic && (tool == nil || !regexp.MustCompile("^kap_ext_[a-z0-9_]+$").MatchString(tool.Name)) {
			return nil, fmt.Errorf("扩展工具命名无效")
		}
		if tool == nil || !pattern.MatchString(tool.Name) || c.Schemas[tool.Name] != nil {
			return nil, fmt.Errorf("工具名称无效或重复")
		}
		encoded, _ := json.Marshal(tool.InputSchema)
		var schema jsonschema.Schema
		if err = json.Unmarshal(encoded, &schema); err != nil || schema.Type != "object" {
			return nil, fmt.Errorf("工具%s参数schema无效", tool.Name)
		}
		resolved, err := schema.Resolve(nil)
		if err != nil {
			return nil, err
		}
		c.Schemas[tool.Name] = resolved
	}
	return c, nil
}
func (c *Catalog) Validate(name string, args map[string]any) error {
	schema := c.Schemas[name]
	if schema == nil {
		return Failure("NOT_FOUND", "工具不存在")
	}
	if args == nil {
		args = map[string]any{}
	}
	if err := schema.Validate(args); err != nil {
		return Failure("INVALID_ARGUMENT", fmt.Sprintf("工具参数无效：%v", err))
	}
	return nil
}
