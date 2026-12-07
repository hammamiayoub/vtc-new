import React, { useState } from 'react';
import { Mail, CheckCircle, Loader2 } from 'lucide-react';
import { Button } from './ui/Button';
import { supabase } from '../lib/supabase';
import { useLocale } from '../i18n/locale';
import { translateSignupMessage } from '../i18n/signupErrors';
import { CAPTCHA_REQUIRED_MESSAGE, useTurnstile } from './TurnstileCaptcha';

interface ForgotPasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
  userType: 'client' | 'driver';
}

export const ForgotPasswordModal: React.FC<ForgotPasswordModalProps> = ({
  isOpen,
  onClose,
  userType
}) => {
  const { locale } = useLocale();
  const en = locale === 'en';
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');
  const captcha = useTurnstile();

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (captcha.missing) {
      setError(CAPTCHA_REQUIRED_MESSAGE);
      return;
    }
    setIsSubmitting(true);
    setError('');

    try {
      console.log('🔍 Vérification email et envoi reset pour:', email);
      console.log('🔍 Type utilisateur:', userType);
      
      // Vérifier que l'email existe dans la base de données
      const tableName = userType === 'client' ? 'clients' : 'drivers';
      console.log('🔍 Vérification dans la table:', tableName);
      console.log('🔍 Email recherché:', email);
      
      const { data: userData, error: userError } = await supabase
        .from(tableName)
        .select('id, first_name, last_name, email')
        .eq('email', email)
        .maybeSingle();

      console.log('📊 Résultat de la requête:', { userData, userError });

      if (userError) {
        console.error('Erreur lors de la vérification de l\'email:', userError);
        console.error('Détails de l\'erreur:', {
          message: userError.message,
          details: userError.details,
          hint: userError.hint,
          code: userError.code
        });
        setError('Erreur lors de la vérification de l\'email. Veuillez réessayer.');
        return;
      }

      if (!userData) {
        console.log('❌ Aucun utilisateur trouvé avec cet email');
        
        // Essayer une approche alternative : vérifier directement avec Supabase Auth
        console.log('🔄 Tentative de vérification alternative via Supabase Auth...');
        
        // Essayer de réinitialiser directement - si l'email n'existe pas, Supabase retournera une erreur
        const { error: directResetError } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}?type=${userType}#type=recovery`,
          captchaToken: captcha.token,
        });

        if (directResetError) {
          console.log('❌ Erreur lors de la réinitialisation directe:', directResetError);
          if (directResetError.message.includes('User not found') || directResetError.message.includes('Invalid email')) {
            setError(`Aucun compte ${userType === 'client' ? 'client' : 'chauffeur'} trouvé avec cet email.`);
            return;
          } else {
            setError('Erreur lors de la vérification de l\'email. Veuillez réessayer.');
            return;
          }
        }

        // Si pas d'erreur, l'email existe dans Supabase Auth
        console.log('✅ Email trouvé via Supabase Auth, envoi de l\'email de réinitialisation');
        setSuccess(true);
        return;
      }

      console.log('✅ Utilisateur trouvé:', userData);

      // Utiliser directement supabase.auth.resetPasswordForEmail
      const { error: authResetError } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}?type=${userType}#type=recovery`,
        captchaToken: captcha.token,
      });

      if (authResetError) {
        console.error('Erreur lors de l\'envoi de l\'email de réinitialisation:', authResetError);
        setError('Erreur lors de l\'envoi de l\'email. Veuillez réessayer.');
        return;
      }

      console.log('✅ Email de réinitialisation envoyé avec succès');
      setSuccess(true);
    } catch (error) {
      console.error('Erreur:', error);
      setError('Une erreur inattendue est survenue.');
    } finally {
      captcha.reset(); // un jeton ne sert qu'une fois
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setEmail('');
    setError('');
    setSuccess(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl shadow-card max-w-md w-full">
        <div className="p-8">
          {success ? (
            <div className="text-center">
              <div className="w-20 h-20 bg-success-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle size={40} className="text-success-600" />
              </div>
              <h2 className="text-2xl font-semibold text-gray-900 mb-4">
                {en ? 'Email sent' : 'Email envoyé !'}
              </h2>
              <p className="text-gray-600 mb-6 leading-relaxed">
                {en
                  ? <>An email with instructions to reset your password was sent to <strong>{email}</strong>.</>
                  : <>Un email avec les instructions pour réinitialiser votre mot de passe a été envoyé à <strong>{email}</strong>.</>}
              </p>
              <p className="text-sm text-gray-500 mb-8">
                {en
                  ? 'Check your inbox and spam folder. The link is valid for 1 hour.'
                  : 'Vérifiez votre boîte de réception et vos spams. Le lien sera valide pendant 1 heure.'}
              </p>
              <Button onClick={handleClose} className="w-full">
                {en ? 'Close' : 'Fermer'}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-semibold text-gray-900">
                  {en ? 'Forgot password' : 'Mot de passe oublié'}
                </h2>
                <button
                  onClick={handleClose}
                  className="p-2 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors"
                >
                  ×
                </button>
              </div>

              <p className="text-gray-600 mb-6">
                {en
                  ? 'Enter your email address and we will send you a link to create a new password.'
                  : 'Saisissez votre adresse email et nous vous enverrons un lien pour créer un nouveau mot de passe.'}
              </p>

              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Mail className="h-5 w-5 text-gray-400" />
                  </div>
                  <input
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={en ? 'Your email address' : 'Votre adresse email'}
                    className="block w-full pl-10 pr-3 py-3 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-gray-900/10 focus:border-gray-900 transition-colors"
                    required
                  />
                </div>

                {error && (
                  <div className="p-4 bg-danger-50 border border-danger-200 rounded-xl">
                    <p className="text-sm text-danger-600">{translateSignupMessage(error, locale)}</p>
                  </div>
                )}

                {captcha.widget}

                <Button
                  type="submit"
                  loading={isSubmitting}
                  className="w-full py-3"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 size={16} className="mr-2 animate-spin" />
                      {en ? 'Sending...' : 'Envoi en cours...'}
                    </>
                  ) : (
                    en ? 'Send reset link' : 'Envoyer le lien de réinitialisation'
                  )}
                </Button>
              </form>

              <div className="mt-6 text-center">
                <button
                  onClick={handleClose}
                  className="text-sm text-gray-600 hover:text-gray-900 transition-colors"
                >
                  {en ? 'Back to login' : 'Retour à la connexion'}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};