import React, { Suspense, lazy, useState, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, useNavigate } from 'react-router-dom';
import { Header } from './components/Header';
import { HomePage } from './components/HomePage';
import { PageLoader } from './components/ui/PageLoader';
import { ScrollToTop } from './components/ScrollToTop';
import { TikTokPageViews } from './components/TikTokPageViews';
import { supabase } from './lib/supabase';
import { initAnalytics } from './utils/analytics';
import { updateSEO } from './utils/seo';
import { getCookieConsent, type CookieConsentChoice } from './utils/cookieConsent';
import { CookieConsentBanner } from './components/CookieConsentBanner';
import {
  isPublicPath,
  isProtectedPath,
  resolveUserRole,
} from './utils/resolveUserRole';
import { LanguageSwitch, LocaleProvider, localizePath, splitLocalePath, useLocale } from './i18n/locale';
import { EmailConfirmedNotice } from './components/EmailConfirmedNotice';
import { readSignupCallback } from './utils/signupCallback';
import { consumeAppSignInLink } from './utils/appSignIn';
import { clearPendingQuote } from './utils/pendingQuote';

const DriverSignup = lazy(() =>
  import('./components/DriverSignup').then((m) => ({ default: m.DriverSignup }))
);
const ClientSignup = lazy(() =>
  import('./components/ClientSignup').then((m) => ({ default: m.ClientSignup }))
);
const LoginScreen = lazy(() =>
  import('./components/LoginScreen').then((m) => ({ default: m.LoginScreen }))
);
const DriverDashboard = lazy(() =>
  import('./components/DriverDashboard').then((m) => ({ default: m.DriverDashboard }))
);
const ClientDashboard = lazy(() =>
  import('./components/ClientDashboard').then((m) => ({ default: m.ClientDashboard }))
);
const AdminLogin = lazy(() =>
  import('./components/AdminLogin').then((m) => ({ default: m.AdminLogin }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const PrivacyPolicy = lazy(() =>
  import('./components/PrivacyPolicy').then((m) => ({ default: m.PrivacyPolicy }))
);
const TermsOfService = lazy(() =>
  import('./components/TermsOfService').then((m) => ({ default: m.TermsOfService }))
);
const ResetPasswordPage = lazy(() =>
  import('./components/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }))
);
const ParcelTransportPage = lazy(() =>
  import('./components/ParcelTransportPage').then((m) => ({ default: m.ParcelTransportPage }))
);
const LocalParcelPage = lazy(() =>
  import('./components/LocalParcelPage').then((m) => ({ default: m.LocalParcelPage }))
);
const GroupTravelPage = lazy(() =>
  import('./components/GroupTravelPage').then((m) => ({ default: m.GroupTravelPage }))
);
const BlogPage = lazy(() =>
  import('./components/BlogPage').then((m) => ({ default: m.BlogPage }))
);
const VtcTunisiePage = lazy(() =>
  import('./components/VtcTunisiePage').then((m) => ({ default: m.VtcTunisiePage }))
);
const AboutPage = lazy(() =>
  import('./components/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const PrivacyPolicyPage = lazy(() =>
  import('./components/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage }))
);
const DeleteAccountPage = lazy(() =>
  import('./components/DeleteAccountPage').then((m) => ({ default: m.DeleteAccountPage }))
);
const TermsOfServicePage = lazy(() =>
  import('./components/TermsOfServicePage').then((m) => ({ default: m.TermsOfServicePage }))
);
const ChatWidget = lazy(() =>
  import('./components/ChatWidget').then((m) => ({ default: m.ChatWidget }))
);

type View =
  | 'home'
  | 'signup'
  | 'login'
  | 'dashboard'
  | 'admin'
  | 'admin-dashboard'
  | 'client-signup'
  | 'login-selection'
  | 'driver-login'
  | 'client-login'
  | 'client-dashboard'
  | 'privacy-policy'
  | 'terms-of-service'
  | 'reset-password'
  | 'parcel-transport'
  | 'parcel-local'
  | 'group-travel'
  | 'blog'
  | 'vtc-tunisie'
  | 'about';

function pathToView(path: string): { view: View; seoKey: string } {
  switch (path) {
    case '/':
      return { view: 'home', seoKey: 'home' };
    case '/signup':
      return { view: 'signup', seoKey: 'signup' };
    case '/client-signup':
      return { view: 'client-signup', seoKey: 'client-signup' };
    case '/login':
      return { view: 'login-selection', seoKey: 'home' };
    case '/driver-login':
      return { view: 'driver-login', seoKey: 'driver-login' };
    case '/client-login':
      return { view: 'client-login', seoKey: 'client-login' };
    case '/dashboard':
      return { view: 'dashboard', seoKey: 'home' };
    case '/client-dashboard':
      return { view: 'client-dashboard', seoKey: 'client-dashboard' };
    case '/admin':
      return { view: 'admin', seoKey: 'home' };
    case '/admin-dashboard':
      return { view: 'admin-dashboard', seoKey: 'home' };
    case '/transport-colis-europe-tunisie':
      return { view: 'parcel-transport', seoKey: 'parcel-transport' };
    case '/livraison-colis-tunisie':
      return { view: 'parcel-local', seoKey: 'parcel-local' };
    case '/transport-groupes-tunisie':
      return { view: 'group-travel', seoKey: 'group-travel' };
    case '/vtc-tunisie':
      return { view: 'vtc-tunisie', seoKey: 'vtc-tunisie' };
    case '/blog':
      return { view: 'blog', seoKey: 'blog' };
    case '/a-propos':
      return { view: 'about', seoKey: 'about' };
    case '/privacy-policy':
      return { view: 'privacy-policy', seoKey: 'privacy-policy' };
    case '/terms-of-service':
      return { view: 'terms-of-service', seoKey: 'terms-of-service' };
    case '/reset-password':
      return { view: 'reset-password', seoKey: 'home' };
    default:
      if (path.startsWith('/blog/')) {
        return { view: 'blog', seoKey: 'blog' };
      }
      return { view: 'home', seoKey: 'home' };
  }
}

function RouteFallback() {
  return <PageLoader />;
}

function AppContent({ cookieConsent }: { cookieConsent: CookieConsentChoice | null }) {
  const [currentView, setCurrentView] = useState<View>('home');
  const [signupCallback, setSignupCallback] = useState(readSignupCallback);
  const [authReady, setAuthReady] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const navigate = useNavigate();
  const { locale, logicalPath, href } = useLocale();

  useEffect(() => {
    const { view, seoKey } = pathToView(logicalPath);
    setCurrentView(view);
    updateSEO(seoKey, locale, logicalPath === '/__unknown__' ? '/' : logicalPath);

    if (logicalPath !== '/' && view === 'home' && !logicalPath.startsWith('/blog/')) {
      navigate(href('/'), { replace: true });
    }
  }, [logicalPath, locale, navigate, href]);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const hash = window.location.hash;
    const path = window.location.pathname;
    const { locale: pathLocale, logicalPath: authPath } = splitLocalePath(path);
    const go = (logical: string) => navigate(localizePath(logical, pathLocale), { replace: true });

    if (hash.includes('type=recovery') || urlParams.get('type') === 'recovery') {
      setCurrentView('reset-password');
      setAuthReady(true);
      return;
    }

    let cancelled = false;

    const bootstrapAuth = async () => {
      try {
        // Lien de connexion ouvert depuis l'application mobile : session créée avant tout contrôle.
        await consumeAppSignInLink();

        const { data: { session }, error } = await supabase.auth.getSession();

        if (cancelled) return;

        if (error) {
          console.error('Erreur session:', error.message);
        }

        if (signupCallback) {
          const userType = session?.user?.user_metadata?.user_type;
          if (
            (userType === 'driver' || userType === 'client') &&
            signupCallback.audience !== userType
          ) {
            setSignupCallback({ ...signupCallback, audience: userType });
          }
          const url = new URL(window.location.href);
          url.hash = '';
          url.searchParams.delete('code');
          url.searchParams.delete('account');
          if (url.searchParams.get('type') === 'signup' || url.searchParams.get('type') === 'email') {
            url.searchParams.delete('type');
          }
          const nextSearch = url.searchParams.toString();
          window.history.replaceState({}, '', `${url.pathname}${nextSearch ? `?${nextSearch}` : ''}`);
        }

        if (error) {
          setAuthReady(true);
          return;
        }

        const onPublicPage = isPublicPath(authPath);

        if (!session?.user) {
          if (isProtectedPath(authPath)) {
            if (authPath.startsWith('/admin')) navigate('/admin', { replace: true });
            else if (authPath.includes('client')) go('/client-login');
            else go('/driver-login');
          }
          setAuthReady(true);
          return;
        }

        const role = await resolveUserRole(session.user.id);
        if (cancelled) return;

        if (authPath === '/admin-dashboard') {
          if (role !== 'admin') {
            navigate('/admin', { replace: true });
          } else {
            setCurrentView('admin-dashboard');
          }
        } else if (!onPublicPage && role) {
          if (role === 'admin') setCurrentView('admin-dashboard');
          else if (role === 'driver') setCurrentView('dashboard');
          else if (role === 'client') setCurrentView('client-dashboard');
        } else if (!role && authPath !== '/signup' && authPath !== '/client-signup') {
          await supabase.auth.signOut();
        }

        setAuthReady(true);
      } catch (error) {
        console.error('Erreur bootstrap auth:', error);
        setAuthReady(true);
      }
    };

    bootstrapAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      // Les écrans de connexion gèrent la redirection après SIGNED_IN
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [navigate]);

  useEffect(() => {
    if (cookieConsent === null) return;

    const delayMs = 1500;
    const timer = window.setTimeout(() => setShowChat(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [cookieConsent]);

  const handleLogout = async () => {
    try {
      setCurrentView('home');
      // Le devis en attente ne doit pas être repris par un autre compte sur le même appareil.
      clearPendingQuote();
      await supabase.auth.signOut();
      navigate(href('/'), { replace: true });
    } catch (error) {
      console.error('Erreur déconnexion:', error);
      window.location.href = href('/');
    }
  };

  if (!authReady && isProtectedPath(logicalPath)) {
    return (
      <PageLoader
        fullScreen
        label={locale === 'en' ? 'Opening your account…' : 'Préparation de votre espace…'}
      />
    );
  }

  const renderContent = () => {
    switch (currentView) {
      case 'signup':
        return <DriverSignup onBack={() => navigate(href('/'))} />;
      case 'client-signup':
        return <ClientSignup onBack={() => navigate(href('/'))} />;
      case 'login':
      case 'login-selection':
      case 'client-login':
      case 'driver-login':
        return (
          <LoginScreen
            role={currentView === 'driver-login' ? 'driver' : 'client'}
            onRoleChange={(role) =>
              navigate(href(role === 'driver' ? '/driver-login' : '/client-login'), { replace: true })
            }
            onSignup={(role) => navigate(href(role === 'driver' ? '/signup' : '/client-signup'))}
            onCompleteProfile={(role) =>
              navigate(`${href(role === 'driver' ? '/signup' : '/client-signup')}?complete=1`)
            }
            onLoginSuccess={(role) => {
              if (role === 'driver') navigate('/dashboard');
              else navigate(href('/client-dashboard'));
            }}
          />
        );
      case 'dashboard':
        return <DriverDashboard onLogout={handleLogout} />;
      case 'client-dashboard':
        return <ClientDashboard onLogout={handleLogout} />;
      case 'admin':
        return (
          <AdminLogin
            onBack={() => navigate('/')}
            onLoginSuccess={() => {
              navigate('/admin-dashboard');
            }}
          />
        );
      case 'admin-dashboard':
        return <AdminDashboard onLogout={handleLogout} />;
      case 'privacy-policy':
        return <PrivacyPolicy onBack={() => navigate(href('/'))} />;
      case 'terms-of-service':
        return <TermsOfService onBack={() => navigate(href('/'))} />;
      case 'reset-password':
        return (
          <ResetPasswordPage onBack={() => navigate(href('/'))} onSuccess={() => navigate(href('/'))} />
        );
      case 'parcel-transport':
        return <ParcelTransportPage />;
      case 'parcel-local':
        return <LocalParcelPage />;
      case 'group-travel':
        return <GroupTravelPage />;
      case 'vtc-tunisie':
        return <VtcTunisiePage onClientLogin={() => navigate(href('/client-login'))} />;
      case 'blog':
        return <BlogPage />;
      case 'about':
        return (
          <AboutPage
            onClientLogin={() => navigate(href('/client-login'))}
            onClientSignup={() => navigate(href('/client-signup'))}
          />
        );
      default:
        return (
          <HomePage
            onGetStarted={() => navigate(href('/signup'))}
            onClientLogin={() => navigate(href('/client-login'))}
            onClientSignup={() => navigate(href('/client-signup'))}
            onDriverLogin={() => navigate(href('/driver-login'))}
          />
        );
    }
  };

  // Les trois adresses de connexion partagent un même écran : le garder monté d'un onglet à
  // l'autre conserve l'email déjà saisi et évite de rejouer l'animation d'entrée.
  const isLoginPath =
    logicalPath === '/login' || logicalPath === '/client-login' || logicalPath === '/driver-login';

  const showHeader =
    !signupCallback &&
    (currentView === 'home' ||
    currentView === 'admin' ||
    currentView === 'parcel-transport' ||
    currentView === 'parcel-local' ||
    currentView === 'group-travel' ||
    currentView === 'vtc-tunisie' ||
    currentView === 'blog' ||
    currentView === 'about');

  const showLanguageOnAuth =
    signupCallback !== null ||
    currentView === 'signup' ||
    currentView === 'client-signup' ||
    currentView === 'login' ||
    currentView === 'login-selection' ||
    currentView === 'driver-login' ||
    currentView === 'client-login' ||
    currentView === 'reset-password';

  return (
    <div className="min-h-screen bg-gray-50">
      {showLanguageOnAuth && (
        <div className="fixed top-4 right-4 z-50">
          <LanguageSwitch tone="light" />
        </div>
      )}
      {showHeader && <Header currentView={currentView} />}
      <Suspense fallback={<RouteFallback />}>
        {signupCallback ? (
          <EmailConfirmedNotice
            status={signupCallback.status}
            onLogin={() => {
              const audience = signupCallback.audience;
              setSignupCallback(null);
              navigate(href(audience === 'driver' ? '/driver-login' : '/client-login'));
            }}
            onSignup={() => {
              const audience = signupCallback.audience;
              setSignupCallback(null);
              navigate(href(audience === 'driver' ? '/signup' : '/client-signup'));
            }}
            onOpenAccount={() => {
              const audience = signupCallback.audience;
              setSignupCallback(null);
              navigate(audience === 'driver' ? '/dashboard' : href('/client-dashboard'));
            }}
          />
        ) : (
          <div key={isLoginPath ? 'login' : logicalPath} className="page-enter">
            {renderContent()}
          </div>
        )}
      </Suspense>
      {showChat && !signupCallback && currentView !== 'admin' && currentView !== 'admin-dashboard' && (
        <Suspense fallback={null}>
          <ChatWidget loggedIn={currentView === 'dashboard' || currentView === 'client-dashboard'} />
        </Suspense>
      )}
    </div>
  );
}

function App() {
  const [cookieConsent, setCookieConsent] = useState<CookieConsentChoice | null>(() =>
    getCookieConsent(),
  );

  useEffect(() => {
    if (cookieConsent === 'accepted') {
      window.loadThirdPartyScripts?.();
      initAnalytics();
    }
  }, [cookieConsent]);

  return (
    <Router>
      <LocaleProvider>
      <ScrollToTop />
      <TikTokPageViews />
      {cookieConsent === null && (
        <CookieConsentBanner onConsentChange={setCookieConsent} />
      )}
      <Routes>
        <Route
          path="/privacy-policy"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <PrivacyPolicyPage />
            </Suspense>
          }
        />
        <Route
          path="/en/privacy-policy"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <PrivacyPolicyPage />
            </Suspense>
          }
        />
        <Route
          path="/terms-of-service"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <TermsOfServicePage />
            </Suspense>
          }
        />
        <Route
          path="/en/terms-of-service"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <TermsOfServicePage />
            </Suspense>
          }
        />
        <Route
          path="/delete-account"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <DeleteAccountPage />
            </Suspense>
          }
        />
        <Route
          path="/en/delete-account"
          element={
            <Suspense fallback={<PageLoader fullScreen />}>
              <DeleteAccountPage />
            </Suspense>
          }
        />
        <Route path="/*" element={<AppContent cookieConsent={cookieConsent} />} />
      </Routes>
      </LocaleProvider>
    </Router>
  );
}

export default App;
