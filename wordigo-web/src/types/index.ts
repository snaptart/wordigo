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
  /** The kind of question (see game/questionTypes.ts). The classic kind if not given. */
  type?: string;
  /** The word the question is about. Empty for 'word', where the word is the answer. */
  word: string;
  /** For 'word': the definition to find the word for */
  prompt?: string;
  pos?: string;
  posName?: string;
  pronunciation?: {
    ipa: string;
    syllables: string[];
    syllableCount: number;
    formattedSyllables: string;
  };
  /**
   * The four options, in the order to show them, referred to by position
   * (0-3). Definitions, or words for the kinds whose options are words.
   */
  definitions: string[];
  timer: number;
  /** The word's difficulty band (1-5): what a right answer is scored at */
  band?: number;
  /**
   * A risk word: a harder word offered for `multiplier` times the points.
   * Until it is taken the server sends nothing of the question (no word, no
   * options); passing on it costs nothing.
   */
  risk?: { multiplier: number; taken: boolean };
  /** In a resumed run: positions already ruled out by winnow hints */
  winnowed?: number[];
  /** In a resumed run: the entries were shown before the word was answered */
  divulged?: boolean;
}

/**
 * The dictionary entry behind one definition. Shown once the word has been
 * answered, or before that by "divulge" (which costs the word's points).
 */
export interface OptionDetail {
  word: string;
  /** What the word means in this sense */
  definition?: string;
  pos?: string;
  posName?: string;
  ipa?: string;
  syllables?: string[];
  /** The word with its syllable breaks marked, e.g. "a·ban·don" */
  formattedSyllables?: string;
  simpleCategory?: string | null;
  strategy?: string;
  difficultyBand?: number | null;
  overallDifficultyScore?: number | null;
  /** Example sentences. Only on the word the question asked about. */
  examples?: string[];
  /** Other words with the same meaning. Only on the word the question asked about. */
  synonyms?: string[];
}

export interface StartGameResponse {
  gameId: number;
  mode?: string;
  difficulty: string;
  totalWords: number;
  timeLimit: number;
  timerEnabled: boolean;
  hintsRemaining: number;     // Hints the player starts with (0 for guests)
  band?: number;              // The band the first words are drawn from
  adaptive?: boolean;         // Whether the band follows the player's answers
  /** When the clock runs out, for a timed game (the server's time); null for endless */
  endsAt?: string | null;
  /** The server's time as the reply was sent */
  serverNow?: string;
  words: PreloadedWord[];
}

/** A run that was left open (a refresh, the back button) and can be carried on. */
export interface ResumableGame {
  gameId: number;
  mode: string;
  difficulty: string;
  band: number;
  adaptive: boolean;
  strikes: number;
  sessionScore: number;
  streak: number;
  hintsRemaining: number;
  wordsCompleted: number;         // Words answered so far
  correctWords: number;
  /** When the clock runs out, for a timed game (the server's time); null for endless */
  endsAt?: string | null;
  /** The server's time as the reply was sent */
  serverNow?: string;
  /** For a pack: which one */
  packKey?: string | null;
  /** The strikes that end this game: three, or four with a spare one */
  strikeLimit?: number;
  words: PreloadedWord[];         // Issued and not yet answered, in order
}

export interface SubmitWordResponse {
  correct: boolean;           // Decided by the server
  correctIndex: number;       // Position of the right definition
  selectedIndex: number;      // Position of the answer the server has on record
  strikes: number;
  gameOver: boolean;
  /** Why the game ended with this answer: third strike, the clock, or the last word of a fixed list */
  reason?: 'strikes' | 'timeout' | 'completed';
  /** The answer arrived after time was up and was not counted */
  expired?: boolean;
  pointsEarned: number;       // Points earned for this word
  hintsRemaining: number;     // Updated hint count after this answer
  sessionScore: number;       // Running total score for the game
  streak?: number;            // Right answers in a row, after this one
  band?: number;              // The band the game is drawing words from now
  bandChanged?: boolean;      // Adaptive difficulty moved with this answer
  gameResults?: CompleteGameResponse; // Present when this answer ended the game
  /** For a guest: the word the question was about, to keep in the lexicon on their device */
  entry?: LexiconEntry;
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
  mode?: string;
  finalScore: number;
  sessionScore: number;          // Same as finalScore
  correctWords: number;
  wordsCompleted: number;        // Words the player actually answered
  totalWords: number;            // Words issued for the game (answered or not)
  strikes: number;
  reason: CompleteReason;
  bestStreak?: number;           // Longest run of right answers in the game
  missedWords?: MissedWord[];    // What the player got wrong, in the order they met it
  /** Each answer in order: true for right */
  sequence?: boolean[];
  /** Seconds left on the clock when a timed game ended */
  timeRemaining?: number;
  totalPointsAllTime?: number;   // Only for logged-in users
  /** For the daily challenge: the result to share, and the player's place (signed-in players) */
  daily?: { date: string; shareText: string; rank?: number };
  /** For placement seen through to the end: the level it found (1-5) */
  placement?: { band: number };
  /** For a pack: which one */
  packKey?: string;
  /** For a pack: its name and size, and where the player now stands in it */
  pack?: PackResult;
}

/** A themed run's pack as its results name it. */
export interface PackResult {
  key: string;
  /** The pack's name, set as a headword: "ways of walk·ing" */
  headword: string;
  /** Words in the pack */
  words: number;
  /** The pack's words, as sense ids: what a guest's device counts its lexicon against */
  senseIds: number[];
  /** For an account: how many of the words it knows now, this run included. A guest's device counts its own. */
  known?: number;
}

