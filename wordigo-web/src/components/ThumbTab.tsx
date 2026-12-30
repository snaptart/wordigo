import { Children, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react';
import './ThumbTab.css';

interface ThumbTabProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> {
  /** The lettering, a short word to a line: ['next', 'word'], ['back', 'to', 'start'] */
  lines: string[];
  /** What a screen reader says in place of the stacked lettering: the whole phrase, "next word" */
  label: string;
}

/**
 * A button drawn as a dictionary's thumb-index tab: the black half-round cut
 * into the fore-edge of the page, lettered in gold. The landing page's "EF"
 * tab is a picture of one; this is the same shape in CSS, so it can carry any
 * two or three short lines.
 *
 * A tab is always inside a <ThumbTabs> rail, which is what puts it where a
 * thumb can reach it.
 */
export function ThumbTab({ lines, label, className, ...button }: ThumbTabProps) {
  return (
    <button type="button" {...button} className={className ? `thumb-tab ${className}` : 'thumb-tab'} aria-label={label}>
      {lines.map((line, index) => (
        <span className="thumb-tab-line" aria-hidden="true" key={index}>{line}</span>
      ))}
    </button>
  );
}

interface ThumbTabsProps {
  /**
   * The column of text the tabs belong to: the game's (the wider one) or an
   * ordinary dictionary page's. On a wide screen the tabs sit just to the
   * right of that column; where there is no room beside it they go to the
   * edge of the screen, and the column keeps clear of them (see ThumbTab.css).
   */
  column: 'game' | 'page';
  children: ReactNode;
}

/**
 * Where the tabs sit: fixed at the right, at the height a right thumb rests,
 * one above the other. The first tab is always in the same place, whichever
 * screen it is on, so the thumb does not have to look for it.
 */
export function ThumbTabs({ column, children }: ThumbTabsProps) {
  const count = Children.toArray(children).length;
  if (count === 0) return null;

  return (
    <div className={`thumb-tab-rail is-${column}-column`} style={{ '--thumb-tabs': count } as CSSProperties}>
      {children}
    </div>
  );
}
