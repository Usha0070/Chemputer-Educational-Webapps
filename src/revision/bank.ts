// The question bank as the revision page receives it (built in src/pages/ssc/mcq/index.astro, read in the browser).
export interface BankChapter {
  /** chapter number (1–12) */
  n: number;
  title: string;
  /** chapter MCQ page */
  url: string;
}
export interface BankQuestion {
  /** answer-log id (src/lib/content.ts mcqId) */
  id: string;
  /** chapter number */
  c: number;
  /** simulation title and page, to go back and watch it */
  sim: string;
  simUrl: string;
  stem?: string;
  q: string;
  /** i, ii, iii statements (options are then the fixed combinations) */
  st?: string[];
  o: string[];
  a: number;
  why: string;
}
export interface Bank {
  chapters: BankChapter[];
  questions: BankQuestion[];
}
