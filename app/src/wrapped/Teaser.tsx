import { useNavigate } from 'react-router-dom';
import './teaser.css';

/** The home-page way into Tribe Wrapped. */
export function WrappedTeaser() {
  const navigate = useNavigate();
  return (
    <button className="tw-teaser" onClick={() => navigate('/wrapped')}>
      <svg viewBox="0 0 300 300" aria-hidden="true">
        {[40, 62, 84, 106, 128, 150].map((r, i) => (
          <circle key={r} cx="150" cy="150" r={r} fill="none" stroke={['#d4ff3a', '#ff5fae', '#47e4ff'][i % 3]} strokeWidth="1.4" />
        ))}
      </svg>
      <span className="tw-teaser-cards" aria-hidden="true"><i /><i /><i /></span>
      <span className="tw-teaser-year">Tribe Wrapped 2026</span>
      <span className="tw-teaser-q">Wanna see how you did on the tribe table?</span>
      <span className="tw-teaser-cta"><span className="tw-teaser-go">Click here <i>›</i></span></span>
    </button>
  );
}
