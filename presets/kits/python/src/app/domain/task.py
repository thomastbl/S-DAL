"""Couche domaine : règles métier pures, sans framework ni entrée/sortie."""

from dataclasses import dataclass, replace


class TaskError(Exception):
    """Erreur métier typée."""


class AlreadyDoneError(TaskError):
    """La tâche est déjà terminée."""


class NotFoundError(TaskError):
    """La tâche n'existe pas."""


@dataclass(frozen=True)
class Task:
    """Une tâche à faire."""

    id: str
    title: str
    done: bool = False

    def complete(self) -> "Task":
        """Renvoie la tâche terminée, ou lève AlreadyDoneError."""
        if self.done:
            raise AlreadyDoneError(self.id)
        return replace(self, done=True)
