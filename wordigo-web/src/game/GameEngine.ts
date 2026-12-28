import type { PreloadedWord, CompleteGameResponse, CompleteReason } from '../types/index';
import { submitWordAnswer, completeGame } from '../services/api';

export interface AnswerResult {
  isCorrect: boolean;
  strikes: number;
  correctCount: number;
  shouldEndGame: boolean;
  shouldAdvance: boolean;
  gameResults?: CompleteGameResponse;
  pointsEarned?: number;          // Points earned for this word
  hintsRemaining?: number;        // Updated hint count
  sessionScore?: number;          // Running total score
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
   * Submit the player's choice for the current word.
   *
   * The engine knows the answer (it has to, to show feedback instantly), but
   * the server is the referee: it checks the choice against its own record
   * and its strike count, score and hint count replace the local ones.
   */
  async submitAnswer(
    senseId: number,
    timeRemaining: number,
    hintsUsed: number = 0,
    divulged: boolean = false
  ): Promise<AnswerResult> {
    const currentWord = this.currentWord;
    if (!currentWord) {
      throw new Error('No current word available');
    }

    let isCorrect = senseId === currentWord.correctWord.senseid;
    const strikesBefore = this.strikes;
    const correctBefore = this.correctCount;

    // Update local state right away so the UI can react without waiting
    if (isCorrect) {
      this.correctCount++;
    } else {
      this.strikes++;
    }

    let scoringData: Pick<AnswerResult, 'pointsEarned' | 'hintsRemaining' | 'sessionScore'> = {};
    let serverGameOver = false;
    let serverResults: CompleteGameResponse | undefined;

    try {
      const result = await submitWordAnswer({
        gameId: this.gameId,
        historyId: currentWord.historyId,
        selectedSenseId: senseId,
        hintsUsed,
        divulged,
      });

      // Take the server's verdict over the local guess
      isCorrect = result.correct;
      this.strikes = result.strikes;
      this.correctCount = correctBefore + (result.correct ? 1 : 0);
      serverGameOver = result.gameOver;
      serverResults = result.gameResults;
      scoringData = {
        pointsEarned: result.pointsEarned,
        hintsRemaining: result.hintsRemaining,
        sessionScore: result.sessionScore,
      };
    } catch (err) {
      // Keep playing on the local state; this answer was not recorded
      console.error('Failed to submit answer', err);
      this.strikes = isCorrect ? strikesBefore : strikesBefore + 1;
    }

    // Check if game should end
    const struckOut = this.strikes >= MAX_STRIKES && this.shouldEndGameOnStrikes();

    if (serverGameOver || struckOut) {
      // The server closes the game itself on the last strike and sends the
      // results with the answer; only ask again if they did not arrive
      const results = serverResults ?? await this.completeGameOnServer(0, 'strikes');
      this.gameResults = results;
      this.isComplete = true;

      return {
        isCorrect,
        strikes: this.strikes,
        correctCount: this.correctCount,
        shouldEndGame: true,
        shouldAdvance: false,
        gameResults: results,
        ...scoringData,
      };
    }

    // Check if it's the last word (for non-endless modes)
    const isLastWord = this.currentWordIndex + 1 >= this.words.length;
    if (!this.shouldEndGameOnStrikes() && isLastWord) {
      const results = await this.completeGameOnServer(timeRemaining, 'completed');
      this.gameResults = results;
      this.isComplete = true;

      return {
        isCorrect,
        strikes: this.strikes,
        correctCount: this.correctCount,
        shouldEndGame: true,
        shouldAdvance: false,
        gameResults: results,
        ...scoringData,
      };
    }

    return {
      isCorrect,
      strikes: this.strikes,
      correctCount: this.correctCount,
      shouldEndGame: false,
      shouldAdvance: this.shouldAutoAdvance(),
      ...scoringData,
    };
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
