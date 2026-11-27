package application_test

import (
	"context"
	"errors"
	"testing"

	"example.com/mon-projet/internal/application"
	"example.com/mon-projet/internal/domain"
	"example.com/mon-projet/internal/infrastructure"
)

func TestCompleteTask(t *testing.T) {
	ctx := context.Background()
	repo := infrastructure.NewMemoryRepository(
		domain.Task{ID: "ouverte", Title: "Écrire la spec"},
		domain.Task{ID: "faite", Title: "Déjà faite", Done: true},
	)

	t.Run("termine une tâche ouverte", func(t *testing.T) {
		got, err := application.CompleteTask(ctx, repo, "ouverte")
		if err != nil || !got.Done {
			t.Fatalf("attendu tâche terminée, obtenu %+v, %v", got, err)
		}
	})
	t.Run("refuse une tâche déjà terminée", func(t *testing.T) {
		if _, err := application.CompleteTask(ctx, repo, "faite"); !errors.Is(err, domain.ErrAlreadyDone) {
			t.Fatalf("attendu ErrAlreadyDone, obtenu %v", err)
		}
	})
	t.Run("signale une tâche introuvable", func(t *testing.T) {
		if _, err := application.CompleteTask(ctx, repo, "absente"); !errors.Is(err, domain.ErrNotFound) {
			t.Fatalf("attendu ErrNotFound, obtenu %v", err)
		}
	})
}
