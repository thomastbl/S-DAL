import type { TaskId } from './domain/task.ts';
import { InMemoryTaskRepository } from './infrastructure/in-memory-task-repository.ts';
import { runCli } from './presentation/cli.ts';

const repository = new InMemoryTaskRepository([{ id: 'demo' as TaskId, title: 'Découvrir le template', done: false }]);
console.log(await runCli(repository, process.argv.slice(2)));
