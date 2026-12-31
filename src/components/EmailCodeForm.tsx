import React, { useEffect, useState } from 'react';
import { KeyRound, Mail } from 'lucide-react';
import { Button } from './ui/Button';
import { supabase } from '../lib/supabase';
import { useLocale } from '../i18n/locale';
import { CAPTCHA_REQUIRED_MESSAGE, useTurnstile } from './TurnstileCaptcha';

/** Longueurs acceptées : la taille du code se règle dans Supabase. */
const CODE_MIN_LENGTH = 6;
const CODE_MAX_LENGTH = 10;
/** Supabase refuse un nouvel envoi à la même adresse avant 60 s. */
const RESEND_DELAY_S = 60;

const inputClass =
  'block w-full pl-10 pr-3 py-3 sm:py-4 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-gray-900/10 focus:border-gray-900 transition-colors text-base';

interface EmailCodeFormProps {
  /** Espace choisi, enregistré sur le compte s'il est créé par ce code. */
  role: 'client' | 'driver';
  /**
   * Code validé, la session est ouverte. Retourner un message d'erreur pour l'afficher
   * sous le formulaire (ex. compte de l'autre espace).
   */
  onVerified: (userId: string) => Promise<string | null>;
}

/** Connexion ou inscription par code à usage unique envoyé par e-mail. */
export const EmailCodeForm: React.FC<EmailCodeFormProps> = ({ role, onVerified }) => {
  const { locale } = useLocale();
  const en = locale === 'en';
  const captcha = useTurnstile();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  const normalizedEmail = email.trim().toLowerCase();

  const sendCode = async () => {
    if (captcha.missing) {
      setError(
        en ? 'Please complete the anti-robot check before continuing.' : CAPTCHA_REQUIRED_MESSAGE,
      );
      return;
    }
    setIsSubmitting(true);
    setError('');
    try {
      const { error: sendError } = await supabase.auth.signInWithOtp({
        email: normalizedEmail,
        options: {
          shouldCreateUser: true,
          captchaToken: captcha.token,
          // Posé à la création seulement : le modèle « Confirm signup » envoie alors le code.
          data: { signup_method: 'code', user_type: role },
        },
      });
      if (sendError) {
        console.error('Envoi du code refusé:', sendError.message);
        setError(
          sendError.status === 429
            ? en
              ? 'Too many attempts. Please wait a minute and try again.'
              : 'Trop de tentatives. Patientez une minute puis réessayez.'
            : en
              ? 'We could not send the code. Please try again.'
              : "Impossible d'envoyer le code. Veuillez réessayer.",
        );
        return;
      }
      setCode('');
      setCodeSent(true);
      setResendIn(RESEND_DELAY_S);
    } finally {
      captcha.reset(); // un jeton ne sert qu'une fois
      setIsSubmitting(false);
    }
  };

  const verifyCode = async () => {
    setIsSubmitting(true);
    setError('');
    try {
      const { data, error: verifyError } = await supabase.auth.verifyOtp({
        email: normalizedEmail,
        token: code,
        type: 'email',
      });
      if (verifyError || !data.user) {
        setError(
          en
            ? 'This code is wrong or expired. Check it or request a new one.'
            : 'Ce code est incorrect ou expiré. Vérifiez-le ou demandez-en un nouveau.',
        );
        return;
      }
      const message = await onVerified(data.user.id);
      if (message) setError(message);
    } catch (err) {
      console.error('Erreur lors de la vérification du code:', err);
      setError(en ? 'Something went wrong while signing in.' : 'Une erreur est survenue lors de la connexion.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void (codeSent ? verifyCode() : sendCode());
  };

  const Icon = codeSent ? KeyRound : Mail;

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {codeSent && (
        <p className="text-gray-600 text-sm">
          {en ? 'Code sent to ' : 'Code envoyé à '}
          <strong>{normalizedEmail}</strong>.{' '}
          {en ? 'Check your spam folder too.' : 'Vérifiez aussi vos courriers indésirables.'}
        </p>
      )}

      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Icon className="h-5 w-5 text-gray-500" aria-hidden="true" />
        </div>
        {codeSent ? (
          <input
            key="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            minLength={CODE_MIN_LENGTH}
            maxLength={CODE_MAX_LENGTH}
            placeholder={en ? 'Code from the email' : 'Code reçu par e-mail'}
            aria-label={en ? 'Code from the email' : 'Code reçu par e-mail'}
            className={inputClass}
            required
          />
        ) : (
          <input
            key="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={en ? 'Email address' : 'Adresse email'}
            aria-label={en ? 'Email address' : 'Adresse email'}
            className={inputClass}
            required
          />
        )}
      </div>

      {error && (
        <div className="p-4 bg-danger-50 border border-danger-200 rounded-xl" role="alert">
          <p className="text-sm text-danger-600">{error}</p>
        </div>
      )}

      {captcha.widget}

      <Button
        type="submit"
        loading={isSubmitting}
        className="w-full py-4 bg-black hover:bg-gray-800 text-lg font-medium"
      >
        {codeSent ? (en ? 'Sign in' : 'Se connecter') : en ? 'Send my code' : 'Recevoir mon code'}
      </Button>

      {codeSent && (
        <div className="flex items-center justify-between text-sm font-medium">
          <button
            type="button"
            onClick={() => {
              setCodeSent(false);
              setError('');
            }}
            className="text-gray-600 hover:underline"
          >
            {en ? 'Change email' : "Modifier l'adresse"}
          </button>
          <button
            type="button"
            onClick={() => void sendCode()}
            disabled={isSubmitting || resendIn > 0}
            className="text-gray-900 hover:underline disabled:text-gray-400 disabled:no-underline"
          >
            {resendIn > 0
              ? en
                ? `Send a new code in ${resendIn}s`
                : `Renvoyer le code dans ${resendIn} s`
              : en
                ? 'Send a new code'
                : 'Renvoyer le code'}
          </button>
        </div>
      )}
    </form>
  );
};
