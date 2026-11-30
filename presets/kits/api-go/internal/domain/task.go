package domain

import "errors"

type TaskID string

type Task struct {
	ID    TaskID
	Title string
	Done  bool
}

var (
	ErrAlreadyDone = errors.New("tâche déjà terminée")
	ErrNotFound    = errors.New("tâche introuvable")
)

func (t Task) Complete() (Task, error) {
	if t.Done {
		return t, ErrAlreadyDone
	}
	t.Done = true
	return t, nil
}
