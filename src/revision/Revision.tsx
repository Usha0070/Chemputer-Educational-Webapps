// MCQ revision (page: src/pages/ssc/mcq/index.astro). Three things, all on this device:
// - progress: per chapter, how many questions were tried and how many are right now
// - revision: the questions whose latest answer was wrong, one at a time with the explanation; a right answer
//   takes a question off the list
// - model test: chosen chapters, 10/25/50 questions, board pace (1 minute per question, like the SSC MCQ paper),
//   answers can be changed until submitting, then a full review. A test in progress survives a reload.
import { useEffect, useMemo, useRef, useState } from 'react';
import { bn, bnPad } from '@/chem/format';
import { isWrong, readLog, recordAnswer, recordAnswers, type McqLog } from '@/lib/mcq-log';
import { cx, Icon, Segmented } from '@/ui/primitives';
import type { Bank, BankQuestion } from './bank';

const LETTERS = ['ক', 'খ', 'গ', 'ঘ'];
const ROMAN = ['i', 'ii', 'iii'];
const EXAM_KEY = 'chemputer:mcq-exam';
const SIZES = [10, 25, 50] as const;

function loadBank(): Bank {
  try {
    return JSON.parse(document.getElementById('mcq-bank')?.textContent ?? '') as Bank;
  } catch {
    return { chapters: [], questions: [] };
  }
}

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${bnPad(Math.floor(s / 60))}:${bnPad(s % 60)}`;
};

// ---- saved model test ----------------------------------------------------------------------------------------------
interface SavedExam {
  ids: string[];
  answers: (number | null)[];
  /** end time (ms), or null for an untimed test */
  deadline: number | null;
  started: number;
}
function readExam(): SavedExam | null {
  try {
    const e = JSON.parse(localStorage.getItem(EXAM_KEY) ?? 'null') as SavedExam | null;
    return e && Array.isArray(e.ids) && Array.isArray(e.answers) && e.ids.length === e.answers.length ? e : null;
  } catch {
    return null;
  }
}
function writeExam(e: SavedExam | null) {
  try {
    if (e) localStorage.setItem(EXAM_KEY, JSON.stringify(e));
    else localStorage.removeItem(EXAM_KEY);
  } catch {
    /* the test still works, it just won't survive a reload */
  }
}

type View =
  | { kind: 'home' }
  | { kind: 'practice'; ids: string[] }
  | { kind: 'exam'; exam: SavedExam }
  | { kind: 'result'; exam: SavedExam; finished: number };

export default function Revision() {
  const bank = useMemo(loadBank, []);
  const byId = useMemo(() => new Map(bank.questions.map((q) => [q.id, q])), [bank]);
  const [log, setLog] = useState<McqLog>(() => readLog());
  const [view, setView] = useState<View>(() => {
    const saved = readExam();
    // a test from an older build may name questions that changed since: drop it
    if (saved && saved.ids.every((id) => byId.has(id))) return { kind: 'exam', exam: saved };
    if (saved) writeExam(null);
    return { kind: 'home' };
  });
  const top = useRef<HTMLDivElement>(null);
  const go = (v: View) => {
    setView(v);
    setLog(readLog());
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }));
  };

  if (!bank.questions.length) return <p className="text-muted">প্রশ্ন পাওয়া যায়নি। পাতাটি আবার লোড করো।</p>;

  return (
    <div ref={top} className="mcq scroll-mt-20" data-ready="true" data-revision={view.kind}>
      {view.kind === 'home' && (
        <Home
          bank={bank}
          log={log}
          onPractice={(ids) => go({ kind: 'practice', ids })}
          onExam={(exam) => {
            writeExam(exam);
            go({ kind: 'exam', exam });
          }}
        />
      )}
      {view.kind === 'practice' && <Practice questions={view.ids.map((id) => byId.get(id)!)} onDone={() => go({ kind: 'home' })} />}
      {view.kind === 'exam' && (
        <Exam
          questions={view.exam.ids.map((id) => byId.get(id)!)}
          exam={view.exam}
          onSubmit={(exam) => {
            writeExam(null);
            recordAnswers(
              exam.ids.flatMap((id, i) =>
                exam.answers[i] == null ? [] : [[id, exam.answers[i] === byId.get(id)!.a] as [string, boolean]],
              ),
            );
            go({ kind: 'result', exam, finished: Date.now() });
          }}
          onQuit={() => {
            writeExam(null);
            go({ kind: 'home' });
          }}
        />
      )}
      {view.kind === 'result' && (
        <Result
          bank={bank}
          questions={view.exam.ids.map((id) => byId.get(id)!)}
          exam={view.exam}
          finished={view.finished}
          onPractice={(ids) => go({ kind: 'practice', ids })}
          onHome={() => go({ kind: 'home' })}
        />
      )}
    </div>
  );
}

// ---- home: progress, wrong questions, test setup -----------------------------------------------------------------
function Home({
  bank,
  log,
  onPractice,
  onExam,
}: {
  bank: Bank;
  log: McqLog;
  onPractice: (ids: string[]) => void;
  onExam: (exam: SavedExam) => void;
}) {
  const wrong = bank.questions.filter((q) => isWrong(log, q.id));
  const tried = bank.questions.filter((q) => log[q.id]);
  const right = tried.filter((q) => log[q.id]!.last === 1);
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(bank.chapters.map((c) => c.n)));
  const [size, setSize] = useState<(typeof SIZES)[number]>(25);
  const [timed, setTimed] = useState<'on' | 'off'>('on');
  const pool = bank.questions.filter((q) => chosen.has(q.c));
  const count = Math.min(size, pool.length);
  const all = chosen.size === bank.chapters.length;

  const toggle = (n: number) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  const start = () => {
    // spread the test over the chosen chapters: questions not tried yet and ones answered wrong come first
    const weight = (q: BankQuestion) => (!log[q.id] ? 0 : log[q.id]!.last === 0 ? 1 : 2);
    const picked = shuffle(pool)
      .sort((a, b) => weight(a) - weight(b))
      .slice(0, count);
    const ids = shuffle(picked).map((q) => q.id);
    const now = Date.now();
    onExam({ ids, answers: ids.map(() => null), deadline: timed === 'on' ? now + count * 60_000 : null, started: now });
  };

  return (
    <div className="space-y-6">
      <section className="panel panel-pad" aria-labelledby="rev-progress">
        <h2 id="rev-progress" className="flex items-center gap-2 text-xl font-bold">
          <Icon name="chart" className="h-5 w-5 text-gold" /> তোমার অগ্রগতি
        </h2>
        {tried.length === 0 ? (
          <p className="mt-2 text-sm text-muted">
            এখনো কোনো প্রশ্নের উত্তর দাওনি। নিচে মডেল টেস্ট দিয়ে শুরু করো, বা অধ্যায়ের MCQ পাতায় যাও।
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted" data-progress-summary>
            {bn(bank.questions.length)}টির মধ্যে {bn(tried.length)}টি প্রশ্ন চেষ্টা করেছ; এখন {bn(right.length)}টি ঠিক।
          </p>
        )}
        <ul className="mt-4 space-y-2.5">
          {bank.chapters.map((c) => {
            const qs = bank.questions.filter((q) => q.c === c.n);
            const t = qs.filter((q) => log[q.id]).length;
            const r = qs.filter((q) => log[q.id]?.last === 1).length;
            return (
              <li key={c.n} className="grid grid-cols-[2.25rem_1fr_auto] items-center gap-x-3 gap-y-1" data-chapter-progress={c.n}>
                <span className="font-mono text-xs text-muted">{bnPad(c.n)}</span>
                <a href={c.url} className="truncate text-sm font-semibold hover:underline">
                  {c.title}
                </a>
                <span className="text-xs text-muted tabular-nums">
                  {bn(r)}/{bn(qs.length)} ঠিক
                </span>
                <span />
                <span
                  className="col-span-2 flex h-1.5 overflow-hidden rounded-full bg-raised"
                  role="img"
                  aria-label={`${bn(qs.length)}টির মধ্যে ${bn(r)}টি ঠিক, ${bn(t - r)}টি ভুল`}
                >
                  <span className="bg-block-p" style={{ width: `${(100 * r) / qs.length}%` }} />
                  <span className="bg-danger" style={{ width: `${(100 * (t - r)) / qs.length}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-block-p" /> ঠিক
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-danger" /> ভুল (রিভিশনে আছে)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-raised ring-1 ring-line" /> এখনো চেষ্টা করোনি
          </span>
        </p>
      </section>

      <section className="panel panel-pad" aria-labelledby="rev-wrong">
        <h2 id="rev-wrong" className="flex items-center gap-2 text-xl font-bold">
          <Icon name="rotate" className="h-5 w-5 text-gold" /> ভুলগুলো আবার করো
        </h2>
        {wrong.length ? (
          <>
            <p className="mt-2 text-sm text-muted">
              <strong className="text-ink" data-wrong-count>
                {bn(wrong.length)}টি
              </strong>{' '}
              প্রশ্নে শেষবার ভুল হয়েছিল। একটি একটি করে আবার উত্তর দাও; ঠিক হলে তালিকা থেকে বাদ যাবে।
            </p>
            <button type="button" className="btn-primary mt-4 px-5" onClick={() => onPractice(shuffle(wrong).map((q) => q.id))}>
              রিভিশন শুরু করো <Icon name="arrowRight" className="h-4 w-4" />
            </button>
          </>
        ) : (
          <p className="mt-2 text-sm text-muted" data-wrong-count="0">
            {tried.length ? 'কোনো ভুল প্রশ্ন বাকি নেই। দারুণ!' : 'কোনো প্রশ্নে ভুল হলে সেটি এখানে জমা হবে, পরে আবার অনুশীলনের জন্য।'}
          </p>
        )}
      </section>

      <section className="panel panel-pad" aria-labelledby="rev-test">
        <h2 id="rev-test" className="flex items-center gap-2 text-xl font-bold">
          <Icon name="clock" className="h-5 w-5 text-gold" /> মডেল টেস্ট
        </h2>
        <p className="mt-2 text-sm text-muted">
          বোর্ড পরীক্ষার মতো প্রতি প্রশ্নে ১ মিনিট। জমা দেওয়ার আগে উত্তর বদলানো যায়; শেষে প্রতিটি প্রশ্নের ব্যাখ্যা দেখবে।
        </p>

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold">অধ্যায়</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="chip min-h-[36px] text-sm"
              aria-pressed={all}
              onClick={() => setChosen(all ? new Set() : new Set(bank.chapters.map((c) => c.n)))}
            >
              সব অধ্যায়
            </button>
            {bank.chapters.map((c) => (
              <button
                key={c.n}
                type="button"
                className="chip min-h-[36px] text-sm"
                aria-pressed={chosen.has(c.n)}
                onClick={() => toggle(c.n)}
                title={c.title}
              >
                {bn(c.n)}. {c.title}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="mt-4 flex flex-wrap items-end gap-x-6 gap-y-3">
          <div>
            <p className="mb-2 text-sm font-semibold">প্রশ্ন</p>
            <Segmented
              label="প্রশ্নের সংখ্যা"
              value={String(size) as '10' | '25' | '50'}
              onChange={(v) => setSize(Number(v) as (typeof SIZES)[number])}
              options={SIZES.map((n) => ({ value: String(n) as '10' | '25' | '50', label: `${bn(n)}টি` }))}
            />
          </div>
          <div>
            <p className="mb-2 text-sm font-semibold">সময়</p>
            <Segmented
              label="সময়"
              value={timed}
              onChange={setTimed}
              options={[
                { value: 'on', label: count ? `${bn(count)} মিনিট` : 'সময়সহ' },
                { value: 'off', label: 'সময় ছাড়া' },
              ]}
            />
          </div>
        </div>

        {pool.length > 0 && pool.length < size && (
          <p className="mt-3 text-xs text-muted">
            বাছাই করা অধ্যায়গুলোতে {bn(pool.length)}টি প্রশ্ন আছে, তাই টেস্টে {bn(count)}টি থাকবে।
          </p>
        )}
        <button type="button" className="btn-primary mt-5 px-5" disabled={!count} onClick={start} data-start-test>
          {count ? `${bn(count)}টি প্রশ্নের টেস্ট শুরু করো` : 'অন্তত একটি অধ্যায় বাছো'}
          {count > 0 && <Icon name="arrowRight" className="h-4 w-4" />}
        </button>
      </section>
    </div>
  );
}

// ---- one question ----------------------------------------------------------------------------------------------------
function QuestionText({ q, n }: { q: BankQuestion; n?: number }) {
  return (
    <>
      {q.stem && (
        <p className="mb-3 rounded-xl border border-line bg-raised/60 px-3 py-2 text-[15px] leading-relaxed">
          <span className="font-semibold text-gold">উদ্দীপক: </span>
          {q.stem}
        </p>
      )}
      <p className="text-[15px] leading-relaxed font-semibold text-ink sm:text-base">
        {n != null && <span className="mr-1 text-muted">{bn(n)}.</span>} {q.q}
      </p>
      {q.st && (
        <>
          <ol className="mt-2 space-y-1 ps-1 text-[15px]">
            {q.st.map((s, k) => (
              <li key={k}>
                <span className="mr-1 font-mono text-muted">{ROMAN[k]}.</span> {s}
              </li>
            ))}
          </ol>
          <p className="mt-2 text-sm text-muted">নিচের কোনটি সঠিক?</p>
        </>
      )}
    </>
  );
}

type OptionState = 'right' | 'wrong' | 'chosen' | undefined;
function Options({
  q,
  label,
  stateOf,
  disabled,
  onPick,
}: {
  q: BankQuestion;
  label: string;
  stateOf: (k: number) => OptionState;
  disabled: boolean;
  onPick: (k: number) => void;
}) {
  return (
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label={label}>
      {q.o.map((o, k) => {
        const state = stateOf(k);
        return (
          <button
            key={k}
            type="button"
            className="mcq-option"
            data-option={k}
            data-state={state}
            aria-pressed={state === 'chosen' || (disabled && state === 'wrong') ? true : undefined}
            disabled={disabled}
            onClick={() => onPick(k)}
          >
            <span className="mcq-letter" aria-hidden="true">
              {LETTERS[k]}
            </span>
            <span className="sr-only">{LETTERS[k]}) </span>
            <span>{o}</span>
          </button>
        );
      })}
    </div>
  );
}

