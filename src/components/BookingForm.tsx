import React, { useState, useEffect } from 'react';
import { authBearer } from '../utils/edgeAuth';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { 
  MapPin, 
  Clock, 
  Car, 
  MessageSquare,
  CheckCircle,
  User,
  Loader2,
  AlertCircle,
  Target,
  Route,
  LocateFixed,
  ChevronDown,
} from 'lucide-react';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { cn } from '../utils/cn';
import { BookingSteps } from './ui/BookingSteps';
import { resolveCurrentPickup } from '../utils/currentPickup';
import { toLocalDateTimeInputValue } from '../utils/dateTimeInput';
import { bookingSchema } from '../utils/validation';
import { BookingFormData, Driver } from '../types';
import { supabase } from '../lib/supabase';
import AddressAutocomplete from './AddressAutocomplete';
import { normalizeAddress, areAddressesSimilar } from '../utils/addressNormalization';
import { 
  calculateDistance, 
  calculateDrivingDistance,
  calculatePriceWithSurcharges,
  getVehicleMultiplier,
  getBillableOneWayDistanceKm,
  getProgressivePriceBreakdown,
  getMinNonTaxiOneWayDistanceKm,
  getCityCoordinates,
  Coordinates,
  PriceSurcharges
} from '../utils/geolocation';
import { pushNotificationService } from '../utils/pushNotifications';
import { analytics, trackTikTok } from '../utils/analytics';
import { computeLongRangeApproachSurchargeTnd } from '../utils/ridePricing';
import { searchRadiusKmForVehicleType } from '../utils/driverSearchDistance';
import { MAX_DRIVERS_TO_SHOW } from '../utils/booking/bookingSearchConstants';
import { enrichDriversWithMetadata } from '../utils/booking/enrichDriverSearchResults';
import { fetchRefusedDriverIds } from '../utils/booking/fetchRefusedDriverIds';
import { mapSearchEntryToDriver } from '../utils/booking/mapSearchDriverToClient';
import { DriverSearchFetchError, searchDriversForBooking } from '../utils/booking/searchDriversForBooking';
import { DriverSearchResultCard } from './DriverSearchResultCard';
import { formatVehicleType } from '../utils/vehicles';
import type { PendingQuote } from '../utils/pendingQuote';
import { useLocale } from '../i18n/locale';
import { translateSignupMessage } from '../i18n/signupErrors';
import { usePricingGridVersion } from '../utils/pricingConfig';

/** TND avec la virgule en français (comme le widget d'accueil). */
function formatTnd(amount: number, en: boolean, decimals = 2): string {
  const value = amount.toFixed(decimals);
  return `${en ? value : value.replace('.', ',')} TND`;
}

function formatKm(km: number, en: boolean, decimals = 1): string {
  const value = km.toFixed(decimals);
  return `${en ? value : value.replace('.', ',')} km`;
}

/** Ligne du détail du tarif : libellé à gauche, montant aligné à droite. */
const DetailRow: React.FC<{
  label: React.ReactNode;
  hint?: React.ReactNode;
  value: React.ReactNode;
  strong?: boolean;
}> = ({ label, hint, value, strong }) => (
  <div className={cn('flex items-baseline justify-between gap-4 py-1.5 text-sm', strong ? 'font-semibold text-gray-900' : 'text-gray-600')}>
    <span className="min-w-0">
      {label}
      {hint && <span className="block text-xs font-normal text-gray-400">{hint}</span>}
    </span>
    <span className="whitespace-nowrap tabular-nums text-gray-900">{value}</span>
  </div>
);

interface BookingFormProps {
  clientId: string;
  onBookingSuccess: (bookingId: string) => void;
  initialQuote?: PendingQuote | null;
}

