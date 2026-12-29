import type { PreloadedWord, CompleteGameResponse, CompleteReason, LexiconEntry } from '../types/index';
import { submitWordAnswer, completeGame } from '../services/api';

export interface AnswerResult {
  isCorrect: boolean;
  correctIndex: number;           // Position of the right definition
  selectedIndex: number;          // Position of the answer the server has on record
  strikes: number;
  correctCount: number;
  /** This answer ended the run */
  runOver: boolean;
  /** Why: the third strike, the clock, or the last word of a fixed list (the daily challenge) */
  endedBy?: 'strikes' | 'timeout' | 'completed';
  /** The answer arrived after time was up and was not counted */
  expired?: boolean;
  gameResults?: CompleteGameResponse;
  pointsEarned: number;           // Points earned for this word
  hintsRemaining: number;         // Updated hint count
  sessionScore: number;           // Running total score
  streak: number;                 // Right answers in a row, after this one
  band?: number;                  // The band the game draws words from now
  bandChanged: boolean;           // Adaptive difficulty moved with this answer
  /** For a guest: the word the question was about, for the lexicon on their device */
  entry?: LexiconEntry;
}

/** Ask for more words when this few are left waiting. */
const REFILL_THRESHOLD = 5;

/**
 * One run on the client: the words waiting to be asked and where the player
 * has got to.
 *
 * It does not know any answers. The server is the referee: it says whether a
 * choice was right and which definition was, and its strike count, score and
 * hint count are the ones kept here.
 */
export class GameSession {
  readonly id: number;
  private words: PreloadedWord[];
  private index = 0;
  private strikeCount: number;
  private correct: number;
  private finished = false;
  private finalResults: CompleteGameResponse | null = null;

  constructor(
    gameId: number,
    words: PreloadedWord[],
    resumed: { strikes?: number; correctCount?: number } = {}
  ) {
    this.id = gameId;
    this.words = words;
    this.strikeCount = resumed.strikes ?? 0;
    this.correct = resumed.correctCount ?? 0;
  }

  /**
   * Send the player's choice for the current word: the position (0-3) of the
   * definition they picked.
   *
   * Throws if the server could not be reached. Nothing has changed in that
   * case and the word can be answered again.
   */
  async submitAnswer(selectedIndex: number): Promise<AnswerResult> {
    const word = this.currentWord;
    if (!word) {
      throw new Error('No current word available');
    }

    const result = await submitWordAnswer({
      gameId: this.id,
      historyId: word.historyId,
      selectedIndex,
    });

    this.strikeCount = result.strikes;
    if (result.correct) {
      this.correct++;
    }

    let gameResults: CompleteGameResponse | undefined;
    if (result.gameOver) {
      // The server closes the game itself (last strike, time up, last word)
      // and sends the results with the answer; only ask again if they did not arrive
      gameResults = result.gameResults ?? await completeGame({ gameId: this.id, reason: 'quit' });
      this.finalResults = gameResults;
      this.finished = true;
    }

    return {
      isCorrect: result.correct,
      correctIndex: result.correctIndex,
      selectedIndex: result.selectedIndex,
      strikes: this.strikeCount,
      correctCount: this.correct,
      runOver: result.gameOver,
      endedBy: result.gameOver ? (result.reason ?? 'strikes') : undefined,
      expired: result.expired ?? false,
      gameResults,
      pointsEarned: result.pointsEarned,
      hintsRemaining: result.hintsRemaining,
      sessionScore: result.sessionScore,
      streak: result.streak ?? 0,
      band: result.band,
      bandChanged: result.bandChanged ?? false,
      entry: result.entry,
    };
  }

  /** End the run and bank its score. Safe to call again: the same results come back. */
  async end(reason: CompleteReason = 'quit'): Promise<CompleteGameResponse> {
    if (this.finished && this.finalResults) {
      return this.finalResults;
    }

    const results = await completeGame({ gameId: this.id, reason });
    this.finalResults = results;
    this.finished = true;
    return results;
  }

  /** Move to the next word, if there is one. */
  advance(): void {
    if (this.index < this.words.length - 1) {
      this.index++;
    }
  }

  /** Put another word in the current one's place (a risk word, once taken, becomes its question). */
  replaceCurrentWord(word: PreloadedWord): void {
    this.words = this.words.map((existing, index) => (index === this.index ? word : existing));
  }

  /** Take the current word out of the run without answering it (a risk word passed on). The next one takes its place. */
  dropCurrentWord(): void {
    this.words = this.words.filter((_, index) => index !== this.index);
  }

  addWords(newWords: PreloadedWord[]): void {
    this.words = [...this.words, ...newWords];
  }

  /**
   * Forget the words waiting beyond the next one. Used when adaptive
   * difficulty moves: the words already fetched are at the old band, and
   * keeping one means the player never waits for the replacements.
   */
  dropQueuedWords(): void {
    this.words = this.words.slice(0, this.index + 2);
  }

  get currentWord(): PreloadedWord | null {
    return this.words[this.index] ?? null;
  }

  /** Words waiting after the current one. */
  get wordsWaiting(): number {
    return Math.max(0, this.words.length - (this.index + 1));
  }

  get needsMoreWords(): boolean {
    return !this.finished && this.wordsWaiting <= REFILL_THRESHOLD;
  }

  get position(): number {
    return this.index;
  }

  get strikes(): number {
    return this.strikeCount;
  }

  get isOver(): boolean {
    return this.finished;
  }

  get results(): CompleteGameResponse | null {
    return this.finalResults;
  }
}
