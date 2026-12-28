// Game types

export interface DifficultyPreset {
  id: number;
  name: string;
  displayName: string;
  wordCount: number;
  timeLimit: number;
  difficultyBand: number | null;
  description: string | null;
  isActive: boolean;
}

/**
 * A question as the server sends it. Which definition is right is not part of
 * it: the server says so only in its reply to an answer.
 */
export interface PreloadedWord {
  historyId: number;
  word: string;
  pos?: string;
  posName?: string;
  pronunciation?: {
    ipa: string;
    syllables: string[];
    syllableCount: number;
    formattedSyllables: string;
  };
  /** The four definitions, in the order to show them. Referred to by position (0-3). */
  definitions: string[];
  timer: number;
}

/** The dictionary entry behind one definition, shown by "divulge". */
export interface OptionDetail {
  word: string;
  pos?: string;
  posName?: string;
  ipa?: string;
  syllables?: string[];
  simpleCategory?: string | null;
  strategy?: string;
  difficultyBand?: number | null;
  overallDifficultyScore?: number | null;
}

export interface StartGameResponse {
  gameId: number;
  difficulty: string;
  totalWords: number;
  timeLimit: number;
  timerEnabled: boolean;
  hintsRemaining: number;     // Hints the player starts with (0 for guests)
  words: PreloadedWord[];
}

export interface SubmitWordResponse {
  correct: boolean;           // Decided by the server
  correctIndex: number;       // Position of the right definition
  selectedIndex: number;      // Position of the answer the server has on record
  strikes: number;
  gameOver: boolean;
  reason?: 'strikes' | 'timeout';
  pointsEarned: number;       // Points earned for this word
  hintsRemaining: number;     // Updated hint count after this answer
  sessionScore: number;       // Running total score for the game
  gameResults?: CompleteGameResponse; // Present when this answer ended the game
}

export interface WinnowResponse {
  removedIndex: number;       // Position of the wrong definition that was ruled out
  hintsRemaining: number;
}

export interface DivulgeResponse {
  options: OptionDetail[];    // One per definition, in display order
}

export type CompleteReason = 'completed' | 'timeout' | 'strikes' | 'quit';

export interface CompleteGameResponse {
  finalScore: number;
  sessionScore: number;          // Same as finalScore
  correctWords: number;
  wordsCompleted: number;        // Words the player actually answered
  totalWords: number;            // Words issued for the game (answered or not)
  strikes: number;
  reason: CompleteReason;
  totalPointsAllTime?: number;   // Only for logged-in users
}

export interface FetchNextBatchResponse {
  words: PreloadedWord[];
  totalFetched: number;
}

// Game History types

export interface WordDefinition {
  senseid: number;
  word: string;
  definition: string;
  difficultyBand?: number | null;
  difficultyScore?: number | null;
}

export interface WordHistoryEntry {
  historyId: number;
  defOrder: number;
  correctWord: WordDefinition;
  wrongDefinitions: WordDefinition[];
  userSelection: WordDefinition | null;
  isCorrect: boolean;
  selectionStrategy: string;
  timeToAnswer: number | null;
  createdAt: Date;
}

export interface GameHistoryEntry {
  gameId: number;
  difficulty: string;
  totalWords: number;
  wordsCompleted: number;
  correctWords: number;
  finalScore: number;
  timeLimit: number;
  timeRemaining: number;
  timerEnabled: boolean;
  gameStatus: string;
  failReason: string | null;
  createdAt: Date;
  completedAt: Date | null;
  accuracy: number;
  words: WordHistoryEntry[];
}

export interface GameHistoryResponse {
  games: GameHistoryEntry[];
  pagination: {
    page: number;
    limit: number;
    totalGames: number;
    totalPages: number;
  };
}
