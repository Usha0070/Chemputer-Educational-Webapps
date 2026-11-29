// Every MCQ answer given on this device (practice pages, revision and model tests), kept in localStorage so the
// revision page can show progress and bring back the questions answered wrong. No account, nothing leaves the device.
export const LOG_KEY = 'chemputer:mcq-log';

export interface LogEntry {
  /** result of the latest try: 1 right, 0 wrong */
  last: 0 | 1;
  /** tries and right answers so far */
  n: number;
  ok: number;
  /** time of the latest try (ms) */
  t: number;
}
export type McqLog = Record<string, LogEntry>;

export function readLog(): McqLog {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    const data: unknown = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? (data as McqLog) : {};
  } catch {
    return {};
  }
}

function writeLog(log: McqLog) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log));
  } catch {
    /* storage full or blocked: progress is not kept */
  }
}

/** Record answers (question id → right?) in one write. */
export function recordAnswers(results: [id: string, right: boolean][]): McqLog {
  const log = readLog();
  const now = Date.now();
  for (const [id, right] of results) {
    const prev = log[id];
    log[id] = { last: right ? 1 : 0, n: (prev?.n ?? 0) + 1, ok: (prev?.ok ?? 0) + (right ? 1 : 0), t: now };
  }
  writeLog(log);
  return log;
}

export const recordAnswer = (id: string, right: boolean): McqLog => recordAnswers([[id, right]]);

/** Questions whose latest answer was wrong: they come back on the revision page until answered right. */
export const isWrong = (log: McqLog, id: string): boolean => log[id]?.last === 0;