export const BookingForm: React.FC<BookingFormProps> = ({
  clientId,
  onBookingSuccess,
  initialQuote = null,
}) => {
  const pricingGridVersion = usePricingGridVersion(); // recalcule le prix quand la grille de la base change
  /** Distance aller minimale (hors taxi) de la grille active ; relue à chaque rendu. */
  const SHORT_TRIP_NON_TAXI_WARNING_KM = getMinNonTaxiOneWayDistanceKm();
  const { locale } = useLocale();
  const en = locale === 'en';
  const tx = (message?: string | null) => translateSignupMessage(message ?? undefined, locale) ?? '';
  const shortTripWarning = en
    ? `One-way distance is under ${SHORT_TRIP_NON_TAXI_WARNING_KM} km for this vehicle. Increase the distance or choose Taxi for short trips.`
    : `Pour une distance aller inférieure à ${SHORT_TRIP_NON_TAXI_WARNING_KM} km avec ce type de véhicule, augmentez la distance du trajet ou choisissez le type « Taxi » pour les courses courtes.`;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableDrivers, setAvailableDrivers] = useState<Driver[]>([]);
  const [selectedDriver, setSelectedDriver] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const mobile = window.matchMedia('(max-width: 767px)').matches;
      if (selectedDriver && mobile) {
        root.style.setProperty('--td-selection-bar-offset', '11rem');
      } else {
        root.style.removeProperty('--td-selection-bar-offset');
      }
    };
    apply();
    const media = window.matchMedia('(max-width: 767px)');
    media.addEventListener('change', apply);
    return () => {
      media.removeEventListener('change', apply);
      root.style.removeProperty('--td-selection-bar-offset');
    };
  }, [selectedDriver]);
  const [estimatedPrice, setEstimatedPrice] = useState<number | null>(null);
  const [estimatedDistance, setEstimatedDistance] = useState<number | null>(null);
  const [baseDistance, setBaseDistance] = useState<number | null>(null);
  const [showDrivers, setShowDrivers] = useState(false);
  const [isCalculating, setIsCalculating] = useState(false);
  const [isSearchingDrivers, setIsSearchingDrivers] = useState(false);
  const [driversSearchRefusalsExcluded, setDriversSearchRefusalsExcluded] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [pickupCoords, setPickupCoords] = useState<Coordinates | null>(
    initialQuote?.pickupCoords ?? null,
  );
  const [destinationCoords, setDestinationCoords] = useState<Coordinates | null>(
    initialQuote?.destinationCoords ?? null,
  );
  const [gettingLocation, setGettingLocation] = useState(false);
  
  // États locaux pour les valeurs des champs d'adresse
  const [pickupAddressValue, setPickupAddressValue] = useState(initialQuote?.pickupAddress ?? '');
  const [destinationAddressValue, setDestinationAddressValue] = useState(
    initialQuote?.destinationAddress ?? '',
  );
  const [restoredFromQuote, setRestoredFromQuote] = useState(!!initialQuote);

  // Gestion de la sélection des lieux
  const handlePickupPlaceSelect = (place: google.maps.places.PlaceResult) => {
    console.log('🔍 handlePickupPlaceSelect appelé avec:', place);
    
    if (place.geometry?.location) {
      const coords = {
        latitude: place.geometry.location.lat(),
        longitude: place.geometry.location.lng()
      };
      
      const newAddress = place.name?.trim() || place.formatted_address || '';
      
      // Mettre à jour les coordonnées et la valeur locale
      setPickupCoords(coords);
      setPickupAddressValue(newAddress);
      setValue('pickupAddress', newAddress);
      
      console.log('📍 Lieu de départ sélectionné:', place.formatted_address, coords);
      console.log('📍 Adresse normalisée:', normalizeAddress(newAddress));
      console.log('✅ Valeur du champ de départ mise à jour:', newAddress);
    } else {
      console.log('❌ Pas de géométrie dans le lieu sélectionné:', place);
    }
  };

  const handleDestinationPlaceSelect = (place: google.maps.places.PlaceResult) => {
    console.log('🔍 handleDestinationPlaceSelect appelé avec:', place);
    
    if (place.geometry?.location) {
      const coords = {
        latitude: place.geometry.location.lat(),
        longitude: place.geometry.location.lng()
      };
      
      const newAddress = place.name?.trim() || place.formatted_address || '';
      
      // Mettre à jour les coordonnées et la valeur locale
      setDestinationCoords(coords);
      setDestinationAddressValue(newAddress);
      setValue('destinationAddress', newAddress);
      
      console.log('📍 Lieu d\'arrivée sélectionné:', place.formatted_address, coords);
      console.log('📍 Adresse normalisée:', normalizeAddress(newAddress));
      console.log('✅ Valeur du champ d\'arrivée mise à jour:', newAddress);
    } else {
      console.log('❌ Pas de géométrie dans le lieu sélectionné:', place);
    }
  };
  const [priceSurcharges, setPriceSurcharges] = useState<PriceSurcharges | null>(null);
  const [isImmediateDeparture, setIsImmediateDeparture] = useState(false);

  // Options pour les types de véhicules
  const vehicleTypeOptions = [
    { value: 'sedan', label: en ? 'Sedan' : 'Berline' },
    { value: 'taxi', label: 'Taxi' },
    { value: 'pickup', label: 'Pickup' },
    { value: 'van', label: 'Van' },
    { value: 'minibus', label: 'Minibus' },
    { value: 'bus', label: 'Bus' },
    { value: 'truck', label: en ? 'Truck' : 'Camion' },
    { value: 'utility', label: en ? 'Utility vehicle' : 'Utilitaire' },
    
  ];

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isValid }
  } = useForm<BookingFormData>({
    resolver: zodResolver(bookingSchema),
    mode: 'onChange',
    defaultValues: initialQuote
      ? {
          pickupAddress: initialQuote.pickupAddress,
          destinationAddress: initialQuote.destinationAddress,
          vehicleType: initialQuote.vehicleType ?? 'sedan',
        }
      : undefined,
  });

  useEffect(() => {
    if (!initialQuote) return;

    setPickupAddressValue(initialQuote.pickupAddress);
    setDestinationAddressValue(initialQuote.destinationAddress);
    setPickupCoords(initialQuote.pickupCoords ?? null);
    setDestinationCoords(initialQuote.destinationCoords ?? null);
    setValue('pickupAddress', initialQuote.pickupAddress, { shouldValidate: true });
    setValue('destinationAddress', initialQuote.destinationAddress, { shouldValidate: true });
    setValue('vehicleType', initialQuote.vehicleType ?? 'sedan', { shouldValidate: true });
    if (initialQuote.scheduledTime && new Date(initialQuote.scheduledTime).getTime() > Date.now()) {
      setValue('scheduledTime', initialQuote.scheduledTime, { shouldValidate: true });
    }
    setBaseDistance(initialQuote.distanceKm);
    setEstimatedDistance(initialQuote.distanceKm);
    setEstimatedPrice(initialQuote.estimatedPrice);
    setRestoredFromQuote(true);
  }, [initialQuote, setValue]);

  const watchPickup = watch('pickupAddress');
  const watchDestination = watch('destinationAddress');
  const watchVehicleType = watch('vehicleType');
  const watchIsReturnTrip = watch('isReturnTrip');
  const watchScheduledTime = watch('scheduledTime');
  const getDriverEntryKey = (driver: Driver) => driver.driverVehicleId ?? driver.id;
  const selectedDriverData = availableDrivers.find(
    (driver) => getDriverEntryKey(driver) === selectedDriver,
  );
  const vipMultiplier = selectedDriverData?.vehicleInfo?.isVip ? 2.5 : 1;
  const pricedVehicleType = selectedDriverData?.vehicleInfo?.type || watchVehicleType;
  const searchRadiusKm = searchRadiusKmForVehicleType(watchVehicleType);
  const driverToPickupKm =
    selectedDriverData?.distanceFromPickup != null &&
    selectedDriverData.distanceFromPickup !== Infinity &&
    Number.isFinite(selectedDriverData.distanceFromPickup)
      ? selectedDriverData.distanceFromPickup
      : undefined;

  /** Trajet trop court pour les véhicules hors taxi : message + pas de réservation tant que distance aller < seuil. */
  const isShortTripBlockedForNonTaxi =
    !!pricedVehicleType &&
    pricedVehicleType !== 'taxi' &&
    baseDistance !== null &&
    baseDistance < SHORT_TRIP_NON_TAXI_WARNING_KM;

  // Autocomplétion des adresses

  // Recalcul du prix et de la distance quand le trajet retour ou la date/heure change
  useEffect(() => {
    if (baseDistance && watchVehicleType !== undefined && watchScheduledTime) {
      // Calculer la distance finale (avec ou sans retour)
      const finalDistance = watchIsReturnTrip ? baseDistance * 2 : baseDistance;
      setEstimatedDistance(finalDistance);
      
      // Calculer les suppléments (nuit et week-end) avec le paramètre isReturnTrip
      const { surcharges, finalPrice } = calculatePriceWithSurcharges(
        baseDistance,
        pricedVehicleType,
        watchScheduledTime,
        watchIsReturnTrip,
        vipMultiplier,
        driverToPickupKm,
      );
      
      // Utiliser directement le résultat de calculatePriceWithSurcharges
      setEstimatedPrice(finalPrice);
      setPriceSurcharges(surcharges);
    } else if (baseDistance && watchVehicleType !== undefined && !watchScheduledTime) {
      // Si pas de date/heure, calculer sans supplément mais avec le trajet retour
      const finalDistance = watchIsReturnTrip ? baseDistance * 2 : baseDistance;
      setEstimatedDistance(finalDistance);
      
      // Utiliser calculatePriceWithSurcharges même sans date pour gérer le trajet retour
      const { surcharges, finalPrice } = calculatePriceWithSurcharges(
        baseDistance,
        pricedVehicleType,
        new Date(),
        watchIsReturnTrip,
        vipMultiplier,
        driverToPickupKm,
      );
      
      setEstimatedPrice(finalPrice);
      setPriceSurcharges(surcharges);
    }
  }, [watchVehicleType, pricedVehicleType, baseDistance, watchIsReturnTrip, watchScheduledTime, vipMultiplier, driverToPickupKm, pricingGridVersion]);

  // Départ immédiat : verrouiller la date/heure sur maintenant
  useEffect(() => {
    if (!isImmediateDeparture) return;
    setValue('scheduledTime', toLocalDateTimeInputValue(new Date()), { shouldValidate: true });
  }, [isImmediateDeparture, setValue]);

  // Calcul automatique de la distance et du prix avec coordonnées Google Maps
  useEffect(() => {
    const calculateRoute = async () => {
      // Vérifier que nous avons les coordonnées Google Maps
      if (!pickupCoords || !destinationCoords) {
        console.log('📍 En attente des coordonnées Google Maps...');
        setEstimatedDistance(null);
        setEstimatedPrice(null);
        setBaseDistance(null);
        return;
      }

      if (!watchVehicleType) {
        console.log('📍 En attente de la sélection du type de véhicule...');
        return;
      }

      setIsCalculating(true);
      
      try {
        console.log('📍 Calcul avec les coordonnées Google Maps:', {
          pickup: { lat: pickupCoords.latitude, lng: pickupCoords.longitude },
          destination: { lat: destinationCoords.latitude, lng: destinationCoords.longitude }
        });

            // Calculer la distance routière de base (sans retour)
            let distance = await calculateDrivingDistance(
          pickupCoords.latitude,
          pickupCoords.longitude,
          destinationCoords.latitude,
          destinationCoords.longitude
            );

            // Si la distance routière n'est pas disponible, utiliser la distance à vol d'oiseau
            if (distance === null) {
          console.log('📍 Distance routière non disponible, utilisation de la distance à vol d\'oiseau');
              distance = calculateDistance(
            pickupCoords.latitude,
            pickupCoords.longitude,
            destinationCoords.latitude,
            destinationCoords.longitude
          );
        }

        console.log('✅ Distance calculée:', distance, 'km');

            // Stocker la distance de base (sans retour)
            setBaseDistance(distance);
        
        // Calculer le prix avec le type de véhicule sélectionné
        const selectedVehicleType = pricedVehicleType;
        console.log('🚗 Type de véhicule sélectionné:', selectedVehicleType);
        
        if (selectedVehicleType) {
          const priceResult = calculatePriceWithSurcharges(
            distance,
            selectedVehicleType,
            new Date(),
            watchIsReturnTrip || false,
            vipMultiplier,
            driverToPickupKm,
          );
          
          console.log('💰 Prix calculé:', priceResult);
          
          // Mettre à jour les états
          // Calculer la distance finale (avec ou sans retour)
          const finalDistance = watchIsReturnTrip ? distance * 2 : distance;
          setEstimatedDistance(finalDistance);
          setEstimatedPrice(priceResult.finalPrice);
          
          console.log('✅ Distance et prix mis à jour:', {
            distance: distance,
            price: priceResult.finalPrice,
            isReturnTrip: watchIsReturnTrip
          });
          } else {
          console.log('⚠️ Type de véhicule non sélectionné, prix non calculé');
          // Calculer la distance finale (avec ou sans retour)
          const finalDistance = watchIsReturnTrip ? distance * 2 : distance;
          setEstimatedDistance(finalDistance);
          setEstimatedPrice(null);
          }
        
        } catch (error) {
        console.error('❌ Erreur lors du calcul de la route:', error);
          setEstimatedDistance(null);
          setEstimatedPrice(null);
          setBaseDistance(null);
        } finally {
          setIsCalculating(false);
      }
    };

    calculateRoute();
  }, [pickupCoords, destinationCoords, watchVehicleType, pricedVehicleType, watchIsReturnTrip, vipMultiplier, driverToPickupKm]);


  const useCurrentLocation = async () => {
    setGettingLocation(true);
    try {
      const pickup = await resolveCurrentPickup();
      setValue('pickupAddress', pickup.label);
      setPickupAddressValue(pickup.label);
      setPickupCoords(pickup.coords);
    } catch (error) {
      console.error('Erreur lors de la géolocalisation:', error);
      setFormError('Impossible d\'obtenir votre position. Veuillez saisir l\'adresse manuellement.');
    } finally {
      setGettingLocation(false);
    }
  };

  const searchAvailableDrivers = async () => {
    if (!pickupCoords) {
      setFormError('Veuillez sélectionner une adresse de départ valide depuis les suggestions (autocomplétion).');
      return;
    }

    if (isShortTripBlockedForNonTaxi) {
      setFormError(
        shortTripWarning,
      );
      return;
    }
    
    const scheduledTime = watch('scheduledTime');
    if (!scheduledTime) {
      setFormError('Veuillez d\'abord sélectionner une date et heure de départ');
      return;
    }
    
      const selectedVehicleType = watch('vehicleType');
    if (!selectedVehicleType) {
      setFormError('Veuillez sélectionner un type de véhicule');
        return;
      }
      
    setFormError(null);
    setIsSearchingDrivers(true);
    setShowDrivers(false);
    setSelectedDriver(null);
        setAvailableDrivers([]);
    setDriversSearchRefusalsExcluded(false);

    try {
      const refusedDriverIds = await fetchRefusedDriverIds(clientId);
      const { drivers, hasRefusalsExcluded, sortedDriverIds } = await searchDriversForBooking({
        scheduledTimeIso: scheduledTime,
        pickupCoords,
        vehicleType: selectedVehicleType,
        refusedDriverIds,
      });

      if (drivers.length === 0) {
        setDriversSearchRefusalsExcluded(hasRefusalsExcluded);
        setAvailableDrivers([]);
        setShowDrivers(true);
        return;
      }

      const mappedDrivers = drivers
        .slice(0, MAX_DRIVERS_TO_SHOW)
        .map(mapSearchEntryToDriver);
      const enrichedDrivers = await enrichDriversWithMetadata(mappedDrivers, sortedDriverIds);

      setAvailableDrivers(enrichedDrivers);
      setShowDrivers(true);
    } catch (error) {
      console.error('Erreur recherche chauffeurs:', error);
      setFormError(
        error instanceof DriverSearchFetchError
          ? error.userMessage
          : 'Une erreur est survenue lors de la recherche des chauffeurs',
      );
      setAvailableDrivers([]);
      setShowDrivers(true);
    } finally {
      setIsSearchingDrivers(false);
    }
  };

  const onSubmit = async (data: BookingFormData) => {
    if (!estimatedDistance || !estimatedPrice || !pickupCoords || !destinationCoords) {
      setFormError('Veuillez saisir des adresses valides pour calculer le prix');
      return;
    }

    if (isShortTripBlockedForNonTaxi) {
      setFormError(
        shortTripWarning,
      );
      return;
    }

    if (!selectedDriver) {
      setFormError('Veuillez sélectionner un chauffeur');
      return;
    }

    const selectedEntry = availableDrivers.find(
      (driver) => getDriverEntryKey(driver) === selectedDriver,
    );
    if (!selectedEntry) {
      setFormError('Chauffeur sélectionné introuvable, relancez la recherche');
      return;
    }

    setFormError(null);
    setIsSubmitting(true);
    
    try {
      const bookingData = {
        client_id: clientId,
        driver_id: selectedEntry.id,
        vehicle_id: selectedEntry.vehicleId ?? null,
        pickup_address: data.pickupAddress,
        pickup_latitude: pickupCoords.latitude,
        pickup_longitude: pickupCoords.longitude,
        destination_address: data.destinationAddress,
        destination_latitude: destinationCoords.latitude,
        destination_longitude: destinationCoords.longitude,
        distance_km: estimatedDistance,
        price_tnd: estimatedPrice,
        // Le champ datetime-local est sans fuseau (« 2026-11-25T14:23 ») : la base l'interpréterait en UTC
        // (une heure de décalage en Tunisie). On envoie l'instant exact, avec fuseau.
        scheduled_time: new Date(data.scheduledTime).toISOString(),
        is_immediate: isImmediateDeparture,
        is_return_trip: data.isReturnTrip || false,
        notes: data.notes || null,
        status: 'pending'
      };

      console.log('📝 Données de réservation à insérer:', bookingData);
      console.log('👤 Chauffeur sélectionné ID:', selectedEntry.id);
      console.log('🧑‍💼 Client ID:', clientId);
      const { data: booking, error } = await supabase
        .from('bookings')
        .insert(bookingData)
        .select()
        .single();

      if (error) {
        console.error('Erreur lors de la création de la réservation:', error);
        console.error('Détails de l\'erreur:', error.message, error.code, error.details);
        setFormError('Erreur lors de la création de la réservation');
        return;
      }

      console.log('✅ Réservation créée avec succès:', booking);
      console.log('👤 Chauffeur assigné dans la DB:', booking.driver_id);
      console.log('📊 Statut de la réservation:', booking.status);
      
      // Tracker la conversion Google Ads
      console.log('📊 Tracking conversion Google Ads...');
      analytics.trackBookingCreated(clientId, estimatedPrice);
      trackTikTok('PlaceAnOrder', { value: estimatedPrice, currency: 'TND', content_type: 'product', content_name: 'booking' });
      
      // Tracker la conversion spécifique itinéraire
      console.log('🗺️ Tracking conversion itinéraire...');
      analytics.trackItineraryConversion();
      
      // Récupérer les données du client et chauffeur pour les notifications
      console.log('📋 Récupération des données client et chauffeur...');
      
      // Récupérer les données du client
      const { data: clientData, error: clientError } = await supabase
        .from('clients')
        .select('first_name, last_name, email, phone')
        .eq('id', clientId)
        .single();

      if (clientError) {
        console.error('Erreur récupération client:', clientError);
      }

      // Récupérer les données du chauffeur
      const { data: driverData, error: driverError } = await supabase
        .from('drivers')
        .select('first_name, last_name, email, phone, vehicle_info')
        .eq('id', selectedEntry.id)
        .single();

      if (driverError) {
        console.error('Erreur récupération chauffeur:', driverError);
      }
      
      // Envoi des notifications email via Edge Function
      console.log('📧 === ENVOI D\'EMAILS VIA RESEND ===');
      
      try {
        // Appel à l'Edge Function pour envoyer les emails
        if (clientData && driverData) {
          // send-booking-notification envoie les 3 emails (client, chauffeur, support)
          // ET la notification push au chauffeur (drivers.push_token). Les identifiants
          // sont nécessaires au push et à l'enrichissement des données côté serveur.
          const callNotificationFunction = async (functionName: string, withIds: boolean) => {
            const response = await fetch(
              `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${functionName}`,
              {
            method: 'POST',
            headers: {
              'Authorization': await authBearer(),
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              bookingData: booking,
                  clientData: withIds ? { ...clientData, id: clientId } : clientData,
                  driverData: withIds ? { ...driverData, id: selectedEntry.id } : driverData,
                }),
              }
            );
            const result = await response.json().catch(() => ({}));
            return { ok: response.ok && result.success === true, result };
          };

          console.log('🚀 Appel Edge Function send-booking-notification (emails + push chauffeur)...');
          let notification = await callNotificationFunction('send-booking-notification', true)
            .catch((e) => ({ ok: false, result: { error: String(e) } }));

          if (notification.ok) {
            console.log('✅ Notifications envoyées:', notification.result.message);
            console.log('📊 Emails:', notification.result.results, '| Push chauffeur:', notification.result.push);
          } else {
            // Secours : aucun email n'est parti, on retente avec l'ancienne fonction (emails seuls).
            console.error('❌ send-booking-notification a échoué, secours resend-email:', notification.result?.error);
            notification = await callNotificationFunction('resend-email', false)
              .catch((e) => ({ ok: false, result: { error: String(e) } }));
            if (notification.ok) {
              console.log('✅ Emails envoyés via resend-email (sans push chauffeur)');
            } else {
              console.error('❌ Erreur envoi emails:', notification.result?.error);
            // Ne pas faire échouer la réservation si les emails échouent
            }
          }
        } else {
          console.warn('⚠️ Données client ou chauffeur manquantes pour l\'envoi d\'emails');
        }

        console.log('📧 === FIN ENVOI EMAILS ===');
      } catch (emailError) {
        console.error('❌ Erreur lors de la simulation des emails:', emailError);
        // Ne pas faire échouer la réservation si les emails échouent
      }

      // Envoyer notification push au chauffeur assigné
      try {
        const driverData = selectedEntry;
        if (driverData) {
          await pushNotificationService.notifyDriverAssigned(
            driverData.firstName + ' ' + driverData.lastName,
            clientData?.first_name + ' ' + clientData?.last_name || 'Client',
            data.pickupAddress,
            new Date(data.scheduledTime).toLocaleDateString('fr-FR')
          );
          console.log('✅ Notification push envoyée au chauffeur');
        }
      } catch (notificationError) {
        console.error('❌ Erreur lors de l\'envoi de la notification push:', notificationError);
        // Ne pas faire échouer la réservation si la notification échoue
      }
      
      // Vérification immédiate de la réservation créée
      const { data: verifyBooking, error: verifyError } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', booking.id)
        .single();
      
      if (verifyError) {
        console.error('❌ Erreur lors de la vérification:', verifyError);
      } else {
        console.log('🔍 Vérification - Réservation dans la DB:', verifyBooking);
      }
      
      onBookingSuccess(booking.id);
      
    } catch (error) {
      console.error('Erreur lors de la réservation:', error);
      setFormError('Une erreur est survenue lors de la réservation');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getMinDateTime = () => {
    const now = new Date();
    now.setMinutes(now.getMinutes() + 30); // Minimum 30 minutes à l'avance
    return toLocalDateTimeInputValue(now);
  };


  return (
    <div className={cn('max-w-4xl mx-auto px-4 sm:px-0', selectedDriver && 'max-md:pb-44')}>
      <div className="bg-white rounded-xl shadow-sm p-8">
        <div className="mb-8">
          <h2 className="text-2xl sm:text-3xl font-semibold text-gray-900 mb-2">
            {en ? 'Book a ride' : 'Réserver une course'}
          </h2>
          
          {/* Test Google Maps - À supprimer après vérification */}
         
          
          <p className="text-sm sm:text-base text-gray-600">
            {en ? 'Enter the details of your trip in Tunisia' : 'Renseignez les détails de votre trajet en Tunisie'}
          </p>

          {restoredFromQuote && initialQuote && <BookingSteps current={3} className="mt-6 max-w-md" />}

          {restoredFromQuote && initialQuote && (
            <div className="mt-4 rounded-lg border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800 flex items-start gap-2">
              <CheckCircle className="w-5 h-5 flex-shrink-0 mt-0.5" aria-hidden="true" />
              <p>
                {en
                  ? 'Your estimate from the homepage was restored ('
                  : "Votre estimation depuis l'accueil a été reprise ("}
                <strong>{formatKm(initialQuote.distanceKm, en)}</strong>
                {' · '}
                <strong>{formatTnd(initialQuote.estimatedPrice, en, Number.isInteger(initialQuote.estimatedPrice) ? 0 : 2)}</strong>
                {en
                  ? '). Choose a date and search for a driver to confirm.'
                  : '). Choisissez la date et recherchez un chauffeur pour confirmer.'}
              </p>
            </div>
          )}
        </div>

        {formError && (
          <div className="mb-6 rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-800 flex items-start gap-2">
            <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <p>{tx(formError)}</p>
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-8">
          {/* Adresses avec géolocalisation */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Point de départ */}
            <div> 
              <label className="block text-sm font-medium text-gray-700 mb-2 ">
                {en ? 'Pickup' : 'Point de départ'}
                <button
                  type="button"
                  onClick={useCurrentLocation}
                  disabled={gettingLocation}
                  className="absolute ml-2 margin-right-10 text-gray-900 hover:text-gray-700 disabled:opacity-50 z-10  bg-transparent"
                  title={en ? 'Use my current location' : 'Utiliser ma position actuelle'}
                >
                  {gettingLocation ? (
                    <LocateFixed size={18} className="opacity-80" />
                  ) : (
                    <Target size={18} />
                  )}
                </button>
              </label>

              <div className="relative">
                <AddressAutocomplete
                  inputId="pickup-address"
                  value={pickupAddressValue}
                  onChange={(value) => {
                    setPickupAddressValue(value);
                    setValue('pickupAddress', value);
                  }}
                  onPlaceSelect={handlePickupPlaceSelect}
                  placeholder={en ? 'Pickup address' : 'Adresse de départ'}
                  className={errors.pickupAddress ? 'ring-2 ring-danger-500 rounded-lg' : ''}
                />

                {/* Bouton de géolocalisation à l'intérieur du champ */}
                
              </div>
              
              {errors.pickupAddress && (
                <p className="mt-2 text-sm text-danger-600">{tx(errors.pickupAddress.message)}</p>
              )}
            </div>

            {/* Point d'arrivée */}
            <div className="relative">
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {en ? 'Destination' : "Point d'arrivée"}
              </label>
              <AddressAutocomplete
                inputId="destination-address"
                value={destinationAddressValue}
                onChange={(value) => {
                  setDestinationAddressValue(value);
                  setValue('destinationAddress', value);
                }}
                onPlaceSelect={handleDestinationPlaceSelect}
                placeholder={en ? 'Destination address' : "Adresse d'arrivée"}
                className={errors.destinationAddress ? 'ring-2 ring-danger-500 rounded-lg' : ''}
              />
              
              {errors.destinationAddress && (
                <p className="mt-2 text-sm text-danger-600">{tx(errors.destinationAddress.message)}</p>
              )}
            </div>
          </div>

          {/* Type de véhicule */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              <Car className="inline w-4 h-4 mr-2" />
              {en ? 'Vehicle type' : 'Type de véhicule souhaité'}
            </label>
            <select
              {...register('vehicleType')}
              className={`block w-full px-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors appearance-none ${
                errors.vehicleType ? 'border-danger-500' : 'border-gray-300'
              }`}
            >
              {vehicleTypeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            {errors.vehicleType && (
              <p className="mt-2 text-sm text-danger-600">{tx(errors.vehicleType.message)}</p>
            )}
          </div>

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={isImmediateDeparture}
              onChange={(e) => {
                const nextValue = e.target.checked;
                setIsImmediateDeparture(nextValue);
                if (!nextValue) {
                  setValue('scheduledTime', '', { shouldValidate: true });
                }
              }}
              className="w-5 h-5 text-gray-900 border-gray-300 rounded focus:ring-gray-900 focus:ring-2"
            />
            {en ? 'Leave now' : 'Départ immédiat'}
          </label>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              <Clock className="inline w-4 h-4 mr-2" />
              {en ? 'Pickup date and time' : 'Date et heure de départ'}
            </label>
            <input
              {...register('scheduledTime')}
              type="datetime-local"
              min={getMinDateTime()}
              disabled={isImmediateDeparture}
              className={`block w-full px-3 py-3 border rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 transition-colors ${
                errors.scheduledTime ? 'border-danger-500' : 'border-gray-300'
              }`}
            />
            {errors.scheduledTime && (
              <p className="mt-2 text-sm text-danger-600">{tx(errors.scheduledTime.message)}</p>
            )}
          </div>

          {/* Trajet retour */}
          <div>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                {...register('isReturnTrip')}
                type="checkbox"
                className="w-5 h-5 text-gray-900 border-gray-300 rounded focus:ring-gray-900 focus:ring-2"
              />
              <div>
                <span className="text-sm font-medium text-gray-700">
                  {en ? 'Return trip' : 'Trajet retour'}
                </span>
                <p className="text-xs text-gray-500">
                  {en ? 'Only if the return is on the same day' : 'Possible uniquement si le retour est dans la même journée'}
                </p>
              </div>
            </label>
          </div>

          {/* Calcul en cours */}
          {isCalculating && (
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                <Loader2 size={24} className="text-gray-900 animate-spin" />
                <div>
                  <h3 className="text-base sm:text-lg font-semibold text-gray-900">
                    {en ? 'Calculating the trip…' : 'Calcul du trajet en cours...'}
                  </h3>
                  <p className="text-sm sm:text-base text-gray-600">
                    {en ? 'Locating the addresses and calculating the distance' : 'Géolocalisation des adresses et calcul de la distance'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Estimation de prix */}
          {estimatedDistance && estimatedPrice && !isCalculating && (() => {
            const selectedVehicleType = pricedVehicleType;
            const vehicleMultiplier = getVehicleMultiplier(selectedVehicleType);
            const vehicleTypeName = vehicleTypeOptions.find((opt) => opt.value === selectedVehicleType)?.label || 'Standard';
            const rawOneWay =
              baseDistance ??
              (watchIsReturnTrip ? estimatedDistance / 2 : estimatedDistance);
            const oneWayBillable = getBillableOneWayDistanceKm(rawOneWay, selectedVehicleType);
            const effectiveDistance = watchIsReturnTrip ? oneWayBillable * 2 : oneWayBillable;
            const minimumDistanceApplied = !!selectedVehicleType && selectedVehicleType !== 'taxi' && rawOneWay < oneWayBillable;

            const pricing = getProgressivePriceBreakdown(effectiveDistance, driverToPickupKm);
            const approachSurcharge = computeLongRangeApproachSurchargeTnd(driverToPickupKm, selectedVehicleType);
            const subtotal =
              Math.round((pricing.subtotal * vehicleMultiplier * vipMultiplier + approachSurcharge) * 100) / 100;

            const night = priceSurcharges?.isNightTime ? priceSurcharges.nightSurchargePercent : 0;
            const weekend = priceSurcharges?.isWeekend ? priceSurcharges.weekendSurchargePercent : 0;
            const extrasTotal = priceSurcharges?.totalSurcharge ?? 0;
            const extraAmount = (percent: number) =>
              priceSurcharges && priceSurcharges.totalSurchargePercent > 0
                ? (extrasTotal * percent) / priceSurcharges.totalSurchargePercent
                : 0;
            // Le prix affiché est arrondi au dinar supérieur : on montre l'écart pour que le total tombe juste.
            const rounding = Math.round((estimatedPrice - subtotal - extrasTotal) * 100) / 100;
            const showRounding = rounding > 0.004 && rounding < 1;
            const hasAdjustments = vehicleMultiplier > 1 || vipMultiplier > 1 || approachSurcharge > 0 || extrasTotal > 0 || showRounding;

            return (
              <div className="rounded-2xl border border-gray-200 bg-white p-5 sm:p-6">
                <h3 className="mb-3 text-sm font-semibold text-gray-900">
                  {en ? 'Trip estimate' : 'Estimation du trajet'}
                </h3>

              {vipMultiplier > 1 && (
                  <div className="mb-4 rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900">
                    {en ? (
                      <>This vehicle is marked <strong>Premium</strong>: the fare is higher than a standard vehicle.</>
                    ) : (
                      <>Ce véhicule est marqué <strong>Premium</strong> : le prix est plus élevé qu’un véhicule classique.</>
                    )}
                </div>
              )}
              {isShortTripBlockedForNonTaxi && (
                  <div className="mb-4 flex items-start gap-2 rounded-lg border border-warning-300 bg-warning-50 px-4 py-3 text-sm text-warning-900">
                    <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning-600" />
                    <p>
                      {en ? (
                        <>
                          The one-way distance ({baseDistance} km) is under {SHORT_TRIP_NON_TAXI_WARNING_KM} km for this vehicle. Increase the distance or choose <strong>Taxi</strong> for short trips.
                        </>
                      ) : (
                        <>
                    La distance aller ({baseDistance} km) est inférieure à {SHORT_TRIP_NON_TAXI_WARNING_KM} km pour ce type de véhicule. Augmentez la distance du trajet ou choisissez le type <strong>Taxi</strong> pour les courses courtes.
                        </>
                      )}
                  </p>
                </div>
              )}

                <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                  <div>
                    <p className="text-sm text-gray-500">
                      {en ? 'Estimated fare' : 'Prix estimé'}
                      {watchIsReturnTrip && (en ? ' · with return' : ' · avec retour')}
                    </p>
                    <p className="text-4xl font-semibold tracking-tight text-gray-900">{estimatedPrice} TND</p>
                </div>
                  <p className="flex items-center gap-2 pb-1 text-sm text-gray-600">
                    <Route size={16} className="text-gray-500" aria-hidden="true" />
                    {formatKm(estimatedDistance, en, 2)}
                    {watchIsReturnTrip && <span className="text-gray-400">{en ? '(round trip)' : '(aller-retour)'}</span>}
                  </p>
                </div>

                {(watchIsReturnTrip || night > 0 || weekend > 0) && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {watchIsReturnTrip && <Badge tone="neutral">{en ? 'Return trip' : 'Aller-retour'}</Badge>}
                    {night > 0 && <Badge tone="warning">{en ? `Night +${night}%` : `Nuit +${night} %`}</Badge>}
                    {weekend > 0 && <Badge tone="warning">{en ? `Weekend +${weekend}%` : `Week-end +${weekend} %`}</Badge>}
                  </div>
                )}

                <details className="group mt-4 border-t border-gray-100 pt-1">
                  <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-gray-900 [&::-webkit-details-marker]:hidden">
                    {en ? 'See how it is calculated' : 'Voir le détail du calcul'}
                    <ChevronDown size={18} aria-hidden="true" className="text-gray-500 transition-transform group-open:rotate-180" />
                  </summary>

                  <div className="pb-1 pt-2">
                    <p className="mb-2 text-sm text-gray-600">
                      {en ? 'Billed distance: ' : 'Distance facturée : '}
                      <span className="font-medium text-gray-900">
                            {watchIsReturnTrip
                          ? `${oneWayBillable.toFixed(0)} km × 2`
                          : formatKm(effectiveDistance, en, 0)}
                              </span>
                      {minimumDistanceApplied && (
                        <span className="mt-0.5 block text-xs text-gray-400">
                          {en
                            ? `Actual distance ${formatKm(rawOneWay, en)}: the ${oneWayBillable.toFixed(0)} km minimum applies to this vehicle.`
                            : `Distance réelle ${formatKm(rawOneWay, en)} : le minimum de ${oneWayBillable.toFixed(0)} km s’applique à ce véhicule.`}
                                </span>
                      )}
                    </p>

                    <div className="divide-y divide-gray-100">
                      <DetailRow
                        label={en ? 'Pickup fee' : 'Prise en charge'}
                        hint={driverToPickupKm != null ? (en ? `Driver about ${Math.round(driverToPickupKm)} km away` : `Chauffeur à environ ${Math.round(driverToPickupKm)} km`) : undefined}
                        value={formatTnd(pricing.baseFare, en)}
                      />
                      {pricing.rows.map((row, index) => (
                        <DetailRow
                          key={index}
                          label={row.label}
                          hint={`${formatKm(row.km, en)} × ${row.rate.toFixed(2).replace('.', en ? '.' : ',')}`}
                          value={formatTnd(row.subtotal, en)}
                        />
                      ))}
                      {pricing.appliedMinimum && (
                        <DetailRow
                          label={en ? 'Minimum fare applied' : 'Prix minimum appliqué'}
                          value={formatTnd(pricing.subtotal, en)}
                        />
                      )}
                            {vehicleMultiplier > 1 && (
                        <DetailRow
                          label={`${en ? 'Vehicle' : 'Véhicule'} (${vehicleTypeName})`}
                          value={`×${String(vehicleMultiplier).replace('.', en ? '.' : ',')}`}
                        />
                      )}
                      {vipMultiplier > 1 && <DetailRow label="Premium" value={`×${String(vipMultiplier).replace('.', en ? '.' : ',')}`} />}
                      {approachSurcharge > 0 && (
                        <DetailRow
                          label={en ? 'Long-distance approach' : 'Approche longue distance'}
                          hint={`${Math.floor((driverToPickupKm ?? 0) / 50)} × 30 TND`}
                          value={`+${formatTnd(approachSurcharge, en, 0)}`}
                        />
                      )}
                      {hasAdjustments && (
                        <DetailRow
                          strong
                          label={en ? 'Subtotal' : 'Sous-total'}
                          value={formatTnd(subtotal, en)}
                        />
                      )}
                      {night > 0 && (
                        <DetailRow
                          label={en ? `Night trip (9pm–6am) +${night}%` : `Trajet de nuit (21h–6h) +${night} %`}
                          value={`+${formatTnd(extraAmount(night), en)}`}
                        />
                      )}
                      {weekend > 0 && (
                        <DetailRow
                          label={en ? `Weekend +${weekend}%` : `Week-end +${weekend} %`}
                          value={`+${formatTnd(extraAmount(weekend), en)}`}
                        />
                      )}
                      {showRounding && (
                        <DetailRow
                          label={en ? 'Rounded up to the next dinar' : 'Arrondi au dinar supérieur'}
                          value={`+${formatTnd(rounding, en)}`}
                        />
                      )}
                      <DetailRow strong label={en ? 'Total' : 'Total'} value={`${estimatedPrice} TND`} />
                            </div>
                          </div>
                </details>
                        </div>
                      );
                    })()}

          
          {/* Date et heure */}
          

          {/* Recherche de chauffeurs */}
          <div>
            <Button
              type="button"
              onClick={searchAvailableDrivers}
              loading={isSearchingDrivers}
              disabled={!isValid || !estimatedPrice || !pickupCoords || isShortTripBlockedForNonTaxi || isSearchingDrivers}
              className="w-full bg-black hover:bg-gray-800 text-white py-3 px-6 rounded-full font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {!isSearchingDrivers && <User className="w-5 h-5 mr-2" />}
              {isSearchingDrivers
                ? (en ? 'Searching for drivers…' : 'Recherche des chauffeurs en cours…')
                : (en ? 'Search available drivers' : 'Rechercher des chauffeurs disponibles')}
            </Button>

            {isSearchingDrivers && (
              <div className="mt-4 bg-gray-50 border border-gray-200 rounded-xl p-6">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <Loader2 size={24} className="text-gray-900 animate-spin flex-shrink-0" />
                  <div>
                    <h3 className="text-base sm:text-lg font-semibold text-gray-900">
                      {en ? 'Searching for available drivers' : 'Recherche des chauffeurs disponibles'}
                    </h3>
                    <p className="text-sm sm:text-base text-gray-600">
                      {en
                        ? `Checking availability and distance within ${searchRadiusKm} km…`
                        : `Vérification des disponibilités et des distances dans un rayon de ${searchRadiusKm} km…`}
                    </p>
                  </div>
                </div>
              </div>
            )}
            
            {!isValid && (
              <p className="mt-2 text-sm text-warning-600 flex items-center gap-2">
                <AlertCircle size={16} />
                {en ? 'Please fill in all required fields' : 'Veuillez remplir tous les champs requis'}
              </p>
            )}
            
            {!estimatedPrice && isValid && (
              <p className="mt-2 text-sm text-warning-600 flex items-center gap-2">
                <AlertCircle size={16} />
                {en ? 'Please enter valid addresses so we can calculate the fare' : 'Veuillez saisir des adresses valides pour calculer le prix'}
              </p>
            )}
          </div>

          {/* Liste des chauffeurs disponibles */}
          {showDrivers && !isSearchingDrivers && (
            <div className="bg-gray-50 rounded-xl p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-4 flex items-center gap-2">
                <Car className="w-5 h-5" />
                {en
                  ? `Available drivers (${availableDrivers.length}) — ${searchRadiusKm} km radius`
                  : `Chauffeurs disponibles (${availableDrivers.length}) — rayon ${searchRadiusKm} km`}
              </h3>
              
              {availableDrivers.length === 0 ? (
                <div className="text-center py-8">
                  <Car className="w-12 h-12 text-gray-400 mx-auto mb-4" />
                  <p className="text-gray-600 mb-2">{en ? 'No drivers available' : 'Aucun chauffeur disponible'}</p>
                  <p className="text-sm text-gray-500">
                    {driversSearchRefusalsExcluded
                      ? (en
                        ? `No drivers available within ${searchRadiusKm} km. Drivers who already declined are temporarily excluded.`
                        : `Aucun chauffeur disponible dans un rayon de ${searchRadiusKm} km. Des chauffeurs précédemment sollicités ont refusé et sont temporairement exclus.`)
                      : pickupCoords
                        ? (en
                          ? `No drivers found within ${searchRadiusKm} km of the pickup. Try another date or change the address.`
                          : `Aucun chauffeur trouvé dans un rayon de ${searchRadiusKm} km autour du point de départ. Essayez une autre date/heure ou modifiez l'adresse.`)
                        : (en ? 'Try another date or change the addresses' : 'Essayez de modifier la date/heure ou les adresses')}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                  {availableDrivers.map((driver) => {
                    const entryKey = getDriverEntryKey(driver);
                    const estimatedDriverPrice =
                      baseDistance && watchVehicleType
                        ? calculatePriceWithSurcharges(
                            baseDistance,
                            driver.vehicleInfo?.type || watchVehicleType,
                            watchScheduledTime || new Date(),
                            watchIsReturnTrip || false,
                            driver.vehicleInfo?.isVip ? 2.5 : 1,
                            driver.distanceFromPickup != null
                              && driver.distanceFromPickup !== Infinity
                              ? driver.distanceFromPickup
                              : undefined,
                          ).finalPrice
                        : null;

                    return (
                      <DriverSearchResultCard
                        key={entryKey}
                        driver={driver}
                        selected={selectedDriver === entryKey}
                        estimatedPrice={estimatedDriverPrice}
                        onSelect={() => setSelectedDriver(entryKey)}
                      />
                    );
                  })}
                </div>
              )}
                        </div>
                      )}
                      
          {/* Notes optionnelles */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              <MessageSquare className="inline w-4 h-4 mr-2" />
              {en ? 'Notes (optional)' : 'Notes (optionnel)'}
            </label>
            <textarea
              {...register('notes')}
              rows={3}
              placeholder={en ? 'Special instructions, flight number, etc.' : 'Instructions spéciales, numéro de vol, etc.'}
              className="block w-full px-3 py-3 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900 resize-none"
            />
          </div>

          {/* Rappel du chauffeur choisi, visible au moment de confirmer */}
          {selectedDriverData && (
            <div
              className="max-md:fixed max-md:inset-x-0 max-md:bottom-[var(--td-bottom-nav-offset,0px)] max-md:z-40 max-md:border-t max-md:border-gray-200 max-md:bg-white max-md:px-4 max-md:pt-3 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:shadow-[0_-8px_24px_rgba(0,0,0,0.08)] md:rounded-xl md:border-2 md:border-gray-900 md:bg-gray-50 md:p-4"
              aria-live="polite"
            >
              <p className="text-xs font-medium text-gray-500 mb-2">
                {en ? 'Selected driver' : 'Chauffeur choisi'}
              </p>
              <div className="flex items-center gap-3 mb-3">
                <div className="flex-shrink-0 w-10 h-10 bg-gray-200 rounded-full flex items-center justify-center overflow-hidden">
                  {selectedDriverData.profilePhotoUrl ? (
                    <img
                      src={selectedDriverData.profilePhotoUrl}
                      alt=""
                              className="w-full h-full object-cover"
                            />
                          ) : (
                    <User className="w-5 h-5 text-gray-500" aria-hidden="true" />
                          )}
                        </div>
                            <div className="min-w-0 flex-1">
                  <p className="font-semibold text-gray-900 truncate">
                    {selectedDriverData.firstName} {selectedDriverData.lastName}
                  </p>
                  <p className="text-sm text-gray-600 truncate">
                    {selectedDriverData.vehicleInfo
                      ? [selectedDriverData.vehicleInfo.make, selectedDriverData.vehicleInfo.model].filter(Boolean).join(' ')
                        || formatVehicleType(selectedDriverData.vehicleInfo.type, locale)
                      : (en ? 'Vehicle to be confirmed' : 'Véhicule à confirmer')}
                    {estimatedPrice != null ? ` · ${estimatedPrice} TND` : ''}
                  </p>
                          </div>
                <CheckCircle className="w-5 h-5 text-gray-900 flex-shrink-0" aria-hidden="true" />
                          </div>
              <Button
                type="submit"
                disabled={isSubmitting || !estimatedPrice || isShortTripBlockedForNonTaxi}
                className="w-full md:hidden bg-black hover:bg-gray-800 text-white py-4 px-6 rounded-full font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                    {en ? 'Booking…' : 'Réservation en cours...'}
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-5 h-5 mr-2" />
                    {en ? `Confirm booking (${estimatedPrice} TND)` : `Confirmer la réservation (${estimatedPrice} TND)`}
                  </>
                )}
              </Button>
            </div>
          )}

          {/* Bouton de soumission */}
          <Button
            type="submit"
            disabled={isSubmitting || !selectedDriver || !estimatedPrice || isShortTripBlockedForNonTaxi}
            className={cn(
              'w-full bg-black hover:bg-gray-800 text-white py-4 px-6 rounded-full font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
              selectedDriver && 'max-md:hidden',
            )}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                {en ? 'Booking…' : 'Réservation en cours...'}
              </>
            ) : (
              <>
                <CheckCircle className="w-5 h-5 mr-2" />
                {en ? `Confirm booking (${estimatedPrice} TND)` : `Confirmer la réservation (${estimatedPrice} TND)`}
              </>
            )}
          </Button>
        </form>
      </div>
    </div>
  );
};