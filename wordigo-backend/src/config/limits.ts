/**
 * How big the database may get.
 *
 * The plan the database is on allows 512 MB. The question bank's generator
 * stops writing at 450 MB (scripts/generateQuestions.ts): a full database
 * stops the game, an incomplete bank does not. The admin's overview shows
 * the database's size against both.
 */

const MB = 1024 * 1024;

/** What the database plan allows */
export const DATABASE_LIMIT_BYTES = 512 * MB;

/** Nothing more is written to the question bank once the database is this big */
export const DATABASE_STOP_BYTES = 450 * MB;
