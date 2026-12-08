import { useState } from 'react';
import toast from 'react-hot-toast';
import logoUrl from '../assets/chatconnect-auth-logo.svg';
import { requestPasswordReset } from '../services/authService.js';
import './ForgotPasswordPage.css';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [feedback, setFeedback] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      await requestPasswordReset(email.trim());
      setFeedback('If an account exists for this email, a reset link has been requested.');
      toast.success('Reset link requested. Check your inbox.');
    } catch {
      setFeedback('Preview only: no reset email has been sent.');
      toast.error('Could not request a reset link. Try again.');
    }
  };

  return (
    <div className="register-page">
      <section className="register-intro" aria-label="About ChatConnect">
        <div className="register-brand">
          <img src={logoUrl} alt="ChatConnect logo" width={36} height={36} style={{ width: 36, height: 36 }} />
          <span>ChatConnect</span>
        </div>

        <div className="register-story">
          <p className="register-eyebrow">ChatConnect</p>
          <h1>Stay connected to every conversation.</h1>
          <p className="register-sub">Chat, share and pick up right where you left off — on any device.</p>
          <div className="register-bubbles" aria-hidden="true">
            <div className="register-bubble register-bubble--in">Hey! Have you started the project wireframes?</div>
            <div className="register-bubble register-bubble--out">Yes! Working on the chat dashboard now.</div>
            <div className="register-typing">
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>

      </section>

      <section className="register-panel">
        <div className="register-form-wrap">
          <h2>Forgot your password?</h2>
          <p className="register-form-sub">Enter your account email to request a password reset link.</p>

          <form className="register-form" onSubmit={handleSubmit}>
            <div className="register-field">
              <label htmlFor="forgot-email">Email address</label>
              <input
                id="forgot-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </div>
            <button type="submit" className="register-primary">
              Send reset link
            </button>
            <p className="feedback" role="status">
              {feedback}
            </p>
          </form>

          <p className="register-alt">
            Remember your password? <a href="#/login" style={{ textDecoration: 'underline' }}>Back to login</a>
          </p>
        </div>
      </section>
    </div>
  );
}
