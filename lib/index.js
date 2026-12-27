// dsh-task-tracker — self-contained todo inbox for the agent and the Web UI.
//
// Storage: local tasks.json (standard node:fs, atomic write).
// Three agent tools:
//   todo_add   — create a task
//   todo_list  — list tasks (optional status filter)
//   todo_done  — mark a task completed (status=completed)
//
// The REST API for the Web UI is registered through ctx.webServer.register.

import Schema from '@deepseek-ai/schemastery';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { TaskStore } from './storage.js';
import { registerRoutes } from './routes.js';
import { registerPluginUpdater } from './updater.js';

export const name = 'dsh-task-tracker';
export const inject = ['tools', 'webServer'];

function unwrapValue(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    if (typeof val.value === 'string') return val.value.trim();
    if (typeof val.valueOf === 'function') {
      const v = val.valueOf();
      if (typeof v === 'string') return v.trim();
    }
    if (typeof val.toString === 'function') {
      const s = String(val);
      if (s && s !== '[object Object]') return s.trim();
    }
  }
  return '';
}

export const Config = Schema.object({
  /** Path to tasks.json. Empty = default (~/.dsh/task-tracker/tasks.json). */
  filePath: Schema.string().default('').volatile(),
});

export function apply(ctx, config = {}) {
  const resolvedPath = unwrapValue(config?.filePath);
  let store = new TaskStore({ filePath: resolvedPath });

  const render = (_a, v) => [{ type: 'text', text: String(v ?? 'ok') }];

  const register = (name_, params, desc, exec) =>
    ctx.tools.register(defineTool({
      name: name_,
      description: desc,
      parameters: params,
      output: { schema: { type: 'string' }, render },
      async execute(args, execCtx) {
        return await exec(args, execCtx);
      },
    }));

  const setup = () => {
    const disposers = [];

    if (ctx.webServer && typeof ctx.webServer.register === 'function') {
      const unregRoutes = registerRoutes(ctx, store);
      if (typeof unregRoutes === 'function') disposers.push(unregRoutes);
      const unregUpdater = registerPluginUpdater(ctx, {
        endpoint: '/dsh-task-tracker/api/updater',
        packageName: '@goodandready/dsh-task-tracker',
        manifestUrl: new URL('../package.json', import.meta.url),
      });
      if (typeof unregUpdater === 'function') disposers.push(unregUpdater);
    }

    if (ctx.tools && typeof ctx.tools.register === 'function') {
      disposers.push(
        register('todo_add',
          {
            title: { type: 'string', required: true, description: 'Task title.' },
            description: { type: 'string', description: 'Details (free-form, may span several lines).' },
            priority: { type: 'integer', description: 'Priority (0 by default).' },
            folder: { type: 'string', description: 'Folder / area (Inbox by default).' },
          },
          'Create a task in the tracker todo inbox. Use it for incidents, cron findings, research and ideas.',
          async (args) => {
            const t = store.create({
              title: args.title,
              description: args.description,
              priority: args.priority,
              folder: args.folder,
            });
            return `✅ Task created: ${t.id} — ${t.title}${t.folder ? ` [${t.folder}]` : ''}`;
          }),
        register('todo_list',
          {
            status: { type: 'string', description: 'Status filter (e.g. pending, completed). Empty = all.' },
            folder: { type: 'string', description: 'Folder/area filter (e.g. Inbox). Empty = all.' },
            limit: { type: 'integer', description: 'Maximum rows (30 by default).' },
          },
          'List tasks from the tracker todo inbox.',
          async (args) => {
            const items = store.list({ status: args.status, folder: args.folder, limit: args.limit ?? 30 });
            if (!items || items.length === 0) return '(todo is empty)';
            return items.map((t) =>
              `${t.status === 'completed' ? '✅' : '⬜'} [${t.id}] ${t.title}${t.status !== 'completed' ? ` ${t.status}` : ''}`,
            ).join('\n');
          }),
        register('todo_done',
          { id: { type: 'string', required: true, description: 'Task id (from todo_list).' } },
          'Mark a task in the todo inbox as completed (status=completed).',
          async (args) => {
            const updated = store.update(args.id, { status: 'completed' });
            if (!updated) {
              return `❌ Task ${args.id} not found.`;
            }
            return `✅ Task ${args.id} marked as completed.`;
          })
      );
    }

    return () => {
      for (const dispose of disposers) {
        if (typeof dispose === 'function') {
          try {
            dispose();
          } catch (_) { if (_) { /* best-effort */ }
            /* bestEffort */
          }
        }
      }
    };
  };

  if (typeof ctx.effect === 'function') {
    return ctx.effect(setup);
  }
  return setup();
}
