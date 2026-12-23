import { describe, expect, it, vi } from 'vitest';
import { decideAutoHandoff, type AutoHandoffState } from './autoHandoff.js';
import { trackBackgroundTasks, type ActiveSession } from './sessionManager.js';

vi.mock('../utils/deckNotify.js', () => ({ notifyDeckName: vi.fn() })); // never the device's real deck

const base: AutoHandoffState = {
  threshold: 25,
  pct: 26.2,
  sessionName: 'mmstt-총괄',
  idle: true,
  busy: false,
  inProgress: false,
  sentAfter: 0,
  resultsAfter: 0,
  noteWritten: false,
  off: false,
};

describe('decideAutoHandoff', () => {
  it('starts a handoff when a named session is idle at or over the threshold', () => {
    expect(decideAutoHandoff(base)).toBe('start');
    expect(decideAutoHandoff({ ...base, pct: 25 })).toBe('start');
  });

  it('does nothing under the threshold, when off, unnamed or the context use is unknown', () => {
    expect(decideAutoHandoff({ ...base, pct: 24.9 })).toBe('none');
    expect(decideAutoHandoff({ ...base, threshold: 0 })).toBe('none');
    expect(decideAutoHandoff({ ...base, off: true })).toBe('none');
    expect(decideAutoHandoff({ ...base, sessionName: undefined })).toBe('none');
    expect(decideAutoHandoff({ ...base, pct: null })).toBe('none');
  });

  it('never starts while a turn runs, a message waits or a background task runs', () => {
    expect(decideAutoHandoff({ ...base, idle: false })).toBe('none');
    expect(decideAutoHandoff({ ...base, busy: true })).not.toBe('start');
    expect(decideAutoHandoff({ ...base, idle: false, busy: true })).toBe('none');
  });

  it('tells a session over the threshold with background tasks to wind down, once', () => {
    expect(decideAutoHandoff({ ...base, busy: true })).toBe('wind_down');
    expect(decideAutoHandoff({ ...base, busy: true, windDownSent: true })).toBe('none');
    expect(decideAutoHandoff({ ...base, busy: true, pct: 24.9 })).toBe('none');
    expect(decideAutoHandoff({ ...base, busy: true, off: true })).toBe('none');
    expect(decideAutoHandoff({ ...base, busy: true, sessionName: undefined })).toBe('none');
    expect(decideAutoHandoff({ ...base, windDownSent: true })).toBe('start'); // the tasks are done
  });

  it('asked with /a4d next it starts whatever the context use and the off switch, but still waits its turn', () => {
    const next = { ...base, forced: true };
    expect(decideAutoHandoff({ ...next, pct: 3 })).toBe('start');
    expect(decideAutoHandoff({ ...next, pct: null, threshold: 0, off: true })).toBe('start');
    expect(decideAutoHandoff({ ...next, idle: false })).toBe('none'); // the turn goes first
    expect(decideAutoHandoff({ ...next, pct: 3, busy: true })).toBe('wind_down');
    expect(decideAutoHandoff({ ...next, pct: 3, busy: true, windDownSent: true })).toBe('none');
    expect(decideAutoHandoff({ ...next, sessionName: undefined })).toBe('none');
  });

  it('clears only after exactly the handoff turn ended with a note, idle and with no task left', () => {
    const asked = { ...base, inProgress: true, resultsAfter: 1 };
    expect(decideAutoHandoff({ ...asked, noteWritten: true })).toBe('clear');
    expect(decideAutoHandoff({ ...asked, noteWritten: true, resultsAfter: 0 })).toBe('wait'); // the turn still runs
    expect(decideAutoHandoff({ ...asked, noteWritten: true, idle: false })).toBe('wait');
    expect(decideAutoHandoff({ ...asked, noteWritten: true, busy: true })).toBe('wait');
    expect(decideAutoHandoff({ ...asked, noteWritten: true, pct: 10 })).toBe('clear'); // the threshold no longer matters
    expect(decideAutoHandoff({ ...asked, noteWritten: false })).toBe('give_up');
  });

  it('asks again when anything ran after the request, so the note never misses a turn', () => {
    const asked = { ...base, inProgress: true, resultsAfter: 1, noteWritten: true };
    expect(decideAutoHandoff({ ...asked, sentAfter: 1 })).toBe('stale'); // a user or inbox message
    expect(decideAutoHandoff({ ...asked, resultsAfter: 2 })).toBe('stale'); // a turn of the CLI's own
    expect(decideAutoHandoff({ ...asked, sentAfter: 1, noteWritten: false })).toBe('stale'); // not a failure
  });
});

describe('trackBackgroundTasks', () => {
  const fresh = () => ({ backgroundTasks: new Set<string>() }) as ActiveSession;

  it('follows task edges while the CLI sends no task set', () => {
    const s = fresh();
    trackBackgroundTasks(s, { subtype: 'task_started', task_id: 'a', is_backgrounded: true });
    trackBackgroundTasks(s, { subtype: 'task_started', task_id: 'f', is_backgrounded: false }); // ends inside its turn
    trackBackgroundTasks(s, { subtype: 'task_started', task_id: 'w', is_backgrounded: true, skip_transcript: true }); // housekeeping
    expect([...s.backgroundTasks]).toEqual(['a']);
    trackBackgroundTasks(s, { subtype: 'task_notification', task_id: 'a', status: 'completed' });
    expect(s.backgroundTasks.size).toBe(0);
  });

  it('replaces the set from background_tasks_changed, leaves watchers out, then trusts only the set', () => {
    const s = fresh();
    trackBackgroundTasks(s, {
      subtype: 'background_tasks_changed',
      tasks: [{ task_id: 'b' }, { task_id: 'mon', ambient: true }],
    });
    expect([...s.backgroundTasks]).toEqual(['b']);
    trackBackgroundTasks(s, { subtype: 'task_started', task_id: 'mon2', is_backgrounded: true }); // a watcher's edge: not counted
    expect([...s.backgroundTasks]).toEqual(['b']);
    trackBackgroundTasks(s, { subtype: 'background_tasks_changed', tasks: [] });
    expect(s.backgroundTasks.size).toBe(0);
  });

  it('ignores other system messages', () => {
    const s = fresh();
    trackBackgroundTasks(s, { subtype: 'init', session_id: 'x' });
    expect(s.backgroundTasks.size).toBe(0);
  });
});