function Why({ q, chosen }: { q: BankQuestion; chosen: number | null }) {
  return (
    <div className="mt-3 text-[15px] leading-relaxed" data-why>
      {chosen == null && <p className="mb-1 font-semibold text-muted">উত্তর দাওনি।</p>}
      <p>
        <strong className="text-block-p">
          সঠিক উত্তর: ({LETTERS[q.a]}) {q.o[q.a]}।
        </strong>{' '}
        {q.why}
      </p>
      <a href={q.simUrl} className="mt-1 inline-flex min-h-[32px] items-center gap-1 text-sm font-semibold text-gold hover:underline">
        সিমুলেশনে দেখো: {q.sim} <Icon name="arrowRight" className="h-4 w-4" />
      </a>
    </div>
  );
}

// ---- revision: one at a time, feedback at once --------------------------------------------------------------------
function Practice({ questions, onDone }: { questions: BankQuestion[]; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<(number | null)[]>(() => questions.map(() => null));
  const next = useRef<HTMLButtonElement>(null);
  const done = i >= questions.length;
  const right = picked.filter((p, k) => p === questions[k]!.a).length;

  if (done) {
    const left = questions.length - right;
    return (
      <section className="panel panel-pad" aria-labelledby="rev-done" data-practice-done>
        <h2 id="rev-done" className="text-2xl font-bold">
          রিভিশন শেষ: {bn(right)}/{bn(questions.length)} ঠিক
        </h2>
        <p className="mt-2 text-muted">
          {left === 0
            ? 'সবগুলো ঠিক হয়েছে, ভুলের তালিকা থেকে বাদ গেছে।'
            : `ঠিক হওয়া প্রশ্নগুলো তালিকা থেকে বাদ গেছে; ${bn(left)}টি এখনো তালিকায় আছে। সিমুলেশনগুলো একবার দেখে আবার চেষ্টা করো।`}
        </p>
        <button type="button" className="btn-primary mt-5 px-5" onClick={onDone}>
          রিভিশনের পাতায় ফেরো
        </button>
      </section>
    );
  }

  const q = questions[i]!;
  const chosen = picked[i]!;
  const answered = chosen != null;
  return (
    <section aria-labelledby="rev-q">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 id="rev-q" className="text-lg font-bold">
          রিভিশন · প্রশ্ন {bn(i + 1)}/{bn(questions.length)}
        </h2>
        <button type="button" className="text-sm font-semibold text-muted hover:text-ink" onClick={onDone}>
          থামো
        </button>
      </div>
      <div className="mcq-q panel panel-pad" data-result={answered ? (chosen === q.a ? 'right' : 'wrong') : undefined}>
        <QuestionText q={q} />
        <Options
          q={q}
          label="উত্তর বাছো"
          disabled={answered}
          stateOf={(k) => (!answered ? undefined : k === q.a ? 'right' : k === chosen ? 'wrong' : undefined)}
          onPick={(k) => {
            setPicked((p) => p.map((v, j) => (j === i ? k : v)));
            recordAnswer(q.id, k === q.a);
            requestAnimationFrame(() => next.current?.focus());
          }}
        />
        {answered && (
          <div aria-live="polite">
            <p className={cx('mt-3 font-bold', chosen === q.a ? 'text-block-p' : 'text-danger')}>
              {chosen === q.a ? 'ঠিক হয়েছে!' : 'ভুল হয়েছে।'}
            </p>
            <Why q={q} chosen={chosen} />
          </div>
        )}
      </div>
      {answered && (
        <button ref={next} type="button" className="btn-primary mt-4 px-5" onClick={() => setI(i + 1)}>
          {i + 1 < questions.length ? 'পরের প্রশ্ন' : 'ফলাফল দেখো'} <Icon name="arrowRight" className="h-4 w-4" />
        </button>
      )}
    </section>
  );
}

// ---- model test --------------------------------------------------------------------------------------------------
function Exam({
  questions,
  exam,
  onSubmit,
  onQuit,
}: {
  questions: BankQuestion[];
  exam: SavedExam;
  onSubmit: (exam: SavedExam) => void;
  onQuit: () => void;
}) {
  const [answers, setAnswers] = useState(exam.answers);
  const [now, setNow] = useState(() => Date.now());
  const [confirm, setConfirm] = useState<'submit' | 'quit' | null>(null);
  const current = { ...exam, answers };
  const latest = useRef(current);
  latest.current = current;
  const submitted = useRef(false);
  const submit = () => {
    if (submitted.current) return;
    submitted.current = true;
    onSubmit(latest.current);
  };

  useEffect(() => {
    if (exam.deadline == null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [exam.deadline]);
  const left = exam.deadline == null ? null : exam.deadline - now;
  useEffect(() => {
    if (left != null && left <= 0) submit();
  });

  const pick = (i: number, k: number) => {
    const next = answers.map((v, j) => (j === i ? k : v));
    setAnswers(next);
    writeExam({ ...exam, answers: next });
  };
  const done = answers.filter((a) => a != null).length;
  const minuteMark = left == null ? '' : left <= 60_000 ? 'শেষ ১ মিনিট' : left <= 5 * 60_000 ? '৫ মিনিটের কম বাকি' : '';

  return (
    <section aria-labelledby="exam-h">
      <div className="exam-bar sticky top-16 z-20 -mx-4 mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg/90 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border">
        <h2 id="exam-h" className="text-lg font-bold">
          মডেল টেস্ট
        </h2>
        <p className="text-sm text-muted tabular-nums" data-exam-answered>
          উত্তর: {bn(done)}/{bn(questions.length)}
        </p>
        {left != null && (
          <p
            className={cx(
              'font-mono text-lg font-bold tabular-nums',
              left <= 60_000 ? 'text-danger' : left <= 5 * 60_000 ? 'text-gold' : 'text-ink',
            )}
            aria-label={`বাকি সময় ${clock(left)}`}
            data-exam-clock
          >
            <Icon name="clock" className="mr-1 inline h-4 w-4 align-[-2px]" />
            {clock(left)}
          </p>
        )}
        <span className="sr-only" aria-live="assertive">
          {minuteMark}
        </span>
      </div>

      <ol className="space-y-4">
        {questions.map((q, i) => (
          <li key={q.id} className="mcq-q panel panel-pad" data-qid={q.id}>
            <QuestionText q={q} n={i + 1} />
            <Options
              q={q}
              label={`প্রশ্ন ${bn(i + 1)}-এর উত্তর`}
              disabled={false}
              stateOf={(k) => (answers[i] === k ? 'chosen' : undefined)}
              onPick={(k) => pick(i, k)}
            />
          </li>
        ))}
      </ol>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn-primary px-6"
          onClick={() => (done < questions.length ? setConfirm('submit') : submit())}
          data-exam-submit
        >
          জমা দাও
        </button>
        <button type="button" className="btn-secondary px-5" onClick={() => setConfirm('quit')}>
          টেস্ট বাদ দাও
        </button>
      </div>
      {confirm && (
        <div className="panel panel-pad mt-4" role="alertdialog" aria-labelledby="exam-confirm" data-exam-confirm>
          <p id="exam-confirm" className="font-semibold">
            {confirm === 'submit'
              ? `${bn(questions.length - done)}টি প্রশ্নের উত্তর দাওনি। তবুও জমা দেবে?`
              : 'টেস্টটি বাদ দিলে এর উত্তরগুলো জমা হবে না। বাদ দেবে?'}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" className="btn-primary px-5" onClick={confirm === 'submit' ? submit : onQuit}>
              {confirm === 'submit' ? 'হ্যাঁ, জমা দাও' : 'হ্যাঁ, বাদ দাও'}
            </button>
            <button type="button" className="btn-secondary px-5" onClick={() => setConfirm(null)}>
              না, টেস্টে ফেরো
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

function Result({
  bank,
  questions,
  exam,
  finished,
  onPractice,
  onHome,
}: {
  bank: Bank;
  questions: BankQuestion[];
  exam: SavedExam;
  finished: number;
  onPractice: (ids: string[]) => void;
  onHome: () => void;
}) {
  const right = questions.filter((q, i) => exam.answers[i] === q.a).length;
  const blank = exam.answers.filter((a) => a == null).length;
  const missed = questions.filter((q, i) => exam.answers[i] !== q.a);
  const end = exam.deadline == null ? finished : Math.min(finished, exam.deadline);
  const minutes = Math.max(1, Math.round((end - exam.started) / 60_000));
  const chapters = bank.chapters
    .map((c) => {
      const qs = questions.map((q, i) => ({ q, i })).filter(({ q }) => q.c === c.n);
      return { c, total: qs.length, right: qs.filter(({ q, i }) => exam.answers[i] === q.a).length };
    })
    .filter((x) => x.total > 0);

  return (
    <section aria-labelledby="result-h" data-exam-result>
      <div className="panel panel-pad">
        <h2 id="result-h" className="text-lg font-bold text-muted">
          মডেল টেস্টের ফলাফল
        </h2>
        <p className="mt-1 text-4xl font-bold" data-exam-score>
          {bn(right)}/{bn(questions.length)}
        </p>
        <p className="mt-2 text-sm text-muted">
          {bn(questions.length - right - blank)}টি ভুল{blank ? `, ${bn(blank)}টির উত্তর দাওনি` : ''} · সময় লেগেছে প্রায় {bn(minutes)}{' '}
          মিনিট
        </p>
        <ul className="mt-4 grid gap-1.5 text-sm sm:grid-cols-2">
          {chapters.map(({ c, total, right: r }) => (
            <li key={c.n} className="flex justify-between gap-3 rounded-lg bg-raised/60 px-3 py-1.5">
              <span className="truncate">
                {bn(c.n)}. {c.title}
              </span>
              <span className={cx('font-semibold tabular-nums', r === total ? 'text-block-p' : 'text-ink')}>
                {bn(r)}/{bn(total)}
              </span>
            </li>
          ))}
        </ul>
        <div className="mt-5 flex flex-wrap gap-3">
          {missed.length > 0 && (
            <button type="button" className="btn-primary px-5" onClick={() => onPractice(missed.map((q) => q.id))}>
              ভুল ও বাদ পড়াগুলো আবার করো ({bn(missed.length)}টি)
            </button>
          )}
          <button type="button" className="btn-secondary px-5" onClick={onHome}>
            নতুন টেস্ট / রিভিশনের পাতা
          </button>
        </div>
      </div>

      <h3 className="mt-8 mb-3 text-lg font-bold">প্রতিটি প্রশ্নের উত্তর ও ব্যাখ্যা</h3>
      <ol className="space-y-4">
        {questions.map((q, i) => {
          const chosen = exam.answers[i] ?? null;
          return (
            <li key={q.id} className="mcq-q panel panel-pad" data-result={chosen === q.a ? 'right' : 'wrong'}>
              <QuestionText q={q} n={i + 1} />
              <Options
                q={q}
                label={`প্রশ্ন ${bn(i + 1)}-এর উত্তর`}
                disabled
                stateOf={(k) => (k === q.a ? 'right' : k === chosen ? 'wrong' : undefined)}
                onPick={() => {}}
              />
              <Why q={q} chosen={chosen} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}
