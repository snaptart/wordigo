import type { PreloadedWord, CompleteGameResponse, CompleteReason } from '../types/index';
import { submitWordAnswer, completeGame } from '../services/api';

export interface AnswerResult {
  isCorrect: boolean;
  correctIndex: number;           // Position of the right definition
  selectedIndex: number;          // Position of the answer the server has on record
  strikes: number;
  correctCount: number;
  shouldEndGame: boolean;
  shouldAdvance: boolean;
  gameResults?: CompleteGameResponse;
  pointsEarned?: number;          // Points earned for this word
  hintsRemaining?: number;        // Updated hint count
  sessionScore?: number;          // Running total score
  streak?: number;                // Right answers in a row, after this one
  band?: number;                  // The band the game draws words from now
  bandChanged?: boolean;          // Adaptive difficulty moved with this answer
}

export interface GameState {
  words: PreloadedWord[];
  currentWordIndex: number;
  strikes: number;
  correctCount: number;
  isComplete: boolean;
  gameResults: CompleteGameResponse | null;
}

const MAX_STRIKES = 3;

export abstract class GameEngine {
  protected gameId: number;
  protected words: PreloadedWord[] = [];
  protected currentWordIndex: number = 0;
  protected strikes: number = 0;
  protected correctCount: number = 0;
  protected isComplete: boolean = false;
  protected gameResults: CompleteGameResponse | null = null;
  protected timeLimit: number;
  protected difficulty: string;

  constructor(
    gameId: number,
    initialWords: PreloadedWord[],
    timeLimit: number,
    difficulty: string
  ) {
    this.gameId = gameId;
    this.words = initialWords;
    this.timeLimit = timeLimit;
    this.difficulty = difficulty;
  }

  // Abstract methods that each game mode must implement
  abstract shouldEndGameOnStrikes(): boolean;
  abstract shouldAutoAdvance(): boolean;
  abstract getDelayBeforeAdvance(isCorrect: boolean): number;
  abstract shouldFetchMoreWords(): boolean;

  /**
   * Submit the player's choice for the current word: the position (0-3) of
   * the definition they picked.
   *
   * The engine does not know the answer. The server is the referee: it says
   * whether the choice was right and which definition was, and its strike
   * count, score and hint count are the ones kept here.
   *
   * Throws if the server could not be reached. Nothing has changed in that
   * case and the word can be answered again.
   */
  async submitAnswer(selectedIndex: number, timeRemaining: number): Promise<AnswerResult> {
    const currentWord = this.currentWord;
    if (!currentWord) {
      throw new Error('No current word available');
    }

    const result = await submitWordAnswer({
      gameId: this.gameId,
      historyId: currentWord.historyId,
      selectedIndex,
    });

    this.strikes = result.strikes;
    if (result.correct) {
      this.correctCount++;
    }

    const answer = {
      isCorrect: result.correct,
      correctIndex: result.correctIndex,
      selectedIndex: result.selectedIndex,
      strikes: this.strikes,
      correctCount: this.correctCount,
      pointsEarned: result.pointsEarned,
      hintsRemaining: result.hintsRemaining,
      sessionScore: result.sessionScore,
      streak: result.streak,
      band: result.band,
      bandChanged: result.bandChanged,
    };

    // Check if game should end
    const struckOut = this.strikes >= MAX_STRIKES && this.shouldEndGameOnStrikes();

    if (result.gameOver || struckOut) {
      // The server closes the game itself on the last strike and sends the
      // results with the answer; only ask again if they did not arrive
      const results = result.gameResults ?? await this.completeGameOnServer(0, 'strikes');
      this.gameResults = results;
      this.isComplete = true;

      return { ...answer, shouldEndGame: true, shouldAdvance: false, gameResults: results };
    }

    // Check if it's the last word (for non-endless modes)
    const isLastWord = this.currentWordIndex + 1 >= this.words.length;
    if (!this.shouldEndGameOnStrikes() && isLastWord) {
      const results = await this.completeGameOnServer(timeRemaining, 'completed');
      this.gameResults = results;
      this.isComplete = true;

      return { ...answer, shouldEndGame: true, shouldAdvance: false, gameResults: results };
    }

    return { ...answer, shouldEndGame: false, shouldAdvance: this.shouldAutoAdvance() };
  }

  async handleTimeout(timeRemaining: number = 0): Promise<CompleteGameResponse> {
    return this.finish(timeRemaining, 'timeout');
  }

  /**
   * The player chose to stop. Banks the score earned so far.
   */
  async quit(): Promise<CompleteGameResponse> {
    return this.finish(0, 'quit');
  }

  private async finish(timeRemaining: number, reason: CompleteReason): Promise<CompleteGameResponse> {
    if (this.isComplete && this.gameResults) {
      return this.gameResults;
    }

    const results = await this.completeGameOnServer(timeRemaining, reason);
    this.gameResults = results;
    this.isComplete = true;
    return results;
  }

  advanceToNextWord(): void {
    if (this.currentWordIndex < this.words.length - 1) {
      this.currentWordIndex++;
    }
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
    this.words = this.words.slice(0, this.currentWordIndex + 2);
  }

  private async completeGameOnServer(
    timeRemaining: number,
    reason: CompleteReason
  ): Promise<CompleteGameResponse> {
    return await completeGame({
      gameId: this.gameId,
      timeRemaining,
      reason,
    });
  }

  // Getters
  get currentWord(): PreloadedWord | null {
    return this.words[this.currentWordIndex] || null;
  }

  get state(): GameState {
    return {
      words: this.words,
      currentWordIndex: this.currentWordIndex,
      strikes: this.strikes,
      correctCount: this.correctCount,
      isComplete: this.isComplete,
      gameResults: this.gameResults,
    };
  }

  get totalWords(): number {
    return this.words.length;
  }

  get remainingWords(): number {
    return this.words.length - (this.currentWordIndex + 1);
  }

  get id(): number {
    return this.gameId;
  }
}
