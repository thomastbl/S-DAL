// Couche domaine : règles métier pures, sans framework ni entrée/sortie.
export type TaskId = string & { readonly brand: 'TaskId' };

export interface Task {
  readonly id: TaskId;
  readonly title: string;
  readonly done: boolean;
}

export type TaskError = { kind: 'already-done'; id: TaskId } | { kind: 'not-found'; id: TaskId };

export function completeTask(task: Task): Task | TaskError {
  if (task.done) return { kind: 'already-done', id: task.id };
  return { ...task, done: true };
}

export const isTaskError = (value: Task | TaskError): value is TaskError => 'kind' in value;