/** A word the player got wrong, with what it means and what they took it for. */
export interface MissedWord {
  /** The kind of question it was */
  questionType?: string;
  /** The word the question was about */
  word: string;
  posName?: string;
  definition: string;
  /** For "pick the opposite" and "not a meaning": the right pick, and its definition */
  answerWord?: string;
  answerDefinition?: string;
  chosenDefinition?: string;
  chosenWord?: string;
}

export interface FetchNextBatchResponse {
  words: PreloadedWord[];
  totalFetched: number;
}

// The lexicon, the vocabulary estimate, ranks and packs

/** A word as the lexicon lists it. */
export interface LexiconEntry {
  senseId: number;
  word: string;
  posName?: string;
  definition: string;
}

export interface LexiconWord extends LexiconEntry {
  band: number | null;
  /** Times the word has come up, and times it was answered right */
  seen: number;
  right: number;
  /** Whether the last answer was right */
  lastRight: boolean;
  lastSeen: string;
}

export interface LexiconPage {
  words: LexiconWord[];
  /** Counts over the whole lexicon, whatever the filter */
  summary: { met: number; known: number; missed: number };
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/** How a player has done at one difficulty band. */
export interface BandRecord {
  band: number;
  answered: number;
  right: number;
}

/** Roughly how many of the game's words a player knows. */
export interface VocabularyReport {
  /** False until enough words have been answered to say anything */
  ready: boolean;
  answered: number;
  answersNeeded: number;
  /** About how many of the game's words the player knows, rounded */
  estimate: number;
  /** How many words the game has */
  outOf: number;
  shareText?: string;
}

/** A rank on the ladder: a word for someone who deals in words. */
export interface Rank {
  name: string;
  syllables: string;
  pos: string;
  gloss: string;
  /** All-time points needed to hold it */
  from: number;
}

/** Personal bests and the days played: an account's from the server, a guest's from their device. */
export interface Progress {
  bests: Array<{ mode: string; score: number; on: string }>;
  /** The longest run of right answers in any game */
  bestStreak: number;
  gamesPlayed: number;
  /** Days in a row with at least one game */
  days: { current: number; longest: number };
  /** The last twelve weeks, Monday first: which days had a game */
  calendar: Array<{ day: string; played: boolean }>;
  today: string;
}

/** A weekly or all-time leaderboard. */
export interface BoardPage {
  board: 'weekly' | 'all-time';
  /** For the weekly board: the Monday (UTC) the week began */
  weekStart?: string;
  players: number;
  entries: Array<{ rank: number; username: string; points: number; isYou: boolean }>;
  /** The caller's own place, when they are signed in and on the board */
  you?: { rank: number; points: number };
}

/** A pack or themed run: a game with a word list of its own. */
export interface PackSummary {
  key: string;
  kind: 'theme' | 'list';
  headword: string;
  pos: string;
  definition: string;
  words: number;
  /** Words asked in one run: one to a meaning, up to twenty */
  runLength: number;
  /** The pack's words, as sense ids: what a guest's device counts its lexicon against */
  senseIds?: number[];
  /** For an account: how many of the words it knows (its last answer was right). A guest's device counts its own. */
  known?: number;
  source?: string;
  licence?: string;
  premium: boolean;
  /** Needs a subscription the player does not have. Never true while the plan gate is off. */
  locked?: boolean;
}

/** The player's plan, what a subscription covers, and what is for sale. */
export interface PlanSummary {
  plan: string;
  active: boolean;
  expiresAt: string | null;
  hintCredits: number;
  /** Whether anything is locked at all */
  gateOn: boolean;
  features: Array<{ feature: string; open: boolean }>;
  onSale: Array<'subscription' | 'hints'>;
  hintPackSize: number;
}

/** A class the player teaches or belongs to. */
export interface ClassSummary {
  id: number;
  name: string;
  role: string;
  /** Only the teacher is given the code */
  joinCode?: string;
  members: number;
}

/** How a class is getting on, for its teacher. */
export interface ClassProgress {
  id: number;
  name: string;
  joinCode: string;
  weekStart: string;
  members: Array<{
    username: string;
    gamesThisWeek: number;
    pointsThisWeek: number;
    wordsMet: number;
    wordsKnown: number;
    lastPlayed: string | null;
  }>;
}

// The daily challenge

/** A player's result in a day's challenge. */
export interface DailyResult {
  score: number;
  correctWords: number;
  wordsCompleted: number;
  bestStreak: number;
  /** Each answer in order: true for right */
  sequence: boolean[];
  /** A result to paste somewhere, with no words in it */
  shareText: string;
  /** Place on the day's leaderboard (signed-in players only) */
  rank?: number;
}

/** Where the caller stands with today's challenge. */
export interface DailyStatus {
  /** Today, by UTC: "2026-12-28" */
  date: string;
  /** Seconds until the next challenge */
  secondsUntilNext: number;
  /** 'none': not played yet. 'playing': started, clock still running. 'done': finished. */
  state: 'none' | 'playing' | 'done';
  result?: DailyResult;
  /** How many signed-in players are on today's leaderboard */
  players: number;
}

export interface LeaderboardEntry {
  rank: number;
  username: string;
  score: number;
  correctWords: number;
  wordsCompleted: number;
  bestStreak: number;
  isYou: boolean;
}

export interface Leaderboard {
  date: string;
  players: number;
  entries: LeaderboardEntry[];
  /** The caller's own place, when they are signed in and have played */
  you?: { rank: number; score: number };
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
  /** The kind of question it was */
  questionType?: string;
  /** The word the question was about, when that is not the right answer itself */
  subject?: WordDefinition;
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
  mode?: string;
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
