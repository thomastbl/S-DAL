from dataclasses import dataclass, replace


class TaskError(Exception):
    pass


class AlreadyDoneError(TaskError):
    pass


class NotFoundError(TaskError):
    pass


@dataclass(frozen=True)
class Task:
    id: str
    title: str
    done: bool = False

    def complete(self) -> "Task":
        if self.done:
            raise AlreadyDoneError(self.id)
        return replace(self, done=True)
