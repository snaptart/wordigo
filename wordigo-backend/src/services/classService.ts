/**
 * Class Service
 *
 * A teacher makes a class and gets a code; players with an account join by
 * the code; the teacher sees how the class is getting on. A class is only
 * ever seen by its teacher and, as a name, by its members: members do not
 * see each other's progress.
 *
 * What the teacher sees per member is what the game already keeps: games and
 * points this week, words met, known and still to learn.
 */

import crypto from 'crypto';
import prisma from '../utils/prisma';
import { CORRECT_RESULT } from '../game/rules';
import { weekStartKey } from '../game/progress';

/** An error whose message is safe to show, with the HTTP status to send. */
export class ClassError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'ClassError';
  }
}

const MAX_CLASSES_PER_TEACHER = 10;
const MAX_MEMBERS = 200;

/** Letters and digits that are hard to mistake for one another when read aloud or copied from a board. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export function makeJoinCode(random: (max: number) => number = crypto.randomInt): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[random(CODE_ALPHABET.length)];
  return code;
}

/** A join code as typed: spaces and dashes dropped, upper case. Null if it could not be one. */
export function cleanJoinCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.replace(/[\s-]+/g, '').toUpperCase();
  return code.length === CODE_LENGTH && Array.from(code).every(letter => CODE_ALPHABET.includes(letter)) ? code : null;
}

export function cleanClassName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  return name.length >= 2 && name.length <= 80 ? name : null;
}

export interface ClassSummary {
  id: number;
  name: string;
  /** 'teacher' or 'member' */
  role: string;
  /** Only the teacher is given the code */
  joinCode?: string;
  members: number;
}

/** The classes a player teaches or belongs to. */
export async function listClasses(userId: number): Promise<ClassSummary[]> {
  const rows = await prisma.$queryRawUnsafe<Array<{ id: number; name: string; teacher_id: number; join_code: string; members: bigint }>>(
    `SELECT c.id, c.name, c.teacher_id, c.join_code,
            (SELECT count(*) FROM class_members m WHERE m.class_id = c.id) AS members
       FROM classes c
      WHERE c.teacher_id = $1 OR EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = c.id AND m.user_id = $1)
      ORDER BY c.created_at DESC`,
    userId
  );

  return rows.map(row => ({
    id: row.id,
    name: row.name,
    role: row.teacher_id === userId ? 'teacher' : 'member',
    joinCode: row.teacher_id === userId ? row.join_code : undefined,
    members: Number(row.members),
  }));
}

/** Make a class. The maker is its teacher. */
export async function createClass(teacherId: number, rawName: unknown): Promise<ClassSummary> {
  const name = cleanClassName(rawName);
  if (!name) throw new ClassError(400, 'Give the class a name of 2 to 80 characters.');

  const existing = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM classes WHERE teacher_id = $1`, teacherId);
  if (Number(existing[0].n) >= MAX_CLASSES_PER_TEACHER) {
    throw new ClassError(400, `You can have up to ${MAX_CLASSES_PER_TEACHER} classes.`);
  }

  // A code that is already taken is simply tried again
  for (let attempt = 0; attempt < 8; attempt++) {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: number; join_code: string }>>(
      `INSERT INTO classes (teacher_id, name, join_code) VALUES ($1, $2, $3)
       ON CONFLICT (join_code) DO NOTHING
       RETURNING id, join_code`,
      teacherId, name, makeJoinCode()
    );
    if (rows.length > 0) return { id: rows[0].id, name, role: 'teacher', joinCode: rows[0].join_code, members: 0 };
  }

  throw new ClassError(500, 'Could not make a code for the class. Please try again.');
}

/** Join a class by its code. */
export async function joinClass(userId: number, rawCode: unknown): Promise<ClassSummary> {
  const code = cleanJoinCode(rawCode);
  if (!code) throw new ClassError(400, 'A class code is six letters and digits.');

  const rows = await prisma.$queryRawUnsafe<Array<{ id: number; name: string; teacher_id: number; members: bigint }>>(
    `SELECT c.id, c.name, c.teacher_id, (SELECT count(*) FROM class_members m WHERE m.class_id = c.id) AS members
       FROM classes c WHERE c.join_code = $1`,
    code
  );
  const found = rows[0];
  if (!found) throw new ClassError(404, 'No class has that code.');
  if (found.teacher_id === userId) throw new ClassError(400, 'That is your own class.');
  if (Number(found.members) >= MAX_MEMBERS) throw new ClassError(400, 'That class is full.');

  await prisma.$executeRawUnsafe(
    `INSERT INTO class_members (class_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, found.id, userId
  );

  return { id: found.id, name: found.name, role: 'member', members: Number(found.members) + 1 };
}

