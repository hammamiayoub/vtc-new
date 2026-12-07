import React, { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Vérification anti-robot Cloudflare Turnstile pour les formulaires d'authentification.
 *
 * La vérification est faite côté serveur par Supabase Auth (Authentication > Attack Protection) : le jeton
 * obtenu ici se transmet via `options: { captchaToken }`. Sans VITE_TURNSTILE_SITE_KEY, rien ne s'affiche et
 * aucun jeton n'est envoyé (comportement historique).
 *
 * Un jeton ne sert qu'une fois : appeler reset() après chaque tentative (réussie ou non).
 */
const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() || undefined;
const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
      language?: string;
    },
  ) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (!scriptPromise) {
    scriptPromise = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SCRIPT_SRC;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        scriptPromise = null; // permet un nouvel essai
        reject(new Error('turnstile script failed to load'));
      };
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

const TurnstileWidget: React.FC<{ onToken: (token: string | undefined) => void }> = ({ onToken }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let widgetId: string | undefined;
    let cancelled = false;
    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !containerRef.current || !window.turnstile || !SITE_KEY) return;
        widgetId = window.turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          callback: (token) => onToken(token),
          'expired-callback': () => onToken(undefined),
          'error-callback': () => onToken(undefined),
          language: document.documentElement.lang?.startsWith('en') ? 'en' : 'fr',
        });
      })
      .catch(() => onToken(undefined));
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [onToken]);

  return <div ref={containerRef} className="flex justify-center" />;
};

export const CAPTCHA_REQUIRED_MESSAGE = 'Veuillez valider la vérification anti-robot avant de continuer.';

/**
 * - `widget` : à placer dans le formulaire (null si Turnstile n'est pas configuré) ;
 * - `token` : jeton à passer à Supabase (`captchaToken`) ;
 * - `missing` : vrai quand Turnstile est configuré mais pas encore validé ;
 * - `reset()` : à appeler après chaque tentative pour obtenir un nouveau jeton.
 */
export function useTurnstile() {
  const [token, setToken] = useState<string | undefined>();
  const [widgetKey, setWidgetKey] = useState(0);
  const enabled = SITE_KEY !== undefined;

  const reset = useCallback(() => {
    setToken(undefined);
    setWidgetKey((k) => k + 1);
  }, []);

  const widget = enabled ? <TurnstileWidget key={widgetKey} onToken={setToken} /> : null;
  return { enabled, token, missing: enabled && !token, reset, widget };
}
