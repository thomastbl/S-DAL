"""Racine de composition : seul endroit qui assemble les couches."""

import sys

from app.domain.task import Task
from app.infrastructure.memory_repository import MemoryTaskRepository
from app.presentation.cli import run


def main() -> None:
    repository = MemoryTaskRepository([Task(id="demo", title="Découvrir le template")])
    sys.stdout.write(run(repository, sys.argv[1:]) + "\n")


if __name__ == "__main__":
    main()
