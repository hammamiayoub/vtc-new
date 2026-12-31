import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Car,
  CheckCircle,
  MapPin,
  Plane,
  Users,
  Shield,
  Clock,
} from 'lucide-react';
import { Button } from './ui/Button';
import { Footer } from './Footer';
import {
  vtcAirportTransfers,
  vtcSeoFaqItems,
  vtcServiceHighlights,
} from '../data/vtcSeoFaq';
import {
  vtcAirportTransfersEn,
  vtcSeoFaqItemsEn,
  vtcServiceHighlightsEn,
} from '../data/vtcSeoFaq.en';
import { useLocale } from '../i18n/locale';
import { RevealSection } from './ui/RevealSection';

interface VtcTunisiePageProps {
  onClientLogin: () => void;
}

export const VtcTunisiePage: React.FC<VtcTunisiePageProps> = ({ onClientLogin }) => {
  const { locale, href } = useLocale();
  const en = locale === 'en';
  const highlights = en ? vtcServiceHighlightsEn : vtcServiceHighlights;
  const airports = en ? vtcAirportTransfersEn : vtcAirportTransfers;
  const faq = en ? vtcSeoFaqItemsEn : vtcSeoFaqItems;

  return (
    <div className="min-h-screen bg-white">
      {/* Hero SEO */}
      <section className="bg-surface-band border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 md:py-20">
          <div className="max-w-4xl">
            <p className="text-sm font-medium text-gray-500 mb-3">
              {en ? 'Tunisia · Private driver' : 'VTC Tunisie · Chauffeur privé'}
            </p>
            <h1 className="text-display-md sm:text-display-lg font-semibold text-gray-950 mb-6 tracking-tight leading-[1.05]">
              {en
                ? 'Private driver in Tunisia — book online'
                : 'VTC Tunisie — Réservez votre chauffeur privé en ligne'}
            </h1>
            <p className="text-xl text-gray-600 mb-4 leading-relaxed">
              {en ? (
                <>
                  TuniDrive is the platform to <strong>book a private driver</strong>, a{' '}
                  <strong>taxi</strong> or <strong>group transport</strong> anywhere in Tunisia:
                  city trips, intercity rides, airport transfers and group travel.
                </>
              ) : (
                <>
                  TuniDrive est la plateforme pour <strong>réserver un chauffeur privé</strong>, un{' '}
                  <strong>taxi VTC</strong> ou un <strong>transport collectif</strong> partout en Tunisie :
                  trajets urbains, inter-villes, transferts aéroport et déplacements en groupe.
                </>
              )}
            </p>
            <p className="text-base text-gray-500 mb-8">
              {en
                ? 'Price shown before you confirm · Verified partner drivers · Web and mobile booking'
                : 'Prix transparent affiché avant confirmation · Chauffeurs partenaires vérifiés · Réservation web et application mobile'}
            </p>
            <div className="flex flex-col sm:flex-row gap-4">
              <Button
                size="lg"
                onClick={onClientLogin}
                className="h-12 px-7 text-base bg-gray-950 hover:bg-gray-800 text-white rounded-full font-medium inline-flex items-center justify-center gap-2"
              >
                {en ? 'Book a driver' : 'Réserver un chauffeur'}
                <ArrowRight size={20} />
              </Button>
              <Link
                to={href('/signup')}
                className="h-12 px-7 text-base bg-white border border-gray-300 text-gray-950 hover:bg-gray-50 rounded-full font-medium inline-flex items-center justify-center gap-2 text-center"
              >
                {en ? 'Become a driver' : 'Devenir chauffeur VTC'}
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Services ciblés SEO */}
      <RevealSection className="py-16 md:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl md:text-4xl font-semibold text-gray-900 mb-4 text-center">
            {en ? 'Private driver services in Tunisia' : 'Nos services VTC en Tunisie'}
          </h2>
          <p className="text-lg text-gray-600 text-center max-w-3xl mx-auto mb-12">
            {en ? (
              <>
                Whether you need a <strong>private driver in Tunisia</strong>, an{' '}
                <strong>airport transfer</strong> or <strong>group transport</strong>, TuniDrive
                connects you with professional drivers.
              </>
            ) : (
              <>
                Que vous cherchiez un <strong>chauffeur privé Tunisie</strong>, un{' '}
                <strong>transfert aéroport</strong> ou un <strong>transport collectif</strong>,
                TuniDrive vous met en relation avec des chauffeurs professionnels.
              </>
            )}
          </p>
          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            {highlights.map((item) => (
              <article
                key={item.title}
                className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm hover:shadow-md transition-shadow"
              >
                <h3 className="text-lg font-semibold text-gray-900 mb-2">{item.title}</h3>
                <p className="text-sm text-gray-600 leading-relaxed">{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </RevealSection>

      {/* Transfert aéroport */}
      <RevealSection id="transfert-aeroport-tunisie" className="py-16 md:py-20 bg-surface-band border-y border-gray-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 justify-center mb-4">
            <Plane className="text-gray-700" size={28} />
            <h2 className="text-3xl md:text-4xl font-semibold text-gray-900 text-center">
              {en ? 'Airport transfer in Tunisia' : 'Transfert aéroport Tunisie'}
            </h2>
          </div>
          <p className="text-lg text-gray-600 text-center max-w-3xl mx-auto mb-12">
            {en ? (
              <>
                Book your <strong>Tunisia airport transfer</strong> in advance: name-board welcome,
                flight monitoring and a direct ride to your destination.
              </>
            ) : (
              <>
                Réservez votre <strong>transfert aéroport Tunisie</strong> à l&apos;avance : accueil
                avec pancarte, suivi de vol et trajet direct vers votre destination.
              </>
            )}
          </p>
          <div className="grid md:grid-cols-2 gap-6 max-w-5xl mx-auto">
            {airports.map((airport) => (
              <article
                key={airport.name}
                className="bg-white rounded-xl border border-gray-200 p-6"
              >
                <h3 className="text-lg font-semibold text-gray-900 mb-2">{airport.name}</h3>
                <p className="text-sm text-gray-600">{airport.description}</p>
              </article>
            ))}
          </div>
          <div className="text-center mt-10">
            <Button
              size="lg"
              onClick={onClientLogin}
              className="bg-black hover:bg-gray-800 text-white inline-flex items-center gap-2"
            >
              {en ? 'Book my airport transfer' : 'Réserver mon transfert aéroport'}
              <ArrowRight size={18} />
            </Button>
          </div>
        </div>
      </RevealSection>

      {/* Transport collectif + confiance */}
      <RevealSection className="py-16 md:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid lg:grid-cols-2 gap-12 items-start">
            <div>
              <div className="flex items-center gap-2 mb-4">
                <Users className="text-gray-700" size={24} />
                <h2 className="text-3xl font-semibold text-gray-900">
                  {en ? 'Group transport in Tunisia' : 'Transport collectif Tunisie'}
                </h2>
              </div>
              <p className="text-gray-600 mb-6 leading-relaxed">
                {en ? (
                  <>
                    For group outings, seminars, weddings or sightseeing, book a <strong>van</strong>{' '}
                    (up to 8 people), a <strong>minibus</strong> or a <strong>bus</strong> (up to 50
                    passengers). One driver, with a fare based on your distance.
                  </>
                ) : (
                  <>
                    Pour vos sorties en groupe, séminaires, mariages ou circuits touristiques,
                    réservez un <strong>van</strong> (jusqu&apos;à 8 personnes), un{' '}
                    <strong>minibus</strong> ou un <strong>bus</strong> (jusqu&apos;à 50 passagers).
                    Idéal pour le <strong>transport collectif</strong> en Tunisie avec un seul
                    chauffeur et un tarif adapté à votre distance.
                  </>
                )}
              </p>
              <ul className="space-y-3 text-sm text-gray-700">
                {(en
                  ? [
                      'Van and minibus for families and small groups',
                      'Bus for events and long distances',
                      'Fare based on distance and vehicle',
                      'Book online on the website or the TuniDrive app',
                    ]
                  : [
                      'Van et minibus pour familles et petits groupes',
                      'Bus pour événements et longues distances',
                      'Tarif calculé selon la distance et le véhicule',
                      "Réservation en ligne sur le site ou l'app TuniDrive",
                    ]
                ).map((line) => (
                  <li key={line} className="flex items-start gap-2">
                    <CheckCircle size={16} className="text-success-500 mt-0.5 flex-shrink-0" />
                    {line}
                  </li>
                ))}
              </ul>
            </div>
            <div className="bg-gray-50 rounded-2xl p-8 border border-gray-200">
              <h2 className="text-2xl font-semibold text-gray-900 mb-6">
                {en ? 'Why book on TuniDrive?' : 'Pourquoi réserver sur TuniDrive ?'}
              </h2>
              <div className="space-y-5">
                {(en
                  ? [
                      { icon: Shield, title: 'Verified drivers', text: 'Partners registered and checked by TuniDrive.' },
                      { icon: Clock, title: 'Fast booking', text: 'Book a taxi or a private driver in a few minutes.' },
                      { icon: MapPin, title: 'All of Tunisia', text: 'Major cities, the coast, the south and intercity trips.' },
                      { icon: Car, title: 'Fare shown in advance', text: 'A clear fare grid, with no surprise.' },
                    ]
                  : [
                      { icon: Shield, title: 'Chauffeurs vérifiés', text: 'Partenaires inscrits et contrôlés par TuniDrive.' },
                      { icon: Clock, title: 'Réservation rapide', text: 'Réservez un taxi ou un VTC en quelques minutes.' },
                      { icon: MapPin, title: 'Toute la Tunisie', text: 'Grandes villes, côtes, sud tunisien et trajets inter-villes.' },
                      { icon: Car, title: "Tarif affiché à l'avance", text: 'Grille tarifaire claire, sans mauvaise surprise.' },
                    ]
                ).map(({ icon: Icon, title, text }) => (
                  <div key={title} className="flex gap-4">
                    <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center border border-gray-200 flex-shrink-0">
                      <Icon size={20} className="text-gray-700" />
                    </div>
                    <div>
                      <h3 className="font-semibold text-gray-900">{title}</h3>
                      <p className="text-sm text-gray-600">{text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </RevealSection>

      {/* FAQ visible (rich snippets) */}
      <RevealSection id="faq-vtc" className="py-16 md:py-20 bg-surface-band border-t border-gray-100">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="text-3xl font-semibold text-gray-900 mb-8 text-center">
            {en ? 'Frequently asked questions — private driver' : 'Questions fréquentes — VTC & chauffeur privé'}
          </h2>
          <div className="space-y-4">
            {faq.map((item) => (
              <details
                key={item.question}
                className="bg-white rounded-xl border border-gray-200 p-5 group open:shadow-sm"
              >
                <summary className="font-semibold text-gray-900 cursor-pointer list-none flex justify-between gap-4">
                  {item.question}
                  <span className="text-gray-400 group-open:rotate-45 transition-transform text-xl leading-none">
                    +
                  </span>
                </summary>
                <p className="mt-3 text-sm text-gray-600 leading-relaxed whitespace-pre-line">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </RevealSection>

      {/* CTA */}
      <RevealSection className="py-16 bg-black text-white">
        <div className="max-w-3xl mx-auto px-4 text-center">
          <h2 className="text-3xl font-semibold mb-4">
            {en ? 'Book your private driver now' : 'Réservez votre VTC ou votre chauffeur privé maintenant'}
          </h2>
          <p className="text-gray-300 mb-8">
            {en ? 'Free signup · Available on ' : 'Inscription gratuite · Disponible sur '}
            <Link to={href('/')} className="underline hover:text-white">
              tunidrive.net
            </Link>{' '}
            {en ? 'and on the iOS & Android app' : "et sur l'application mobile iOS & Android"}
          </p>
          <Button
            size="lg"
            onClick={onClientLogin}
            className="bg-white text-gray-900 hover:bg-gray-100 text-lg px-8 py-4"
          >
            {en ? 'Start my booking' : 'Commencer ma réservation'}
          </Button>
        </div>
      </RevealSection>

      <Footer />
    </div>
  );
};
