// This server only proves MCP transport/schema behavior; it is not an editor.
package main

import (
	"context"
	"errors"
	"log"
	"math"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type measureInput struct {
	WidthMM  float64 `json:"width_mm" jsonschema:"Sheet width in millimetres, greater than zero"`
	HeightMM float64 `json:"height_mm" jsonschema:"Sheet height in millimetres, greater than zero"`
}

type measureOutput struct {
	AreaMM2 float64 `json:"area_mm2" jsonschema:"Flat rectangular sheet area in square millimetres"`
	Proof   bool    `json:"proof"`
}

func measure(_ context.Context, _ *mcp.CallToolRequest, input measureInput) (*mcp.CallToolResult, measureOutput, error) {
	if input.WidthMM <= 0 || input.HeightMM <= 0 || math.IsInf(input.WidthMM*input.HeightMM, 0) {
		return nil, measureOutput{}, errors.New("width_mm and height_mm must be positive and produce a finite area")
	}
	return nil, measureOutput{AreaMM2: input.WidthMM * input.HeightMM, Proof: true}, nil
}

func main() {
	server := mcp.NewServer(&mcp.Implementation{Name: "kaplugineditor-native-proof", Version: "0.0.1"}, nil)
	mcp.AddTool(server, &mcp.Tool{
		Name: "proof_measure_sheet", Description: "Technical proof: calculate a rectangular sheet area without opening or changing a project.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, IdempotentHint: true},
	}, measure)
	// All diagnostics go to stderr. stdout contains only SDK protocol frames.
	if err := server.Run(context.Background(), &mcp.StdioTransport{}); err != nil {
		log.Fatal(err)
	}
}
