package presentation

import (
	"context"
	"errors"
	"fmt"

	"example.com/mon-projet/internal/application"
	"example.com/mon-projet/internal/domain"
)

func Run(ctx context.Context, repo application.TaskRepository, args []string) string {
	if len(args) == 0 {
		return "Usage : complete <id>"
	}
	task, err := application.CompleteTask(ctx, repo, domain.TaskID(args[0]))
	switch {
	case errors.Is(err, domain.ErrNotFound):
		return fmt.Sprintf("Aucune tâche %s.", args[0])
	case errors.Is(err, domain.ErrAlreadyDone):
		return fmt.Sprintf("La tâche %s est déjà terminée.", args[0])
	case err != nil:
		return fmt.Sprintf("Erreur : %v", err)
	}
	return fmt.Sprintf("Tâche « %s » terminée.", task.Title)
}
