package main

import (
	"kaplugineditor/internal/app"
	"log"
	"os"
)

func main() {
	if err := app.Run(); err != nil {
		log.Printf("KaPluginEditor: %v", err)
		os.Exit(1)
	}
}
