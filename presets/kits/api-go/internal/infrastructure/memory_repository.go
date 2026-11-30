package infrastructure

import (
	"context"
	"sync"

	"example.com/mon-projet/internal/domain"
)

type MemoryRepository struct {
	mu    sync.RWMutex
	tasks map[domain.TaskID]domain.Task
}

func NewMemoryRepository(initial ...domain.Task) *MemoryRepository {
	repo := &MemoryRepository{tasks: make(map[domain.TaskID]domain.Task, len(initial))}
	for _, task := range initial {
		repo.tasks[task.ID] = task
	}
	return repo
}

func (r *MemoryRepository) FindByID(_ context.Context, id domain.TaskID) (domain.Task, bool, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	task, ok := r.tasks[id]
	return task, ok, nil
}

func (r *MemoryRepository) Save(_ context.Context, task domain.Task) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.tasks[task.ID] = task
	return nil
}
