import { trackTikTok } from '../utils/analytics';
import { checkEmailAvailable } from '../utils/emailAvailability';
import { authBearer } from '../utils/edgeAuth';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { User, Mail, Lock, Eye, EyeOff, ArrowLeft, CheckCircle, Car, Package, Truck } from 'lucide-react';
import { Button } from './ui/Button';
import { PasswordStrengthIndicator } from './PasswordStrengthIndicator';
import { SignupCountryPhoneFields } from './ui/SignupCountryPhoneFields';
import { CityInput } from './ui/CityInput';
import { driverSignupProfileSchema, driverSignupSchema, normalizePhone } from '../utils/validation';
import { DriverSignupFormData, DriverSignupActivity } from '../types';
import { DRIVER_ACTIVITY_SIGNUP_OPTIONS, signupActivityToDriverColumns } from '../utils/driverActivity';
import type { SignupCountryCode } from '../utils/signupCountries';
import { supabase } from '../lib/supabase';
import { TrustSignals } from './TrustSignals';
import { useLocale } from '../i18n/locale';
import { translateSignupMessage } from '../i18n/signupErrors';
import { CAPTCHA_REQUIRED_MESSAGE, useTurnstile } from './TurnstileCaptcha';

interface DriverSignupProps {
  onBack: () => void;
}

const isParcelActivity = (activity: DriverSignupActivity) => activity !== 'vtc';

