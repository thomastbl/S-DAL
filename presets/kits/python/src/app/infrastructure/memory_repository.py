"""Adaptateur : implémente le port de l'application (ici en mémoire ; demain une base de données)."""

from app.domain.task import Task


class MemoryTaskRepository:
    """Stocke les tâches en mémoire."""

    def __init__(self, initial: list[Task] | None = None) -> None:
        self._tasks = {task.id: task for task in initial or []}

    def find_by_id(self, task_id: str) -> Task | None:
        return self._tasks.get(task_id)

    def save(self, task: Task) -> None:
        self._tasks[task.id] = task
