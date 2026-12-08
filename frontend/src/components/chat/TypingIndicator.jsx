import './TypingIndicator.css';

export default function TypingIndicator({ name = 'Contact' }) {
  return (
    <div className="typing-indicator" role="status" aria-label={`${name} is typing`}>
      <span className="typing-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span>{name} is typing…</span>
    </div>
  );
}
