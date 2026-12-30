import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { CompleteGameResponse, MissedWord } from '../types';
import { track } from '../services/analytics';
import { recallMissedOpen, rememberMissedOpen } from '../services/resultsMemory';
import { deviceKnownCount } from '../services/lexicon';
import ShareResult from './ShareResult';
import { ThumbTab, ThumbTabs } from './ThumbTab';
import { useAuth } from '../hooks/useAuth';
import { useStanding } from '../hooks/useRanks';
import { useFeatures, useSponsor } from '../hooks/useFeatures';
import { QUESTION_TYPE_WORD, QUESTION_TYPE_NOT_MEANING, QUESTION_TYPE_ANTONYM } from '../game/questionTypes';
import './GameResults.css';

interface GameResultsProps {
  results: CompleteGameResponse;
  /** Which kind of game it was */
  mode?: string;
  /** Start another run in the same mode. Not given where there is no second go (the daily challenge, placement). */
  onPlayAgain?: () => void;
  /** The player is about to ask for another run: a chance to start fetching it */
  onPlayAgainIntent?: () => void;
  /** For the daily challenge: go to the day's leaderboard */
  onLeaderboard?: () => void;
  /** For placement: go on to the first run */
  onContinue?: () => void;
  /** A guest has just had a good run: ask whether they want to keep it */
  offerSignUp?: boolean;
  /** Go back to where the game was started from: the start screen, or the themes page or lexicon */
  onDone: () => void;
}

const format = (value: number) => value.toLocaleString('en-US');

const LEVEL_NAMES = ['', 'easy', 'less easy', 'medium', 'hard', 'hardest'];

/** What kind of game it was, as it reads in a sentence: "an endless run", "a sprint". */
function gameName(mode?: string): string {
  switch (mode) {
    case 'sprint': return 'a sprint';
    case 'daily': return "today's challenge";
    case 'pack': return 'a themed run';
    case 'placement': return 'placement';
    case 'review': return 'a review';
    default: return 'an endless run';
  }
}

/** How it ended, for the bracketed note. */
function ending(results: CompleteGameResponse): string {
  switch (results.reason) {
    case 'strikes': return 'three strikes';
    case 'timeout': return 'out of time';
    case 'quit': return 'ended by the player';
    default: return 'every word answered';
  }
}

function ordinal(place: number): string {
  const tens = place % 100;
  if (tens >= 11 && tens <= 13) return `${place}th`;
  return `${place}${['th', 'st', 'nd', 'rd'][place % 10] ?? 'th'}`;
}

/** What went wrong with a missed word, by the kind of question it was. */
function MissedNote({ missed }: { missed: MissedWord }) {
  if (missed.questionType === QUESTION_TYPE_ANTONYM) {
    return (
      <span className="entry-note">
        its opposite is <strong>{missed.answerWord}</strong>
        {missed.chosenWord && <>; you chose <strong>{missed.chosenWord}</strong></>}
      </span>
    );
  }

  if (missed.questionType === QUESTION_TYPE_NOT_MEANING) {
    return (
      <span className="entry-note">
        not one of its meanings: “{missed.answerDefinition}”, which is <strong>{missed.answerWord}</strong>
        {missed.chosenDefinition && <>; you chose “{missed.chosenDefinition}”, which it does mean</>}
      </span>
    );
  }

  if (missed.questionType === QUESTION_TYPE_WORD) {
    return missed.chosenWord ? (
      <span className="entry-note">
        you chose <strong>{missed.chosenWord}</strong>
        {missed.chosenDefinition && <>, which is “{missed.chosenDefinition}”</>}
      </span>
    ) : null;
  }

  return missed.chosenDefinition ? (
    <span className="entry-note">
      you chose “{missed.chosenDefinition}”
      {missed.chosenWord && <>, which is <strong>{missed.chosenWord}</strong></>}
    </span>
  ) : null;
}

/**
 * The results of a game, written as a dictionary entry about the player: the
 * headword is their name, their rank stands where the pronunciation would,
 * and what they did in the game is set out as numbered senses.
 */
