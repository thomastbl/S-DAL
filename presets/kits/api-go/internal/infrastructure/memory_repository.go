// Package infrastructure implémente les ports de l'application.
package infrastructure

import (
	"context"
	"sync"

	"example.com/mon-projet/internal/domain"
)

// MemoryRepository stocke les tâches en mémoire.
type MemoryRepository struct {
	mu    sync.RWMutex
	tasks map[domain.TaskID]domain.Task
}

// NewMemoryRepository crée un dépôt pré-rempli.
func NewMemoryRepository(initial ...domain.Task) *MemoryRepository {
	repo := &MemoryRepository{tasks: make(map[domain.TaskID]domain.Task, len(initial))}
	for _, task := range initial {
		repo.tasks[task.ID] = task
	}
	return repo
}

// FindByID renvoie la tâche si elle existe.
func (r *MemoryRepository) FindByID(_ context.Context, id domain.TaskID) (domain.Task, bool, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	task, ok := r.tasks[id]
	return task, ok, nil
}

// Save enregistre la tâche.
func (r *MemoryRepository) Save(_ context.Context, task domain.Task) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.tasks[task.ID] = task
	return nil
}
