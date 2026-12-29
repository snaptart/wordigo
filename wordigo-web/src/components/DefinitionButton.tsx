import type { ReactNode } from 'react';
import type { OptionDetail } from '../types/index';
import './DefinitionButton.css';

interface DefinitionButtonProps {
  /** The option's text: a definition, or a word when `showsWord` is set */
  definition: string;
  /** The option is a word to choose, not a definition (pick the word, pick the opposite) */
  showsWord?: boolean;
  onClick: () => void;
  isSelected: boolean;
  isCorrect?: boolean;
  isIncorrect?: boolean;
  disabled: boolean;
  /** The dictionary entry behind this definition, once the server has sent it */
  detail?: OptionDetail;
  isWinnowed?: boolean;
  /** Show how the question was built (band, the rule behind each wrong answer). For tuning, not for players. */
  showDebug?: boolean;
}

/** Turn "level3_sibling" into "Level3 Sibling". */
function formatStrategy(strategy: string | undefined): string {
  if (!strategy) return '';
  return strategy
    .split('_')
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/** An example sentence with the word itself picked out, when the sentence uses it. */
function highlightWord(example: string, word: string): ReactNode {
  const stem = word.toLowerCase().replace(/(?:e|es|ed|ing|s|y)$/, '');
  if (stem.length < 3) return example;

  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`\\b${escaped}[a-z]*`, 'i').exec(example);
  if (!match) return example;

  return (
    <>
      {example.slice(0, match.index)}
      <strong>{match[0]}</strong>
      {example.slice(match.index + match[0].length)}
    </>
  );
}

/**
 * Part of an entry that is not there until the server sends it: it opens in
 * place (see .entry-reveal) rather than appearing all at once and shoving
 * everything beneath it down.
 */
function Reveal({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <span className={`entry-reveal ${open ? 'is-open' : ''}`}>
      <span className="entry-reveal-inner">{children}</span>
    </span>
  );
}

/**
 * One of the four options.
 *
 * It is laid out the same way before and after the entries are revealed, so
 * what the player was reading stays where it was: the line they chose from
 * does not move, and the rest of the entry opens around it.
 */
export default function DefinitionButton({
  definition,
  showsWord = false,
  onClick,
  isSelected,
  isCorrect,
  isIncorrect,
  disabled,
  detail,
  isWinnowed = false,
  showDebug = false,
}: DefinitionButtonProps) {
  const classNames = ['definition-button'];
  if (isCorrect) classNames.push('correct');
  if (isIncorrect) classNames.push('incorrect');
  if (isSelected && !isCorrect && !isIncorrect) classNames.push('selected');
  if (disabled) classNames.push('disabled');
  if (isWinnowed) classNames.push('winnowed');
  if (detail) classNames.push('revealed');

  // Right and wrong are marked with a symbol and words, not colour alone
  const mark = isCorrect ? (
    <span className="answer-mark answer-mark-correct">
      <span aria-hidden="true">✓</span>
      <span className="visually-hidden">Correct answer: </span>
    </span>
  ) : isIncorrect ? (
    <span className="answer-mark answer-mark-incorrect">
      <span aria-hidden="true">✗</span>
      <span className="visually-hidden">Your answer, incorrect: </span>
    </span>
  ) : null;

  // The entry behind the option, once the server has sent it
  const headword = detail ? detail.formattedSyllables || detail.syllables?.join('·') || detail.word : null;
  const isAnswer = detail?.strategy === 'correct';
  const examples = isAnswer ? detail?.examples ?? [] : [];
  const synonyms = isAnswer ? detail?.synonyms ?? [] : [];

  // What follows the headword on its line: how it is said, and what part of speech it is
  const afterHeadword = detail && (
    <>
      {detail.ipa && <span className="dict-ipa">{detail.ipa}</span>}
      {(detail.posName || detail.pos) && <span className="dict-pos">{detail.posName || detail.pos}</span>}
      {showDebug && (
        <span className="dict-metadata">
          [{[
            detail.simpleCategory,
            formatStrategy(detail.strategy),
            `Band ${detail.difficultyBand ?? 'N/A'}`,
            detail.overallDifficultyScore?.toFixed(1) ?? 'N/A',
          ].filter(Boolean).join(', ')}]
        </span>
      )}
    </>
  );

  return (
    <button className={classNames.join(' ')} onClick={onClick} disabled={disabled}>
      <div className="definition-content">
        {showsWord ? (
          <>
            {/* The option is a word: it becomes its own headword, and what it means opens beneath it */}
            <span className="definition-text option-word">
              {mark}
              <span className="dict-word">{headword ?? definition}</span>
              {afterHeadword}
            </span>
            <Reveal open={!!detail}>
              {detail && <span className="definition-text">: {detail.definition ?? ''}</span>}
            </Reveal>
          </>
        ) : (
          <>
            {/* The option is a definition: the word it belongs to opens above it */}
            <Reveal open={!!detail}>
              <span className="entry-headline">
                {headword && <span className="dict-word">{headword}</span>}
                {afterHeadword}
              </span>
            </Reveal>
            <span className="definition-text">{mark}: {definition}</span>
          </>
        )}

        {/* The entry for the word that was asked: how it is used, and other words for it */}
        <Reveal open={examples.length > 0 || synonyms.length > 0}>
          {examples.length > 0 && detail && (
            <span className="entry-examples">
              {examples.map((example, index) => (
                <span className="entry-example" key={index}>
                  {highlightWord(example, detail.word)}
                </span>
              ))}
            </span>
          )}
          {synonyms.length > 0 && (
            <span className="entry-synonyms">
              <span className="entry-label">synonyms</span> {synonyms.join(', ')}
            </span>
          )}
        </Reveal>
      </div>
    </button>
  );
}
