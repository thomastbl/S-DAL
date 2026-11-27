"""Présentation : traduit une entrée utilisateur en appel de cas d'usage, et le résultat en texte."""

from app.application.complete_task import TaskRepository, complete_task
from app.domain.task import AlreadyDoneError, NotFoundError


def run(repository: TaskRepository, args: list[str]) -> str:
    """Exécute « complete <id> » et renvoie le texte à afficher."""
    if not args:
        return "Usage : complete <id>"
    try:
        task = complete_task(repository, args[0])
    except NotFoundError:
        return f"Aucune tâche {args[0]}."
    except AlreadyDoneError:
        return f"La tâche {args[0]} est déjà terminée."
    return f"Tâche « {task.title} » terminée."