export const DriverSignup: React.FC<DriverSignupProps> = ({ onBack }) => {
  const { locale, href } = useLocale();
  const en = locale === 'en';
  const te = (message?: string) => translateSignupMessage(message, locale);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // `complete=1` : e-mail déjà vérifié par code, il ne manque que le profil.
  const isProfileCompletion = searchParams.get('complete') === '1';
  const activityParam = searchParams.get('activity');
  // `?activity=transporteur` (anciens liens) = transport international
  const initialActivityType: DriverSignupActivity =
    activityParam === 'transporteur_local' || activityParam === 'local'
      ? 'transporteur_local'
      : activityParam === 'transporteur' || activityParam === 'transporteur_international'
      ? 'transporteur_international'
      : 'vtc';
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [registeredActivityType, setRegisteredActivityType] = useState<DriverSignupActivity>(initialActivityType);
  const [error, setError] = useState<string | null>(null);
  const captcha = useTurnstile();
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isValid }
  } = useForm<DriverSignupFormData>({
    resolver: zodResolver(
      (isProfileCompletion ? driverSignupProfileSchema : driverSignupSchema) as typeof driverSignupSchema,
    ),
    mode: 'onChange',
    defaultValues: {
      activityType: initialActivityType,
      country: 'TN',
      city: '',
    },
  });

  const watchPassword = watch('password', '');

  const watchActivityType = watch('activityType');
  const watchCountry = watch('country', 'TN') as SignupCountryCode;
  const watchCity = watch('city', '');
  const prevCountryRef = useRef(watchCountry);

  const handleCityChange = (value: string) => {
    setValue('city', value, { shouldValidate: true, shouldDirty: true });
  };

  useEffect(() => {
    if (prevCountryRef.current !== watchCountry) {
      setValue('city', '', { shouldValidate: true });
      prevCountryRef.current = watchCountry;
    }
  }, [watchCountry, setValue]);

  useEffect(() => {
    if (!isProfileCompletion) return;
    void supabase.auth.getSession().then(({ data }) => {
      const email = data.session?.user.email;
      if (email) setValue('email', email, { shouldValidate: true });
      else navigate(href('/driver-login'), { replace: true });
    });
    // `href` change à chaque rendu : le préremplissage ne doit tourner qu'une fois.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isProfileCompletion]);

  /** Abandon du profil : on ferme la session ouverte par le code. */
  const handleBack = async () => {
    if (isProfileCompletion) {
      await supabase.auth.signOut({ scope: 'local' });
      navigate(href('/driver-login'), { replace: true });
      return;
    }
    onBack();
  };

  const onSubmit = async (data: DriverSignupFormData) => {
    // Profil seul : aucun appel d'authentification, donc pas de vérification anti-robot.
    if (!isProfileCompletion && captcha.missing) {
      setError(CAPTCHA_REQUIRED_MESSAGE);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    data.phone = normalizePhone(data.phone, data.country);
    
    try {
      let userId: string | undefined;
      if (isProfileCompletion) {
        const { data: sessionData } = await supabase.auth.getSession();
        userId = sessionData.session?.user.id;
        if (!userId) {
          navigate(href('/driver-login'), { replace: true });
          return;
        }
      } else {
        console.log('🔍 Vérification de l\'email avant création...');
      
        // Vérification côté serveur : les tables clients / drivers ne sont plus lisibles sans connexion
        const emailCheck = await checkEmailAvailable(data.email);
        if (!emailCheck.available) {
          setError(
            emailCheck.usedBy === 'driver'
              ? 'Cette adresse email est déjà utilisée par un compte chauffeur. Veuillez utiliser une autre adresse email ou vous connecter avec votre compte chauffeur.'
              : 'Cette adresse email est déjà utilisée par un compte client. Veuillez utiliser une autre adresse email ou vous connecter avec votre compte client.'
          );
          setIsSubmitting(false);
          return;
        }

        console.log('✅ Email libre, création de l\'utilisateur...');
      
        // Si l'email n'existe pas, créer l'utilisateur
        const { data: authData, error: authError } = await supabase.auth.signUp({
          email: data.email,
          password: data.password,
          options: {
            captchaToken: captcha.token,
            // Rediriger vers l'application après confirmation
            emailRedirectTo: `${window.location.origin}/driver-login?account=confirmed`,
            data: {
              first_name: data.firstName,
              last_name: data.lastName,
              user_type: 'driver'
            }
          }
        });
        captcha.reset(); // un jeton ne sert qu'une fois

        console.log('📧 Réponse Supabase Auth:', { authData, authError });

        if (authError) {
          console.error('❌ Erreur Supabase Auth:', authError);
        
          if (authError.message.includes('email_address_invalid')) {
            setError('Cet email a été rejeté par le serveur. Veuillez essayer avec une adresse email différente.');
            setIsSubmitting(false);
            return;
          }
        
          if (authError.message.includes('invalid') && authError.message.includes('email')) {
            setError('Email rejeté par le serveur. Essayez avec un email différent.');
            setIsSubmitting(false);
            return;
          }
        
          if (authError.message.includes('over_email_send_rate_limit')) {
            setError('Trop de tentatives d\'inscription. Veuillez attendre quelques secondes avant de réessayer.');
          } else {
            setError(`Erreur lors de l'inscription: ${authError.message}`);
          }
          setIsSubmitting(false);
          return;
        }

        console.log('✅ Utilisateur créé avec succès:', authData.user?.id);
        userId = authData.user?.id;
      }

      // Insérer les détails du chauffeur dans la table drivers
      if (userId) {
        console.log('📝 Insertion du profil chauffeur...');
        
        const { error: profileError } = await supabase
          .from('drivers')
          .insert({
            id: userId,
            first_name: data.firstName,
            last_name: data.lastName,
            email: data.email,
            phone: data.phone,
            country: data.country,
            city: data.city,
            ...signupActivityToDriverColumns(data.activityType),
          });

        if (profileError) {
          console.error('❌ Erreur profil chauffeur:', profileError);
          setError(`Erreur lors de la création du profil: ${profileError.message}`);
          setIsSubmitting(false);
          return;
        }
        
        console.log('✅ Profil chauffeur créé avec succès');

        trackTikTok('CompleteRegistration', { content_name: 'driver' });

        // Déclencher la conversion Google Ads
        try {
          import('../utils/googleAdsTrigger').then(({ triggerGoogleAdsConversion }) => {
            triggerGoogleAdsConversion('signup');
          });
        } catch (conversionError) {
          console.warn('⚠️ Erreur lors du déclenchement de la conversion Google Ads:', conversionError);
        }

        // Envoyer une notification au support
        try {
          const notificationUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-signup-notification`;
          
          await fetch(notificationUrl, {
            method: 'POST',
            headers: {
              'Authorization': await authBearer(),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              userData: {
                first_name: data.firstName,
                last_name: data.lastName,
                email: data.email,
                phone: data.phone,
                country: data.country,
                city: data.city,
                vehicle_make: '',
                vehicle_model: '',
                status: 'pending',
                created_at: new Date().toISOString()
              },
              userType: 'driver'
            })
          });
          
          console.log('✅ Notification d\'inscription envoyée au support');
        } catch (notificationError) {
          console.warn('⚠️ Erreur lors de l\'envoi de la notification:', notificationError);
          // Ne pas faire échouer l'inscription si la notification échoue
        }
      }

      console.log('🎉 Inscription terminée avec succès');
      if (isProfileCompletion) {
        navigate('/dashboard', { replace: true });
        return;
      }
      setRegisteredActivityType(data.activityType);
      setSubmitSuccess(true);
      
    } catch (error) {
      setError('Une erreur inattendue s\'est produite. Veuillez réessayer.');
      console.error('Erreur lors de l\'inscription:', error);
    } finally {
      setIsSubmitting(false);
    }
  };


  if (submitSuccess) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4 sm:p-6">
        <div className="bg-white rounded-2xl shadow-card p-6 sm:p-8 max-w-lg w-full text-center">
          <div className="w-20 h-20 sm:w-24 sm:h-24 bg-success-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <CheckCircle size={40} className="text-success-600" />
          </div>

          <h1 className="text-2xl sm:text-3xl font-semibold text-gray-900 mb-6">{en ? 'Signup complete' : 'Inscription réussie'}</h1>

          <div className="bg-gray-50 border-l-4 border-gray-400 p-6 mb-8 rounded-r-lg text-left">
            <div className="flex items-start">
              <div className="flex-shrink-0">
                <Mail className="h-6 w-6 text-gray-700 mt-1" />
              </div>
              <div className="ml-3">
                <h3 className="text-lg font-semibold text-gray-700 mb-3">
                  {en ? 'Check your inbox' : 'Vérifiez votre boîte email'}
                </h3>
                <p className="text-gray-600 mb-4 leading-relaxed">
                  {en
                    ? 'We sent a confirmation email to your address. '
                    : 'Nous avons envoyé un email de confirmation à votre adresse. '}
                  <strong>{en ? 'Click the link to activate your partner account.' : 'Cliquez sur le lien pour activer votre compte partenaire.'}</strong>
                </p>
                <div className="bg-warning-50 border border-warning-200 rounded-lg p-4">
                  <p className="text-warning-800 text-sm font-medium">
                    <strong>{en ? 'Important:' : 'Important :'}</strong>{' '}
                    {en
                      ? 'Also check your spam folder if the email does not arrive in the next few minutes.'
                      : "Vérifiez aussi votre dossier Spam ou Courrier indésirable si vous ne recevez pas l'email dans les prochaines minutes."}
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-gray-50 rounded-lg p-4 mb-8">
            <h4 className="font-semibold text-gray-800 mb-2">{en ? 'Next steps:' : 'Prochaines étapes :'}</h4>
            <ul className="text-sm text-gray-600 space-y-1 text-left">
              <li>• {en ? 'Check your inbox (and spam)' : 'Vérifiez votre boîte email (et le dossier spam)'}</li>
              <li>• {en ? 'Click the confirmation link' : 'Cliquez sur le lien de confirmation'}</li>
              <li>• {en ? 'Sign in to your driver account' : 'Connectez-vous à votre compte chauffeur'}</li>
              <li>• {en ? 'Complete your profile and start receiving requests' : 'Complétez votre profil et commencez à recevoir des demandes !'}</li>
            </ul>
          </div>

          <div className="bg-gray-50 border border-gray-200 rounded-lg p-4 mb-8 text-left">
            <h4 className="font-semibold text-gray-900 mb-2">{en ? 'Welcome to the TuniDrive team' : "Bienvenue dans l'équipe TuniDrive"}</h4>
            <p className="text-gray-700 text-sm">
              {en
                ? `Once your account is active, complete your profile to receive ${isParcelActivity(registeredActivityType) ? 'parcel requests' : 'passenger rides'}.`
                : `Une fois votre compte activé, complétez votre profil pour recevoir des ${isParcelActivity(registeredActivityType) ? 'demandes de transport de colis' : 'courses de personnes'}.`}
            </p>
          </div>

          <Button onClick={onBack} className="w-full bg-black hover:bg-gray-800 text-lg py-3">
            {en ? 'Back to home' : "Retour à l'accueil"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-gray-50 flex items-start sm:items-center justify-center p-4 sm:p-6 py-6 sm:py-8 overflow-y-auto">
      <div className="bg-white rounded-2xl shadow-card overflow-hidden max-w-4xl w-full my-auto">
        <div className="flex flex-col lg:flex-row">
          {/* Avantages — au-dessus du formulaire sur mobile */}
          <div className="order-1 lg:order-2 lg:w-96 bg-black p-6 sm:p-8 lg:p-12 text-white">
            <h2 className="text-2xl sm:text-3xl font-semibold mb-6 sm:mb-8">{en ? 'Partner benefits' : 'Avantages partenaire'}</h2>
            <div className="space-y-4 sm:space-y-6">
              {[
                watchActivityType === 'transporteur_international'
                  ? (en ? 'Europe ↔ Tunisia parcel requests' : 'Demandes de colis Europe ↔ Tunisie')
                  : watchActivityType === 'transporteur_local'
                  ? (en ? 'Local parcel delivery requests in Tunisia' : 'Demandes de livraison de colis en Tunisie')
                  : (en ? 'Passenger rides on demand' : 'Courses de personnes sur demande'),
                en ? 'Attractive, transparent earnings' : 'Revenus attractifs et transparents',
                en ? 'Fully flexible hours' : 'Flexibilité totale des horaires',
                en ? 'Partner support, 7 days a week' : 'Support 7j/7 dédié aux partenaires',
              ].map((benefit, index) => (
                <div key={index} className="flex items-center gap-3">
                  <CheckCircle size={20} className="text-gray-400 flex-shrink-0" />
                  <span className="text-gray-200 text-sm sm:text-base">{benefit}</span>
                </div>
              ))}
            </div>

            <div className="mt-8 sm:mt-12 p-5 sm:p-6 bg-gray-800 rounded-xl">
              <h3 className="font-semibold text-lg mb-2">{en ? 'Ready to start?' : 'Prêt à commencer ?'}</h3>
              <p className="text-gray-300 text-sm">
                {en
                  ? 'Signup takes only a few minutes. Start receiving requests after your profile is approved.'
                  : "L'inscription ne prend que quelques minutes. Commencez à recevoir vos premières demandes après validation de votre profil."}
              </p>
            </div>
          </div>

          {/* Formulaire */}
          <div className="order-2 lg:order-1 flex-1 p-6 sm:p-8 lg:p-12">
            <button
              onClick={() => void handleBack()}
              className="flex items-center gap-2 text-gray-600 hover:text-gray-900 mb-6 sm:mb-8 transition-colors group"
            >
              <ArrowLeft size={20} className="group-hover:-translate-x-1 transition-transform" />
              {en ? 'Back' : 'Retour'}
            </button>

            <div className="mb-6 sm:mb-8">
              <h1 className="text-3xl sm:text-4xl font-semibold text-gray-900 mb-2 sm:mb-3">
                {isProfileCompletion
                  ? (en ? 'Complete your profile' : 'Complétez votre profil')
                  : (en ? 'Become a TuniDrive partner' : 'Devenez partenaire TuniDrive')}
              </h1>
              <p className="text-gray-600 text-base sm:text-lg">
                {en ? 'Passenger transport, local or international parcels — choose your activity' : 'Transport de personnes, colis locaux ou internationaux — choisissez votre activité'}
              </p>
            </div>

            <TrustSignals variant="compact" className="mb-6" />

            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5 sm:space-y-6">
              {error && (
                <div className="bg-danger-50 border border-danger-200 rounded-lg p-4">
                  <p className="text-danger-800 text-sm">{te(error ?? undefined)}</p>
                </div>
              )}

              <div>
                <p className="text-sm font-medium text-gray-900 mb-3">
                  {en ? 'Type of activity *' : "Type d'activité *"}
                </p>
                <div className="grid sm:grid-cols-3 gap-3">
                  {DRIVER_ACTIVITY_SIGNUP_OPTIONS.map((option) => {
                    const selected = watchActivityType === option.value;
                    const Icon = option.value === 'vtc' ? Car : option.value === 'transporteur_local' ? Truck : Package;
                    return (
                      <label
                        key={option.value}
                        className={`relative flex flex-col p-4 rounded-xl border-2 cursor-pointer transition-colors ${
                          selected
                            ? 'border-black bg-gray-50 ring-1 ring-black'
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <input
                          type="radio"
                          value={option.value}
                          {...register('activityType')}
                          className="sr-only"
                        />
                        <Icon
                          size={28}
                          className={selected ? 'text-gray-900' : 'text-gray-500'}
                        />
                        <span className="font-semibold text-gray-900 mt-2 text-sm">
                          {en ? option.labelEn : option.label}
                        </span>
                        <span className="text-xs text-gray-600 mt-1 leading-snug">
                          {en ? option.descriptionEn : option.description}
                        </span>
                      </label>
                    );
                  })}
                </div>
                {errors.activityType && (
                  <p className="mt-2 text-sm text-danger-600">{te(errors.activityType.message)}</p>
                )}
              </div>

              <div className="grid md:grid-cols-2 gap-6">
                <div className="relative">
                  <div className="absolute top-0 left-0 pl-3 h-12 flex items-center pointer-events-none">
                    <User className="h-5 w-5 text-gray-400" />
                  </div>
                  <input
                    {...register('firstName')}
                    type="text"
                    placeholder={en ? 'First name' : 'Prénom'}
                    className={`block w-full pl-10 pr-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                      errors.firstName ? 'border-danger-500' : 'border-gray-300'
                    }`}
                  />
                  {errors.firstName && (
                    <p className="mt-2 text-sm text-danger-600">{te(errors.firstName.message)}</p>
                  )}
                </div>

                <div className="relative">
                  <div className="absolute top-0 left-0 pl-3 h-12 flex items-center pointer-events-none">
                    <User className="h-5 w-5 text-gray-400" />
                  </div>
                  <input
                    {...register('lastName')}
                    type="text"
                    placeholder={en ? 'Last name' : 'Nom'}
                    className={`block w-full pl-10 pr-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                      errors.lastName ? 'border-danger-500' : 'border-gray-300'
                    }`}
                  />
                  {errors.lastName && (
                    <p className="mt-2 text-sm text-danger-600">{te(errors.lastName.message)}</p>
                  )}
                </div>
              </div>

              <div className="relative">
                <div className="absolute top-0 left-0 pl-3 h-12 flex items-center pointer-events-none">
                  <Mail className="h-5 w-5 text-gray-400" />
                </div>
                <input
                  {...register('email')}
                  type="email"
                  placeholder={en ? 'Email address' : 'Adresse email'}
                  readOnly={isProfileCompletion}
                  className={`block w-full pl-10 pr-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                    errors.email ? 'border-danger-500' : 'border-gray-300'
                  }`}
                />
                {errors.email && (
                  <p className="mt-2 text-sm text-danger-600">{te(errors.email.message)}</p>
                )}
              </div>

              <SignupCountryPhoneFields
                register={register}
                errors={errors}
                setValue={setValue}
                watch={watch}
                focusRingClass="focus:ring-2 focus:ring-gray-900 focus:border-gray-900"
              />

              <div>
                <label htmlFor="driver-city" className="block text-sm font-medium text-gray-700 mb-1">
                  {en ? 'City' : 'Ville'}
                </label>
                <CityInput
                  value={watchCity}
                  onChange={handleCityChange}
                  country={watchCountry}
                  placeholder={en ? 'Search for your city' : 'Rechercher votre ville'}
                  error={te(errors.city?.message)}
                  required
                />
              </div>

              {!isProfileCompletion && (
                <>
                  <div className="relative">
                    <div className="absolute top-0 left-0 pl-3 h-12 flex items-center pointer-events-none">
                      <Lock className="h-5 w-5 text-gray-400" />
                    </div>
                    <input
                      {...register('password')}
                      type={showPassword ? 'text' : 'password'}
                      placeholder={en ? 'Password' : 'Mot de passe'}
                      className={`block w-full pl-10 pr-12 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                        errors.password ? 'border-danger-500' : 'border-gray-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute top-0 right-0 pr-3 h-12 flex items-center"
                    >
                      {showPassword ? (
                        <EyeOff className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                      ) : (
                        <Eye className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                      )}
                    </button>
                    {errors.password && (
                      <p className="mt-2 text-sm text-danger-600">{te(errors.password.message)}</p>
                    )}
                  </div>

                  {watchPassword && (
                    <PasswordStrengthIndicator 
                      password={watchPassword} 
                      className="bg-gray-50 p-4 rounded-lg"
                    />
                  )}

                  <div className="relative">
                    <div className="absolute top-0 left-0 pl-3 h-12 flex items-center pointer-events-none">
                      <Lock className="h-5 w-5 text-gray-400" />
                    </div>
                    <input
                      {...register('confirmPassword')}
                      type={showConfirmPassword ? 'text' : 'password'}
                      placeholder={en ? 'Confirm password' : 'Confirmer le mot de passe'}
                      className={`block w-full pl-10 pr-12 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                        errors.confirmPassword ? 'border-danger-500' : 'border-gray-300'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute top-0 right-0 pr-3 h-12 flex items-center"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                      ) : (
                        <Eye className="h-5 w-5 text-gray-400 hover:text-gray-600" />
                      )}
                    </button>
                    {errors.confirmPassword && (
                      <p className="mt-2 text-sm text-danger-600">{te(errors.confirmPassword.message)}</p>
                    )}
                  </div>
                </>
              )}

            {/* Directive légale pour les chauffeurs */}
            <div className="bg-warning-50 border border-warning-200 rounded-lg p-4">
              <h4 className="text-warning-900 font-semibold mb-2">
                {en ? 'Responsibilities of independent drivers' : 'Responsabilités et obligations des chauffeurs indépendants'}
              </h4>
              <p className="text-warning-900 text-sm mb-2">
                {en
                  ? 'Transport services are carried out entirely under the responsibility of independent drivers, who:'
                  : 'Les prestations de transport sont entièrement exécutées sous la responsabilité des chauffeurs indépendants, lesquels :'}
              </p>
              <ul className="list-disc pl-5 text-warning-900 text-sm space-y-1">
                <li>
                  {isParcelActivity(watchActivityType)
                    ? (en
                        ? 'must hold a valid driving licence (to be provided when completing your profile) and every legal authorisation required to carry parcels and goods for a fee (operating permit, vehicle and goods insurance, and so on) under the regulations of the countries concerned;'
                        : 'sont tenus de disposer d’un permis de conduire valide (à renseigner lors de la complétion du profil) et de toutes les autorisations légales nécessaires au transport de colis et de marchandises à titre onéreux (carte d’exploitation, assurance du véhicule et des marchandises, etc.) conformément à la réglementation des pays concernés ;')
                    : (en
                        ? 'must hold every legal authorisation required to transport passengers for a fee (licence, operating permit, insurance, and so on) under Tunisian regulations;'
                        : 'sont tenus de disposer de toutes les autorisations légales nécessaires à l’exercice du transport de personnes à titre onéreux (permis, carte d’exploitation, assurance, etc.) conformément à la réglementation tunisienne ;')}
                </li>
                <li>
                  {en
                    ? 'They alone are responsible for safety, vehicle compliance and the highway code.'
                    : 'Ils assument seuls les obligations liées à la sécurité, la conformité des véhicules et le respect du code de la route.'}
                </li>
                <li className="text-warning-900 font-semibold mb-2">
                {en
                  ? 'By using TuniDrive.net, users acknowledge that the platform does not operate the transport or the vehicles, and is not liable for incidents, delays, damage or offences related to the transport service.'
                  : 'En utilisant TuniDrive.net, les utilisateurs reconnaissent expressément que la plateforme n’assure ni le transport, ni l’exploitation de véhicules, et qu’elle ne peut être tenue responsable des incidents, retards, dommages ou infractions liés à la prestation de transport.'}
                </li>
              </ul>
            </div>

              {!isProfileCompletion && captcha.widget}

              <Button
                type="submit"
                loading={isSubmitting}
                disabled={!isValid || isSubmitting}
                className="w-full py-4 text-lg bg-black hover:bg-gray-800 focus:ring-gray-900"
              >
                {isSubmitting ? (en ? 'Creating account...' : 'Création du compte...') : (en ? 'Create my partner account' : 'Créer mon compte partenaire')}
              </Button>


              <p className="text-sm text-gray-500 text-center">
                {en ? 'By creating an account, you accept our ' : 'En créant votre compte, vous acceptez nos '}
                <a 
                  href="#" 
                  className="text-gray-900 hover:underline font-medium"
                  onClick={(e) => {
                    e.preventDefault();
                    window.open(href('/terms-of-service'), '_blank');
                  }}
                >
                  {en ? 'terms of use' : "conditions d'utilisation"}
                </a>{' '}
                {en ? 'and our ' : 'et notre '}
                <a 
                  href="#" 
                  className="text-gray-900 hover:underline font-medium"
                  onClick={(e) => {
                    e.preventDefault();
                    window.open(href('/privacy-policy'), '_blank');
                  }}
                >
                  {en ? 'privacy policy' : 'politique de confidentialité'}
                </a>.
              </p>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};