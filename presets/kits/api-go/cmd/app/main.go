// Racine de composition : seul endroit qui assemble les couches.
package main

import (
	"context"
	"fmt"
	"os"

	"example.com/mon-projet/internal/domain"
	"example.com/mon-projet/internal/infrastructure"
	"example.com/mon-projet/internal/presentation"
)

func main() {
	repo := infrastructure.NewMemoryRepository(domain.Task{ID: "demo", Title: "Découvrir le template"})
	fmt.Println(presentation.Run(context.Background(), repo, os.Args[1:]))
}