function GameResults({ results, mode, onPlayAgain, onPlayAgainIntent, onLeaderboard, onContinue, offerSignUp, onDone }: GameResultsProps) {
  const { user } = useAuth();
  const standing = useStanding(results.totalPointsAllTime);
  // One line from a sponsor, if the server has one: text and an optional link, no script
  const features = useFeatures();
  const sponsor = useSponsor();

  // Accuracy is out of the words the player actually answered, not the words
  // that happened to be loaded for the game
  const answered = results.wordsCompleted;
  const accuracy = answered > 0 ? Math.round((results.correctWords / answered) * 100) : 0;
  const missedWords = results.missedWords ?? [];
  const isPlacement = mode === 'placement';
  const isReview = mode === 'review';
  // Placement and review are practice: they are not scored
  const isPractice = isPlacement || isReview;
  const level = results.placement?.band;

  // A themed run: which theme, and how far through it the player now is. An account's count comes with the
  // results; a guest's lexicon is on this device (this run's answers are already in it), so it is counted here.
  const pack = mode === 'pack' ? results.pack : undefined;
  const packKnown = pack ? (user ? pack.known : deviceKnownCount(pack.senseIds)) : undefined;
  const packComplete = !!pack && packKnown !== undefined && pack.words > 0 && packKnown >= pack.words;

  // The list of missed words opens the way the player last left it on this device: closed, the first time
  const [missedOpen, setMissedOpen] = useState(recallMissedOpen);
  const toggleMissed = () => {
    const open = !missedOpen;
    setMissedOpen(open);
    rememberMissedOpen(open);
  };

  return (
    <div className="page results-page">
      <main className="page-main">
        <section className="entry" aria-labelledby="results-entry">
          <h1 className="entry-head" id="results-entry">
            <span className="entry-word">{user?.username ?? 'you'}</span>
            {standing && <span className="entry-ipa">{standing.rank.syllables}</span>}
            <span className="entry-pos">{standing ? standing.rank.pos : 'noun'}</span>
          </h1>
          <span className="entry-meta">
            [{[
              `GAME - ${gameName(mode)}`,
              // The same line the theme's card on the start screen carries
              pack
                ? `THEME - ${pack.headword}${packKnown === undefined ? '' : packComplete ? `, complete: all ${pack.words} known` : `, ${packKnown} of ${pack.words} known`}`
                : null,
              `ENDED - ${ending(results)}`,
              standing ? `RANK - ${standing.rank.name}` : null,
            ].filter(Boolean).join('; ')}]
          </span>

          <ol className="results-senses">
            {isPlacement ? (
              <li>
                : one whose games will start at{' '}
                {level
                  ? <><strong>level {level}</strong> of 5 ({LEVEL_NAMES[level]})</>
                  : <>the usual level, placement having been cut short</>}
              </li>
            ) : isReview ? (
              <li>: one who went back over {answered === 1 ? 'a word' : `${answered} words`} they had missed</li>
            ) : (
              <li>
                : one who scored <strong className="results-score">{format(results.finalScore)}</strong>{' '}
                {results.finalScore === 1 ? 'point' : 'points'} in {gameName(mode)}
              </li>
            )}
            <li>
              : one who knew <strong>{results.correctWords}</strong> of {answered} {answered === 1 ? 'word' : 'words'}
              {isReview && <> this time</>}
              {answered > 0 && !isPractice && <> ({accuracy}%)</>}
            </li>
            {pack && packKnown !== undefined && (
              packComplete ? (
                <li>
                  : one who knows all <strong>{pack.words}</strong> words of <strong>{pack.headword}</strong>:
                  the theme is complete
                </li>
              ) : (
                <li>
                  : one who knows <strong>{packKnown}</strong> of the {pack.words} words of <strong>{pack.headword}</strong>
                </li>
              )
            )}
            {results.bestStreak !== undefined && results.bestStreak > 1 && !isPractice && (
              <li>: one whose longest streak was <strong>{results.bestStreak}</strong> in a row</li>
            )}
            {results.daily?.rank !== undefined && (
              <li>: the player placed <strong>{ordinal(results.daily.rank)}</strong> on today's leaderboard</li>
            )}
            {results.totalPointsAllTime !== undefined && !isPractice && (
              <li>
                : the holder of <strong>{format(results.totalPointsAllTime)}</strong> points in all
                {standing && (
                  <>
                    ; {/^[aeiou]/.test(standing.rank.name) ? 'an' : 'a'} <strong>{standing.rank.name}</strong> ({standing.rank.gloss})
                    {standing.next && <>, {format(standing.next.pointsToGo)} short of {standing.next.rank.name}</>}
                  </>
                )}
              </li>
            )}
          </ol>

          {pack && packKnown !== undefined && (
            <span className="entry-note">
              {packComplete
                ? 'Every word of the theme is known. It can still be played, as a refresher; a word missed later goes back to not known.'
                : 'A word is known when your last answer to it was right. The next run brings the words you have not met first.'}
            </span>
          )}

          {isReview && (
            <span className="entry-note">
              A review is practice: no points. A word you get right in a review moves to known in your lexicon.
            </span>
          )}

          {isPlacement && level && (
            <span className="entry-note">
              From here the game follows how you are doing: a good run of answers moves you up a level, a bad one down.
            </span>
          )}
        </section>

        {offerSignUp && (
          <section className="entry" aria-labelledby="results-keep">
            <h2 className="entry-head" id="results-keep">
              <span className="entry-word entry-word-sub">keep</span>
              <span className="entry-pos">verb</span>
            </h2>
            <span className="entry-def">: to hold on to a run like that one</span>
            <span className="entry-note">
              As a guest, your scores and your lexicon live on this device only. With an account they are
              kept, they count toward a rank, and they go on the leaderboards. It is free and takes a minute.
            </span>
            <div className="button-row">
              <Link className="text-button is-primary" to="/signup" onClick={() => track('signup_prompt', 'followed')}>sign up →</Link>
              <Link className="text-button" to="/login">log in</Link>
            </div>
          </section>
        )}

        {results.daily && (
          <section className="entry" aria-label="Share your result">
            <ShareResult text={results.daily.shareText} />
          </section>
        )}

        {missedWords.length > 0 && (
          <section className="entry" aria-labelledby="missed-words-title">
            {/* The heading opens and closes the list. It says how many there are, so a closed list still tells the score. */}
            <h2 className="entry-head" id="missed-words-title">
              <button
                type="button"
                className="results-missed-toggle"
                aria-expanded={missedOpen}
                aria-controls="missed-words-list"
                onClick={toggleMissed}
              >
                <span className="results-missed-mark" aria-hidden="true">▸</span>
                <span className="entry-word entry-word-sub">
                  {missedWords.length === 1 ? 'the word you missed' : 'the words you missed'} ({missedWords.length})
                </span>
              </button>
            </h2>

            <ul className="results-missed" id="missed-words-list" hidden={!missedOpen}>
              {missedWords.map((missed, index) => (
                <li className="results-missed-word" key={`${missed.word}-${index}`}>
                  <span className="entry-word entry-word-sub">{missed.word}</span>
                  {missed.posName && <span className="entry-pos">{missed.posName}</span>}
                  <span className="entry-def">: {missed.definition}</span>
                  <MissedNote missed={missed} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {features.sponsorLine && sponsor && (
          <section className="entry">
            <span className="entry-note">
              sponsor:{' '}
              {sponsor.url
                ? <a href={sponsor.url} target="_blank" rel="noopener noreferrer sponsored">{sponsor.text}</a>
                : sponsor.text}
            </span>
          </section>
        )}

        {/* Where to go from here, as thumb tabs in the place the game's own tab has: the way on first, the way out beneath it */}
        <ThumbTabs column="page">
          {onContinue && (
            <ThumbTab lines={['start', 'playing']} label="start playing" onClick={onContinue} />
          )}
          {onPlayAgain && (
            <ThumbTab
              lines={['play', 'again']}
              label="play again"
              onClick={onPlayAgain}
              onPointerEnter={onPlayAgainIntent}
              onPointerDown={onPlayAgainIntent}
              onFocus={onPlayAgainIntent}
            />
          )}
          {onLeaderboard && (
            <ThumbTab lines={['leader', 'board']} label="today's leaderboard" onClick={onLeaderboard} />
          )}
          {/* A themed run was started from the themes page, and goes back to it */}
          {mode === 'pack'
            ? <ThumbTab lines={['back', 'to', 'themes']} label="back to the themed runs" onClick={onDone} />
            : <ThumbTab lines={['back', 'to', 'start']} label="back to the start" onClick={onDone} />}
        </ThumbTabs>
      </main>
    </div>
  );
}

export default GameResults;
