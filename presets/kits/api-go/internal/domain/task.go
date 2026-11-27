// Package domain contient les règles métier pures, sans dépendance vers l'extérieur.
package domain

import "errors"

// TaskID identifie une tâche.
type TaskID string

// Task est une tâche à faire.
type Task struct {
	ID    TaskID
	Title string
	Done  bool
}

// Erreurs métier typées.
var (
	ErrAlreadyDone = errors.New("tâche déjà terminée")
	ErrNotFound    = errors.New("tâche introuvable")
)

// Complete renvoie la tâche terminée, ou ErrAlreadyDone.
func (t Task) Complete() (Task, error) {
	if t.Done {
		return t, ErrAlreadyDone
	}
	t.Done = true
	return t, nil
}
