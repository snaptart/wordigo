/**
 * The order a question's four definitions are shown in.
 *
 * The browser is never told which definition is the right one. It gets the
 * definitions in display order and refers to them by position (0-3); the
 * server turns a position back into a sense with these functions, using what
 * it stored when the question was issued.
 */

/**
 * The senses behind a question's definitions, in the order they are shown:
 * the wrong answers in their stored order, with the right one inserted at
 * `defOrder`.
 */
export function displayOrder(correctSenseId: number, wrongSenseIds: number[], defOrder: number): number[] {
  const order = [...wrongSenseIds];
  const position = Math.min(Math.max(0, Math.floor(defOrder) || 0), order.length);
  order.splice(position, 0, correctSenseId);
  return order;
}

/**
 * The order hints remove a question's wrong answers in.
 *
 * It is fixed per question, so the server only has to remember how many hints
 * were used, and it starts at a different wrong answer from one question to
 * the next, so the closest wrong answer is not always the first to go.
 */
export function winnowOrder(historyId: number, wrongSenseIds: number[]): number[] {
  if (wrongSenseIds.length === 0) return [];
  const start = Math.abs(Math.floor(historyId)) % wrongSenseIds.length;
  return [...wrongSenseIds.slice(start), ...wrongSenseIds.slice(0, start)];
}
