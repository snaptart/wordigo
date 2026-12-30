import Changes from './Changes';
import { Section } from './ui';

/** /admin - what state the game is in. */
export default function Overview() {
  return (
    <>
      <h1 className="admin-page-title">overview</h1>

      <Section title="latest changes" note="Every change made through the admin, newest first. Reading is not recorded.">
        <Changes />
      </Section>
    </>
  );
}
