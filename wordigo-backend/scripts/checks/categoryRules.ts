/**
 * Word Categories checks. Read-only: no games are created.
 *
 *   npm run check:categories
 *
 * Names of people and places are ordinary members of the question bank. A
 * player's Word Categories are the only thing that decides whether they
 * appear, and by default they turn up roughly in proportion to their share
 * of the bank.
 */

import { prisma, section, check, note, run } from './support';
import { getBankQuestions } from '../../src/services/questionBankService';

async function collectionsOf(senseIds: number[]): Promise<Map<number, string>> {
  const rows: Array<{ senseid: number; collection: string }> = await prisma.$queryRawUnsafe(
    `SELECT senseid, collection FROM wordigo_questions WHERE question_type = 'definition' AND senseid = ANY($1::int[])`, senseIds);
  return new Map(rows.map(r => [r.senseid, r.collection]));
}

async function domainIdsFor(groupKey: string): Promise<number[]> {
  const rows: Array<{ lexdomain_id: number }> = await prisma.$queryRawUnsafe(
    `SELECT m.lexdomain_id FROM category_group_mappings m JOIN category_groups g ON g.id = m.group_id WHERE g.group_key = $1`, groupKey);
  return rows.map(r => r.lexdomain_id);
}

async function sample(band: number, lexdomainIds: number[] | undefined, rounds: number) {
  const counts: Record<string, number> = { general: 0, people: 0, places: 0 };
  const names: string[] = [];
  const bands = new Set<number>();
  let total = 0;
  let ms = 0;
  for (let i = 0; i < rounds; i++) {
    const started = performance.now();
    const questions = await getBankQuestions({ band, count: 10, lexdomainIds });
    ms += performance.now() - started;
    const by = await collectionsOf(questions.map(q => q.correctWord.senseid));
    for (const q of questions) {
      const collection = by.get(q.correctWord.senseid) ?? 'general';
      counts[collection]++;
      total++;
      bands.add(q.band);
      if (collection !== 'general' && names.length < 6) names.push(q.correctWord.word);
    }
  }
  return { counts, total, names, bands: Array.from(bands), avgMs: Math.round(ms / rounds) };
}

run(async () => {
  section('Default game (no categories ticked), 20 games of 10 per band');
  for (const band of [1, 2, 3, 4, 5]) {
    const s = await sample(band, undefined, 20);
    const share: Array<{ general: bigint; names: bigint }> = await prisma.$queryRawUnsafe(
      `SELECT count(*) FILTER (WHERE collection = 'general') AS general, count(*) FILTER (WHERE collection <> 'general') AS names
         FROM wordigo_questions WHERE question_type = 'definition' AND difficulty_band = $1 AND is_active`, band);
    const expected = Number(share[0].names) / (Number(share[0].general) + Number(share[0].names));
    const got = (s.counts.people + s.counts.places) / s.total;
    note(`band ${band}: ${s.total} questions, names ${(got * 100).toFixed(0)}% (bank has ${(expected * 100).toFixed(0)}%: ${share[0].names} names of ${Number(share[0].general) + Number(share[0].names)}), ${s.avgMs} ms per game, e.g. ${s.names.slice(0, 4).join(', ')}`);
    check(`band ${band}: full games, names roughly in proportion`, s.total === 200 && Math.abs(got - expected) < 0.1, { got, expected });
    check(`band ${band}: every question carries that band`, s.bands.length === 1 && s.bands[0] === band, s.bands);
  }

  section('Categories ticked (band 3, 10 games each)');
  const nature = await sample(3, await domainIdsFor('nature_living'), 10);
  check('Nature & Living Things only: no names', nature.counts.people + nature.counts.places === 0 && nature.total === 100, nature.counts);

  const people = await sample(3, await domainIdsFor('people_society'), 10);
  note(`People & Society: ${JSON.stringify(people.counts)} e.g. ${people.names.join(', ')}`);
  check('People & Society only: people names appear, no places', people.counts.people > 0 && people.counts.places === 0 && people.total === 100, people.counts);

  const places = await sample(3, await domainIdsFor('places_locations'), 10);
  note(`Places & Locations: ${JSON.stringify(places.counts)} e.g. ${places.names.join(', ')}`);
  check('Places & Locations only: place names appear, no people', places.counts.places > 0 && places.counts.people === 0 && places.total === 100, places.counts);

  const objects = await sample(3, await domainIdsFor('objects_things'), 10);
  note(`Objects & Things: ${JSON.stringify(objects.counts)} e.g. ${objects.names.join(', ')}`);

  const short = await getBankQuestions({ band: 3, count: 10, maxWordLength: 5 });
  check('word-length filter applies to everything', short.length === 10 && short.every(q => q.correctWord.word.length <= 5), short.map(q => q.correctWord.word));

  section('Look-alike wrong answers');
  const lookalikesIn = async (band: number) => {
    const questions = await getBankQuestions({ band, count: 20 });
    const more = await getBankQuestions({ band, count: 20, excludeSenseIds: questions.map(q => q.correctWord.senseid) });
    const all = [...questions, ...more];
    const perQuestion = all.map(q => q.wrongWords.filter(w => w.strategy.endsWith('_lookalike')));
    return { asked: all.length, withOne: perQuestion.filter(found => found.length === 1).length, withMore: perQuestion.filter(found => found.length > 1).length, example: all.map((q, i) => perQuestion[i][0] ? q.correctWord.word + ' / ' + perQuestion[i][0].word : null).filter(Boolean).slice(0, 5) };
  };
  for (const band of [1, 2, 3]) {
    const found = await lookalikesIn(band);
    check('band ' + band + ': no look-alikes', found.asked === 40 && found.withOne === 0 && found.withMore === 0, found);
  }
  for (const band of [4, 5]) {
    const found = await lookalikesIn(band);
    note('band ' + band + ': ' + found.withOne + ' of ' + found.asked + ' questions had a look-alike, e.g. ' + found.example.join('; '));
    check('band ' + band + ': some questions have a look-alike, and never more than one', found.withOne > 0 && found.withMore === 0, found);
  }

  section('Speed');
  const plan: Array<Record<string, string>> = await prisma.$queryRawUnsafe(
    `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF)
     SELECT DISTINCT ON (point.n) q.senseid
       FROM unnest(ARRAY[0.1,0.2,0.3,0.4,0.5,0.6,0.7,0.8,0.9,0.95,0.15,0.25,0.35,0.45,0.55,0.65,0.75,0.85,0.05,0.99]::float8[]) WITH ORDINALITY AS point(r, n)
       CROSS JOIN unnest(ARRAY['general','people','places']::text[]) AS built(collection)
       CROSS JOIN LATERAL (
         SELECT senseid, rand_key FROM wordigo_questions
          WHERE question_type = 'definition' AND difficulty_band = 3 AND is_active AND collection = built.collection AND rand_key >= point.r
          ORDER BY rand_key LIMIT 1) q
      ORDER BY point.n, q.rand_key`);
  const text = plan.map(row => Object.values(row)[0]).join('\n');
  console.log(text.split('\n').filter(line => /Index|Seq Scan|Execution Time/.test(line)).map(line => `       ${line.trim()}`).join('\n'));
  check('random pick still uses the index, no full scan', /idx_questions_pick/.test(text) && !/Seq Scan on wordigo_questions/.test(text));
});
