"""Cas d'usage : orchestre le domaine à travers un port."""

from typing import Protocol

from app.domain.task import NotFoundError, Task


class TaskRepository(Protocol):
    """Port de persistance : ce dont l'application a besoin, sans dire comment c'est fait."""

    def find_by_id(self, task_id: str) -> Task | None: ...

    def save(self, task: Task) -> None: ...


def complete_task(repository: TaskRepository, task_id: str) -> Task:
    """Termine une tâche et la sauvegarde."""
    task = repository.find_by_id(task_id)
    if task is None:
        raise NotFoundError(task_id)
    done = task.complete()
    repository.save(done)
    return done
