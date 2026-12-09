import React from 'react';
import { Mail, MessageCircle, Facebook, Instagram, Linkedin, Youtube } from 'lucide-react';
import { Link } from 'react-router-dom';
import { AppStoreBadges } from './AppStoreBadges';
import { LanguageSwitch, useLocale } from '../i18n/locale';

interface FooterProps {
  onPrivacyPolicyClick?: () => void;
  onTermsClick?: () => void;
}

const footerLinkClass =
  'focus-ring rounded-sm text-sm text-gray-600 hover:text-gray-950 hover:underline underline-offset-4 transition-colors';
const footerHeadingClass = 'text-sm font-semibold text-gray-950 mb-4';
const socialClass =
  'focus-ring flex h-10 w-10 items-center justify-center rounded-full text-gray-600 hover:bg-gray-200 hover:text-gray-950 transition-colors';

export const Footer: React.FC<FooterProps> = () => {
  const { locale, href } = useLocale();
  const en = locale === 'en';

  const columns: { title: string; links: { to: string; label: string }[] }[] = [
    {
      title: en ? 'Rides' : 'Courses',
      links: [
        { to: '/#reserver', label: en ? 'Book a ride' : 'Réserver une course' },
        { to: '/vtc-tunisie', label: en ? 'Private driver & airport transfer' : 'VTC Tunisie & transfert aéroport' },
        { to: '/transport-groupes-tunisie', label: en ? 'Group transport' : 'Transport de groupes' },
      ],
    },
    {
      title: en ? 'Parcels' : 'Colis',
      links: [
        { to: '/livraison-colis-tunisie', label: en ? 'Delivery in Tunisia' : 'Livraison en Tunisie' },
        { to: '/transport-colis-europe-tunisie', label: en ? 'Parcels Europe ↔ Tunisia' : 'Colis Europe ↔ Tunisie' },
      ],
    },
    {
      title: en ? 'Drive with us' : 'Travailler avec nous',
      links: [
        { to: '/signup', label: en ? 'Become a driver or carrier' : 'Devenir chauffeur ou transporteur' },
        { to: '/driver-login', label: en ? 'Driver login' : 'Espace chauffeur' },
        { to: '/client-signup', label: en ? 'Create a rider account' : 'Créer un compte client' },
      ],
    },
    {
      title: en ? 'Company' : 'Entreprise',
      links: [
        { to: '/a-propos', label: en ? 'About' : 'À propos' },
        { to: '/blog', label: 'Blog' },
        { to: '/terms-of-service', label: en ? 'Terms of use' : 'CGU' },
        { to: '/privacy-policy', label: en ? 'Privacy policy' : 'Politique de confidentialité' },
      ],
    },
  ];

  return (
    <footer className="border-t border-surface-border bg-surface-band text-gray-950">
      <div className="page-container pt-14 pb-8">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div className="max-w-sm">
            <img
              src="/tunidrive-wordmark-dark.png?v=2"
              alt="TuniDrive"
              width="720"
              height="130"
              className="h-8 w-auto mb-5"
            />
            <p className="text-sm text-gray-600 leading-relaxed mb-6">
              {en
                ? 'Mobility in Tunisia: private rides with professional drivers and parcel transport between Europe and Tunisia.'
                : 'Mobilité en Tunisie : courses VTC avec chauffeurs professionnels et transport de colis entre l’Europe et la Tunisie.'}
            </p>
            <AppStoreBadges />
          </div>

          <div className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4">
            {columns.map((column) => (
              <nav key={column.title} aria-label={column.title}>
                <p className={footerHeadingClass}>{column.title}</p>
                <ul className="space-y-3">
                  {column.links.map((link) => (
                    <li key={link.to}>
                      <Link to={href(link.to)} className={footerLinkClass}>
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-gray-300 pt-6 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <a
              href="https://wa.me/21628528477"
              target="_blank"
              rel="noopener noreferrer"
              className={`${footerLinkClass} inline-flex items-center gap-2`}
            >
              <MessageCircle size={16} aria-hidden="true" />
              WhatsApp
            </a>
            <a href="mailto:support@tunidrive.net" className={`${footerLinkClass} inline-flex items-center gap-2`}>
              <Mail size={16} aria-hidden="true" />
              support@tunidrive.net
            </a>
          </div>

          <div className="flex items-center gap-1">
            <a href="https://www.facebook.com/profile.php?id=61581866699494" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="Facebook">
              <Facebook size={20} />
            </a>
            <a href="https://www.instagram.com/tunidrive_tunisia/" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="Instagram">
              <Instagram size={20} />
            </a>
            <a href="https://www.linkedin.com/company/tunidrive" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="LinkedIn">
              <Linkedin size={20} />
            </a>
            <a href="https://www.tiktok.com/@tunidrive_tunisia" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="TikTok">
              <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M19.59 6.69a4.83 4.83 0 01-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 01-5.2 1.74 2.89 2.89 0 012.31-4.64 2.93 2.93 0 01.88.13V9.4a6.84 6.84 0 00-1-.05A6.33 6.33 0 005 20.1a6.34 6.34 0 0010.86-4.43v-7a8.16 8.16 0 004.77 1.52v-3.4a4.85 4.85 0 01-1-.1z" />
              </svg>
            </a>
            <a href="https://www.youtube.com/@TuniDrive" target="_blank" rel="noopener noreferrer" className={socialClass} aria-label="YouTube">
              <Youtube size={20} />
            </a>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-gray-600">
            © {new Date().getFullYear()} TuniDrive. {en ? 'All rights reserved.' : 'Tous droits réservés.'}
          </p>
          <LanguageSwitch tone="light" />
        </div>
      </div>
    </footer>
  );
};
