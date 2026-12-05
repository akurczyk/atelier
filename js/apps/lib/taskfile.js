// Tasks as documents. Each to-do is a tiny readable text file `<Title>.task`:
//
//   Title: Send the essay draft to Priya
//   Done: no
//   Due: 2026-12-14            (YYYY-MM-DD or YYYY-MM-DDTHH:MM, optional)
//   Priority: high             (high | medium | low, optional)
//   Flagged: yes
//   List: Work
//
//   Notes, as free text after the blank line.
//
// Lists are folders in Home/Tasks (Inbox, Work, Home); their manual order is `meta.order` (task ids)
// on the folder. Smart lists (Today, Upcoming, Flagged, Done) are smart folders in Home/Tasks.
// The extractor derives `title done due priority flagged list`, so any app can query them
// (`kind:task due:today -done:yes`) — Calendar shows tasks with a `due`.
import { vfs } from '../../core/vfs.js';
import { isoDate } from './store.js';

export const ROOT = 'tasks-home';
export const INBOX = 'tasks-inbox';
export const PRIORITIES = ['high', 'medium', 'low'];
export const PRIORITY_COLOR = { high: '#e5484d', medium: '#f59f00', low: '#3b5bdb' };
export const SMART = [
  { id: 'tasks-today', name: 'Today', query: 'kind:task due:today -done:yes', icon: 'sun' },
  { id: 'tasks-upcoming', name: 'Upcoming', query: 'kind:task due:week -done:yes', icon: 'calendar' },
  { id: 'tasks-flagged', name: 'Flagged', query: 'kind:task is:flagged -done:yes', icon: 'flag' },
  { id: 'tasks-done', name: 'Done', query: 'kind:task done:yes', icon: 'check' },
];

vfs.registerKind({ ext: ['task'], kind: 'task', label: 'Task', app: 'tasks', icon: 'check' });

const YES = /^(yes|true|1|x|done)$/i;
/** Parse a .task file → { title, done, due, priority, flagged, list, notes }. */
export function parseTask(text) {
  const t = String(text || '').replace(/\r/g, '');
  const cut = t.indexOf('\n\n');
  const head = cut < 0 ? t : t.slice(0, cut), notes = cut < 0 ? '' : t.slice(cut + 2);
  const f = {};
  for (const line of head.split('\n')) {
    const m = /^([A-Za-z]+):[ \t]*(.*)$/.exec(line);
    if (m) f[m[1].toLowerCase()] = m[2].trim();
  }
  const due = /^\d{4}-\d\d-\d\d(T\d\d:\d\d)?$/.test(f.due || '') ? f.due : '';
  const pr = (f.priority || '').toLowerCase();
  return {
    title: f.title || '', done: YES.test(f.done || ''), due, priority: PRIORITIES.includes(pr) ? pr : '',
    flagged: YES.test(f.flagged || ''), list: f.list || '', notes: notes.replace(/\s+$/, ''),
  };
}
/** Format a task as file text (round-trips with parseTask). */
export function formatTask(x) {
  const lines = [`Title: ${(x.title || '').replace(/\n/g, ' ')}`, `Done: ${x.done ? 'yes' : 'no'}`];
  if (x.due) lines.push(`Due: ${x.due}`);
  if (x.priority) lines.push(`Priority: ${x.priority}`);
  if (x.flagged) lines.push('Flagged: yes');
  if (x.list) lines.push(`List: ${x.list}`);
  return lines.join('\n') + '\n' + (x.notes ? '\n' + x.notes + '\n' : '');
}
export const taskFileName = title => (String(title || 'New Task').replace(/[/\\:\n]/g, '-').trim().slice(0, 60) || 'New Task') + '.task';

vfs.registerExtractor('task', n => {
  const x = parseTask(n.content);
  return { title: x.title || n.name.replace(/\.task$/i, ''), done: x.done, due: x.due || undefined, priority: x.priority || undefined,
    flagged: x.flagged, list: vfs.get(n.parent)?.name || x.list || '' };
});
vfs.describeProp('due', { label: 'Due', type: 'date' });
vfs.describeProp('done', { label: 'Done', type: 'bool' });
vfs.describeProp('priority', { label: 'Priority', type: 'text', values: PRIORITIES });
vfs.describeProp('list', { label: 'List' });

// ---------------------------------------------------------------------------- seed
function sample() {
  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return isoDate(x); };
  return {
    Inbox: [
      { title: 'Call Mum about Sunday lunch', due: d(0), flagged: true, notes: 'Ask whether to bring the vinho verde.' },
      { title: 'Buy climbing chalk', due: d(2) },
      { title: 'Ask Jonas for A Pattern Language back', priority: 'low' },
      { title: 'Try the new café on the corner', notes: 'Maya says the cardamom buns are worth it.' },
    ],
    Work: [
      { title: 'Review Maya’s inspector mockups', due: d(0) + 'T10:00', priority: 'high', notes: 'Project X/Inspector notes.doc — before the design review.' },
      { title: 'Prepare the roadmap sync agenda', due: d(1), priority: 'medium' },
      { title: 'Pick a screenshot for Figure 1', due: d(3), notes: 'Priya asked for one. The inspector wireframe could work.' },
      { title: 'Send the essay draft to Priya', due: d(9), priority: 'high', flagged: true },
      { title: 'Book the user-test room for January', priority: 'low' },
      { title: 'Write the Project X brief', done: true },
    ],
    Home: [
      { title: 'Pay the internet bill', due: d(-1), priority: 'high' },
      { title: 'Groceries: coffee beans, oat milk, lemons', due: d(4) },
      { title: 'Plan the weekend in the mountains', due: d(11), notes: 'Trains, a hut, the lake Sam photographed?' },
      { title: 'Water the plants', done: true },
    ],
  };
}

vfs.registerFolder({
  id: ROOT, name: 'Tasks',
  fill(dir, add) {
    const ids = { Inbox: INBOX, Work: 'tasks-work', Home: 'tasks-homelist' };
    const lists = sample();
    for (const [name, tasks] of Object.entries(lists)) {
      const f = add(dir, name, { type: 'dir', id: ids[name], meta: { tasklist: true, order: [] } });
      const seen = new Set();
      for (const t of tasks) {
        let fn = taskFileName(t.title);
        for (let i = 2; seen.has(fn.toLowerCase()); i++) fn = taskFileName(`${t.title} ${i}`);
        seen.add(fn.toLowerCase());
        const n = add(f.id, fn, { kind: 'task', content: formatTask({ ...t, list: name }) });
        f.meta.order.push(n.id);
      }
    }
    for (const s of SMART) add(dir, s.name, { type: 'dir', id: s.id, meta: { query: s.query, tasksmart: true } });
  },
});

export const ensureTasks = () => vfs.ensureFolder(ROOT);
export const isTask = n => n?.kind === 'task' && n.type === 'file';
/** The real list folders in Home/Tasks (Inbox first). */
export function taskLists() {
  if (!vfs.get(ROOT)) return [];
  return vfs.children(ROOT).filter(n => n.type === 'dir' && !vfs.isSmart(n))
    .sort((a, b) => (b.id === INBOX) - (a.id === INBOX));
}
/** The smart lists that exist in Home/Tasks (users may delete them in Files). */
export const smartLists = () => SMART.map(s => ({ ...s, node: vfs.get(s.id) })).filter(s => s.node);
export const readTask = n => ({ ...parseTask(n?.content), id: n?.id });
