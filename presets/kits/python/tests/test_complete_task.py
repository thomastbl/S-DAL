import pytest

from app.application.complete_task import complete_task
from app.domain.task import AlreadyDoneError, NotFoundError, Task
from app.infrastructure.memory_repository import MemoryTaskRepository


def test_termine_une_tache_ouverte_et_la_sauvegarde() -> None:
    repository = MemoryTaskRepository([Task(id="t1", title="Écrire la spec")])
    assert complete_task(repository, "t1").done is True
    saved = repository.find_by_id("t1")
    assert saved is not None and saved.done is True


def test_refuse_une_tache_deja_terminee() -> None:
    repository = MemoryTaskRepository([Task(id="t2", title="Déjà faite", done=True)])
    with pytest.raises(AlreadyDoneError):
        complete_task(repository, "t2")


def test_signale_une_tache_introuvable() -> None:
    with pytest.raises(NotFoundError):
        complete_task(MemoryTaskRepository(), "absente")
