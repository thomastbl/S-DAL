// Package application contient les cas d'usage et les ports vers l'extérieur.
package application

import (
	"context"

	"example.com/mon-projet/internal/domain"
)

// TaskRepository est le port de persistance des tâches.
type TaskRepository interface {
	FindByID(ctx context.Context, id domain.TaskID) (domain.Task, bool, error)
	Save(ctx context.Context, task domain.Task) error
}

// CompleteTask termine une tâche et la sauvegarde.
func CompleteTask(ctx context.Context, repo TaskRepository, id domain.TaskID) (domain.Task, error) {
	task, found, err := repo.FindByID(ctx, id)
	if err != nil {
		return domain.Task{}, err
	}
	if !found {
		return domain.Task{}, domain.ErrNotFound
	}
	done, err := task.Complete()
	if err != nil {
		return task, err
	}
	return done, repo.Save(ctx, done)
}
