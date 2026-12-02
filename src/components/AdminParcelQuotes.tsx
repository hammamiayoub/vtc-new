import React, { useEffect, useMemo, useState } from 'react';
import { SkeletonList } from './ui/Skeleton';
import { Package } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { directionLabel, statusLabel, expireOldParcelRequests } from '../utils/parcelService';
import type { ParcelQuoteRequest } from '../types';

type ScopeFilter = 'all' | 'local' | 'international';

interface AdminParcelQuotesProps {
  refreshKey?: number;
}

export const AdminParcelQuotes: React.FC<AdminParcelQuotesProps> = ({ refreshKey = 0 }) => {
  const [requests, setRequests] = useState<ParcelQuoteRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        await expireOldParcelRequests();
        const { data, error } = await supabase
          .from('parcel_quote_requests')
          .select(`
            *,
            parcel_items(*),
            parcel_quote_proposals!parcel_quote_proposals_request_id_fkey(*, drivers(first_name, last_name, email)),
            clients(first_name, last_name, email, phone)
          `)
          .order('created_at', { ascending: false });

        if (error) throw error;

        setRequests(
          (data || []).map((row) => ({
            id: row.id,
            clientId: row.client_id,
            direction: row.direction,
            serviceScope: row.service_scope ?? 'international',
            departureGovernorate: row.departure_governorate ?? undefined,
            arrivalGovernorate: row.arrival_governorate ?? undefined,
            acceptedProposalId: row.accepted_proposal_id ?? undefined,
            departureAddress: row.departure_address,
            arrivalAddress: row.arrival_address,
            desiredDate: row.desired_date,
            currency: row.currency,
            status: row.status,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            items: row.parcel_items,
            proposals: row.parcel_quote_proposals,
            clients: row.clients,
          }))
        );
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [refreshKey]);

  if (loading) {
    return (
      <SkeletonList count={3} />
    );
  }

  const counts = {
    all: requests.length,
    local: requests.filter((r) => r.serviceScope === 'local').length,
    international: requests.filter((r) => r.serviceScope !== 'local').length,
  };
  const filtered = requests.filter((r) =>
    scopeFilter === 'all' ? true : scopeFilter === 'local' ? r.serviceScope === 'local' : r.serviceScope !== 'local'
  );

  if (requests.length === 0) {
    return (
      <div className="text-center py-12 bg-white rounded-xl shadow-sm">
        <Package className="mx-auto text-gray-300 mb-4" size={48} />
        <p className="text-gray-600">Aucune demande de transport de colis.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {([
          ['all', 'Tous'],
          ['local', 'Locaux (Tunisie)'],
          ['international', 'Internationaux'],
        ] as [ScopeFilter, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setScopeFilter(key)}
            className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
              scopeFilter === key
                ? 'bg-gray-900 text-white border-gray-900'
                : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
            }`}
          >
            {label} ({counts[key]})
          </button>
        ))}
      </div>
      {filtered.length === 0 && (
        <p className="text-center text-gray-500 py-8">Aucun colis dans cette catégorie.</p>
      )}
      {filtered.map((req) => (
        <div key={req.id} className="bg-white rounded-xl shadow-sm border p-5">
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <span
              className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                req.serviceScope === 'local' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
              }`}
            >
              {req.serviceScope === 'local' ? 'Local' : 'International'}
            </span>
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-gray-100">
              {statusLabel(req.status)}
            </span>
            <span className="text-xs text-gray-500">{directionLabel(req.direction)}</span>
            <span className="text-xs text-gray-500">{req.currency}</span>
          </div>
          <p className="font-medium text-gray-900">
            {req.departureAddress} → {req.arrivalAddress}
          </p>
          {req.serviceScope === 'local' && (req.departureGovernorate || req.arrivalGovernorate) && (
            <p className="text-xs text-gray-500 mt-0.5">
              {req.departureGovernorate ?? '—'} → {req.arrivalGovernorate ?? '—'}
            </p>
          )}
          <p className="text-sm text-gray-500 mt-1">
            Date : {new Date(req.desiredDate).toLocaleDateString('fr-FR')}
            {req.clients && ` · Client : ${req.clients.first_name} ${req.clients.last_name}`}
          </p>
          {req.proposals && req.proposals.length > 0 && (
            <p className="text-sm text-gray-700 mt-2">
              {req.proposals.length} proposition(s)
            </p>
          )}
          {req.acceptedProposalId && (() => {
            const accepted = (req.proposals as any[] | undefined)?.find((p) => p.id === req.acceptedProposalId);
            const d = accepted?.drivers;
            return d ? (
              <p className="text-sm text-gray-700 mt-1">
                Transporteur : {d.first_name} {d.last_name}
                {accepted.price != null && ` · ${accepted.price} ${req.currency}`}
              </p>
            ) : null;
          })()}
        </div>
      ))}
    </div>
  );
};
