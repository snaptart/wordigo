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

  // Before the entries are revealed: just the definition, or just the word
  if (!detail) {
    return (
      <button className={classNames.join(' ')} onClick={onClick} disabled={disabled}>
        <div className="definition-content">
          {showsWord
            ? <span className="definition-text option-word">{mark}{definition}</span>
            : <span className="definition-text">{mark}: {definition}</span>}
        </div>
      </button>
    );
  }

  const headword = detail.formattedSyllables || detail.syllables?.join('·') || detail.word;
  const isAnswer = detail.strategy === 'correct';

  return (
    <button className={classNames.join(' ')} onClick={onClick} disabled={disabled}>
      <div className="definition-content dictionary-style">
        {mark}
        {headword && <span className="dict-word">{headword}</span>}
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

        {/* An option that was a word is revealed with what that word means */}
        <span className="definition-text">: {showsWord ? detail.definition ?? '' : definition}</span>

        {isAnswer && detail.examples && detail.examples.length > 0 && (
          <span className="entry-examples">
            {detail.examples.map((example, index) => (
              <span className="entry-example" key={index}>
                {highlightWord(example, detail.word)}
              </span>
            ))}
          </span>
        )}

        {isAnswer && detail.synonyms && detail.synonyms.length > 0 && (
          <span className="entry-synonyms">
            <span className="entry-label">synonyms</span> {detail.synonyms.join(', ')}
          </span>
        )}
      </div>
    </button>
  );
}
