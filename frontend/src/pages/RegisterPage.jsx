import AuthForm from '../components/auth/AuthForm.jsx';
import GoogleAuthButton from '../components/auth/GoogleAuthButton.jsx';
import logoUrl from '../assets/chatconnect-auth-logo.svg';
import '../components/auth/GoogleAuthButton.css';
import './RegisterPage.css';

export default function RegisterPage() {
  const handleSuccess = () => {
    window.location.hash = '#/username';
  };

  return (
    <div className="register-page">
      <section className="register-intro" aria-label="Welcome to ChatConnect">
        <a className="register-brand" href="#/">
          <img src={logoUrl} alt="ChatConnect logo" width={36} height={36} />
          <span>ChatConnect</span>
        </a>

        <div className="register-story">
          <p className="register-eyebrow">A little closer every day</p>
          <h1>Good conversations start here.</h1>
          <p className="register-sub">
            Create an account to chat with friends, share updates, and keep every
            conversation in one place.
          </p>

          <div className="register-bubbles" aria-hidden="true">
            <p className="register-bubble register-bubble--in">Hey! Ready to connect?</p>
            <p className="register-bubble register-bubble--out">Always. Let&apos;s talk!</p>
            <p className="register-typing">
              <span />
              <span />
              <span />
            </p>
          </div>
        </div>

        <p className="register-footnote">Made for good conversations.</p>
      </section>

      <section className="register-panel" aria-label="Create your account">
        <div className="register-form-wrap">
          <p className="register-step">Welcome to ChatConnect</p>
          <h2>Create your account</h2>
          <p className="register-form-sub">
            Your next conversation is a hello away.
          </p>

          <GoogleAuthButton mode="register" />

          <div className="divider">
            <span>or continue with email</span>
          </div>

          <AuthForm mode="register" onSuccess={handleSuccess} />

          <p className="register-alt">
            Already have an account? <a href="#/login">Log in</a>
          </p>
        </div>
      </section>
    </div>
  );
}