/** Leave a class. */
export async function leaveClass(userId: number, classId: number): Promise<void> {
  await prisma.$executeRawUnsafe(`DELETE FROM class_members WHERE class_id = $1 AND user_id = $2`, classId, userId);
}

/** Delete a class (its teacher only). The members' own games and lexicons are untouched. */
export async function deleteClass(teacherId: number, classId: number): Promise<void> {
  const deleted = await prisma.$executeRawUnsafe(`DELETE FROM classes WHERE id = $1 AND teacher_id = $2`, classId, teacherId);
  if (deleted === 0) throw new ClassError(404, 'That is not a class of yours.');
  await prisma.$executeRawUnsafe(`DELETE FROM class_members WHERE class_id = $1`, classId);
}

export interface MemberProgress {
  username: string;
  /** Games finished and points scored since Monday (UTC); practice not counted */
  gamesThisWeek: number;
  pointsThisWeek: number;
  /** Words met in all, and how many of them were right last time */
  wordsMet: number;
  wordsKnown: number;
  lastPlayed: string | null;
}

export interface ClassProgress {
  id: number;
  name: string;
  joinCode: string;
  weekStart: string;
  members: MemberProgress[];
}

/** How a class is getting on: for its teacher only. */
export async function getClassProgress(teacherId: number, classId: number, now: Date = new Date()): Promise<ClassProgress> {
  const classes = await prisma.$queryRawUnsafe<Array<{ id: number; name: string; join_code: string }>>(
    `SELECT id, name, join_code FROM classes WHERE id = $1 AND teacher_id = $2`, classId, teacherId
  );
  const found = classes[0];
  if (!found) throw new ClassError(404, 'That is not a class of yours.');

  const weekStart = weekStartKey(now);

  const rows = await prisma.$queryRawUnsafe<Array<{
    username: string; games: bigint; points: bigint | null; met: bigint; known: bigint; last_played: Date | null;
  }>>(
    `WITH members AS (
       SELECT u.id, u.username FROM class_members m JOIN users u ON u.id = m.user_id WHERE m.class_id = $1
     ), week AS (
       SELECT g."user_ID" AS user_id, count(*) AS games, sum(g."final_score") AS points
         FROM wordigo_games g
        WHERE g."user_ID" IN (SELECT id FROM members)
          AND g."gameStatus" IN ('completed', 'failed')
          AND g.mode NOT IN ('placement', 'review')
          AND g."completed_at" >= $2::timestamp
        GROUP BY g."user_ID"
     ), answers AS (
       SELECT h."user_ID" AS user_id, COALESCE(h.prompt_senseid, h.senseid) AS senseid,
              h."wordigo_history_ID" AS id, h.wordigo_result AS result
         FROM wordigo_history h
        WHERE h."user_ID" IN (SELECT id FROM members) AND h.senseid_selected IS NOT NULL AND h.wordigo_result IS NOT NULL
     ), latest AS (
       SELECT DISTINCT ON (user_id, senseid) user_id, senseid, result FROM answers ORDER BY user_id, senseid, id DESC
     ), words AS (
       SELECT user_id, count(*) AS met, count(*) FILTER (WHERE result = ${CORRECT_RESULT}) AS known FROM latest GROUP BY user_id
     ), played AS (
       SELECT g."user_ID" AS user_id, max(COALESCE(g."completed_at", g."created_at")) AS last_played
         FROM wordigo_games g WHERE g."user_ID" IN (SELECT id FROM members) AND g.words_completed > 0 GROUP BY g."user_ID"
     )
     SELECT members.username,
            COALESCE(week.games, 0) AS games, COALESCE(week.points, 0) AS points,
            COALESCE(words.met, 0) AS met, COALESCE(words.known, 0) AS known,
            played.last_played
       FROM members
       LEFT JOIN week ON week.user_id = members.id
       LEFT JOIN words ON words.user_id = members.id
       LEFT JOIN played ON played.user_id = members.id
      ORDER BY lower(members.username)`,
    classId, `${weekStart}T00:00:00Z`
  );

  return {
    id: found.id,
    name: found.name,
    joinCode: found.join_code,
    weekStart,
    members: rows.map(row => ({
      username: row.username,
      gamesThisWeek: Number(row.games),
      pointsThisWeek: Number(row.points ?? 0),
      wordsMet: Number(row.met),
      wordsKnown: Number(row.known),
      lastPlayed: row.last_played ? row.last_played.toISOString() : null,
    })),
  };
}
