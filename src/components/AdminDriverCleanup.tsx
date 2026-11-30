import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Mail, Search, ShieldCheck, ShieldOff } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { authBearer } from '../utils/edgeAuth';
import { Button } from './ui/Button';
import type { Driver, Vehicle } from '../types';

/** Véhicules de cette année ou plus anciens : jugés trop vieux. */
export const OLD_VEHICLE_MAX_YEAR = 2012;
const DEFAULT_DEADLINE_DAYS = 14;

type Criterion = 'no_vehicle' | 'no_photo' | 'old' | 'all';
type StatusFilter = 'active' | 'pending' | 'suspended' | 'all';

interface CleanupDriver extends Driver {
  vehicles?: Vehicle[];
}

interface Reminder {
  driver_id: string;
  reason: string;
  deadline: string;
  sent_at: string;
}

interface Props {
  drivers: CleanupDriver[];
  /** Recharge les chauffeurs du tableau de bord après une suspension / réactivation. */
  onChanged: () => void | Promise<void>;
}

const hasPhoto = (v: Vehicle) => !!v.photoUrl && v.photoUrl.trim() !== '';
const isOld = (v: Vehicle) => typeof v.year === 'number' && v.year <= OLD_VEHICLE_MAX_YEAR;

function criteriaOf(d: CleanupDriver): Exclude<Criterion, 'all'>[] {
  const vs = d.vehicles ?? [];
  const out: Exclude<Criterion, 'all'>[] = [];
  if (vs.length === 0) out.push('no_vehicle');
  else if (!vs.some(hasPhoto)) out.push('no_photo');
  if (vs.some(isOld)) out.push('old');
  return out;
}

const CRITERION_LABEL: Record<Exclude<Criterion, 'all'>, string> = {
  no_vehicle: 'Sans véhicule',
  no_photo: 'Véhicule sans photo',
  old: `Véhicule ≤ ${OLD_VEHICLE_MAX_YEAR}`,
};

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR');

export const AdminDriverCleanup: React.FC<Props> = ({ drivers, onChanged }) => {
  const [criterion, setCriterion] = useState<Criterion>('no_photo');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [deadlineDays, setDeadlineDays] = useState(DEFAULT_DEADLINE_DAYS);
  const [reminders, setReminders] = useState<Map<string, Reminder>>(new Map());
  const [busyDriverIds, setBusyDriverIds] = useState<Set<string>>(new Set());

  const loadReminders = useCallback(async () => {
    const [{ data: rem }, { data: live }] = await Promise.all([
      supabase
        .from('driver_vehicle_reminders')
        .select('driver_id, reason, deadline, sent_at')
        .order('sent_at', { ascending: false }),
      // Courses engagées : un chauffeur qui en a ne doit pas être suspendu en lot
      supabase.from('bookings').select('driver_id').in('status', ['accepted', 'in_progress']),
    ]);
    const latest = new Map<string, Reminder>();
    for (const r of (rem ?? []) as Reminder[]) if (!latest.has(r.driver_id)) latest.set(r.driver_id, r);
    setReminders(latest);
    setBusyDriverIds(new Set((live ?? []).map((b: { driver_id: string | null }) => b.driver_id).filter(Boolean) as string[]));
  }, []);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  const inStatus = useCallback(
    (d: CleanupDriver) => statusFilter === 'all' || d.status === statusFilter,
    [statusFilter],
  );

  const counts = useMemo(() => {
    const base = drivers.filter(inStatus);
    return {
      no_vehicle: base.filter((d) => criteriaOf(d).includes('no_vehicle')).length,
      no_photo: base.filter((d) => criteriaOf(d).includes('no_photo')).length,
      old: base.filter((d) => criteriaOf(d).includes('old')).length,
      all: base.length,
    };
  }, [drivers, inStatus]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return drivers.filter((d) => {
      if (!inStatus(d)) return false;
      if (criterion !== 'all' && !criteriaOf(d).includes(criterion)) return false;
      if (!q) return true;
      return `${d.firstName} ${d.lastName} ${d.email} ${d.phone ?? ''} ${d.city ?? ''}`.toLowerCase().includes(q);
    });
  }, [drivers, criterion, inStatus, search]);

  const rowsById = useMemo(() => new Map(rows.map((d) => [d.id, d])), [rows]);
  const selectedRows = [...selected].map((id) => rowsById.get(id)).filter(Boolean) as CleanupDriver[];
  const toSuspend = selectedRows.filter((d) => d.status !== 'suspended' && !busyDriverIds.has(d.id));
  const toReactivate = selectedRows.filter((d) => d.status === 'suspended');
  const toRemind = selectedRows.filter(
    (d) => d.status === 'active' && (criteriaOf(d).includes('no_vehicle') || criteriaOf(d).includes('no_photo')),
  );

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allChecked = rows.length > 0 && rows.every((d) => selected.has(d.id));
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(rows.map((d) => d.id)));

  const moderate = async (list: CleanupDriver[], action: 'suspend' | 'unsuspend') => {
    const note = action === 'suspend' ? `Tri des chauffeurs : ${CRITERION_LABEL[criterion === 'all' ? 'no_photo' : criterion]}` : undefined;
    let ok = 0;
    const failed: string[] = [];
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      setProgress(`${i + 1} / ${list.length}`);
      try {
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-moderate-user`, {
          method: 'POST',
          headers: { Authorization: await authBearer(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: d.id, role: 'driver', action, note, kind: action === 'suspend' ? 'vehicle_cleanup' : undefined }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        ok++;
      } catch {
        failed.push(`${d.firstName} ${d.lastName}`);
      }
    }
    return { ok, failed };
  };

  const run = async (action: 'suspend' | 'unsuspend') => {
    const list = action === 'suspend' ? toSuspend : toReactivate;
    if (list.length === 0) return;
    const verb = action === 'suspend' ? 'Suspendre' : 'Réactiver';
    const detail =
      action === 'suspend'
        ? 'Ils disparaissent des recherches clients mais peuvent se connecter : leur compte sera réactivé automatiquement dès que leur véhicule sera conforme (photo présente, année > 2012).'
        : 'Ils pourront de nouveau se connecter et réapparaître dans les recherches (statut précédent restauré).';
    if (!window.confirm(`${verb} ${list.length} chauffeur(s) ?\n\n${detail}`)) return;
    setBusy(true);
    try {
      const { ok, failed } = await moderate(list, action);
      await onChanged();
      await loadReminders();
      setSelected(new Set());
      window.alert(
        `${ok} compte(s) traité(s).` + (failed.length ? `\nÉchecs (${failed.length}) : ${failed.join(', ')}` : ''),
      );
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const sendReminders = async () => {
    if (toRemind.length === 0) return;
    if (
      !window.confirm(
        `Envoyer un e-mail à ${toRemind.length} chauffeur(s) pour leur demander de compléter leur véhicule ?\n\n` +
          `Échéance annoncée : ${deadlineDays} jours. Passé ce délai, leur compte pourra être suspendu.\n` +
          'Un chauffeur déjà relancé depuis moins de 7 jours sera ignoré.',
      )
    )
      return;
    setBusy(true);
    let sent = 0;
    const skipped: Record<string, number> = {};
    let failed = 0;
    try {
      const ids = toRemind.map((d) => d.id);
      for (let i = 0; i < ids.length; i += 50) {
        setProgress(`${Math.min(i + 50, ids.length)} / ${ids.length}`);
        const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/send-driver-vehicle-reminder`, {
          method: 'POST',
          headers: { Authorization: await authBearer(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ driverIds: ids.slice(i, i + 50), deadlineDays }),
        });
        if (!res.ok) {
          failed += ids.slice(i, i + 50).length;
          continue;
        }
        const r = await res.json();
        sent += r.sent?.length ?? 0;
        failed += r.failed?.length ?? 0;
        for (const s of r.skipped ?? []) skipped[s.why] = (skipped[s.why] ?? 0) + 1;
      }
      await loadReminders();
      setSelected(new Set());
      const skippedTxt = Object.entries(skipped).map(([k, n]) => `${k}: ${n}`).join(', ');
      window.alert(
        `${sent} e-mail(s) envoyé(s).` + (skippedTxt ? `\nIgnorés : ${skippedTxt}` : '') + (failed ? `\nÉchecs : ${failed}` : ''),
      );
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const tabs: { id: Criterion; label: string }[] = [
    { id: 'no_vehicle', label: 'Sans véhicule' },
    { id: 'no_photo', label: 'Véhicule sans photo' },
    { id: 'old', label: `Véhicule ≤ ${OLD_VEHICLE_MAX_YEAR}` },
    { id: 'all', label: 'Tous (revue manuelle)' },
  ];

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setCriterion(t.id);
                setSelected(new Set());
              }}
              className={`px-3 py-2 rounded-lg text-sm font-semibold ${
                criterion === t.id ? 'bg-brand text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {t.label} <span className="opacity-80">({counts[t.id]})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm text-gray-600 flex items-center gap-2">
            Statut
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as StatusFilter);
                setSelected(new Set());
              }}
              className="border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
            >
              <option value="active">Actifs</option>
              <option value="pending">En attente</option>
              <option value="suspended">Suspendus</option>
              <option value="all">Tous</option>
            </select>
          </label>
          <div className="relative flex-1 min-w-[200px]">
            <Search size={16} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Nom, e-mail, téléphone, ville…"
              className="w-full border border-gray-300 rounded-lg pl-8 pr-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <span className="text-sm text-gray-600">
            {selected.size} sélectionné(s){progress ? ` — en cours ${progress}` : ''}
          </span>
          <label className="text-sm text-gray-600 flex items-center gap-1 ml-auto">
            Échéance
            <input
              type="number"
              min={3}
              max={60}
              value={deadlineDays}
              onChange={(e) => setDeadlineDays(Math.min(60, Math.max(3, Number(e.target.value) || DEFAULT_DEADLINE_DAYS)))}
              className="w-16 border border-gray-300 rounded-lg px-2 py-1 text-sm"
            />
            jours
          </label>
          <Button onClick={sendReminders} disabled={busy || toRemind.length === 0} className="inline-flex items-center gap-1.5 text-sm px-3 py-2">
            <Mail size={14} /> Envoyer le rappel ({toRemind.length})
          </Button>
          <Button onClick={() => run('suspend')} disabled={busy || toSuspend.length === 0} className="inline-flex items-center gap-1.5 text-sm px-3 py-2 bg-red-600 text-white hover:bg-red-700">
            <ShieldOff size={14} /> Suspendre ({toSuspend.length})
          </Button>
          <Button onClick={() => run('unsuspend')} disabled={busy || toReactivate.length === 0} className="inline-flex items-center gap-1.5 text-sm px-3 py-2">
            <ShieldCheck size={14} /> Réactiver ({toReactivate.length})
          </Button>
        </div>
        {selectedRows.some((d) => busyDriverIds.has(d.id)) && (
          <p className="text-xs text-amber-700 flex items-center gap-1">
            <AlertTriangle size={14} /> Les chauffeurs avec une course acceptée ou en cours sont exclus de la suspension.
          </p>
        )}
      </div>

      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
            <tr>
              <th className="p-3 w-8">
                <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="Tout sélectionner" />
              </th>
              <th className="p-3">Chauffeur</th>
              <th className="p-3">Statut</th>
              <th className="p-3">Véhicule(s)</th>
              <th className="p-3">Critères</th>
              <th className="p-3">Rappel</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-gray-500">Aucun chauffeur pour ce filtre.</td>
              </tr>
            )}
            {rows.map((d) => {
              const rem = reminders.get(d.id);
              const overdue = rem && new Date(rem.deadline) < new Date();
              const vs = d.vehicles ?? [];
              return (
                <tr key={d.id} className={selected.has(d.id) ? 'bg-blue-50/50' : undefined}>
                  <td className="p-3">
                    <input type="checkbox" checked={selected.has(d.id)} onChange={() => toggle(d.id)} aria-label={`Sélectionner ${d.firstName} ${d.lastName}`} />
                  </td>
                  <td className="p-3">
                    <div className="font-semibold text-gray-900">{d.firstName} {d.lastName}</div>
                    <div className="text-gray-500">{d.email}</div>
                    <div className="text-gray-500">{[d.phone, d.city].filter(Boolean).join(' · ')}</div>
                    <div className="text-xs text-gray-400">Inscrit le {fmtDate(d.createdAt)}</div>
                  </td>
                  <td className="p-3">
                    <span className="px-2 py-0.5 rounded-full bg-gray-100 text-gray-700 text-xs font-semibold">{d.status}</span>
                    {busyDriverIds.has(d.id) && (
                      <div className="mt-1 text-xs text-amber-700">Course en cours</div>
                    )}
                  </td>
                  <td className="p-3">
                    {vs.length === 0 ? (
                      <span className="text-gray-400">—</span>
                    ) : (
                      <ul className="space-y-1.5">
                        {vs.map((v) => (
                          <li key={v.id} className="flex items-center gap-2">
                            {hasPhoto(v) ? (
                              <a href={v.photoUrl} target="_blank" rel="noopener noreferrer">
                                <img src={v.photoUrl} alt="" loading="lazy" className="w-14 h-10 object-cover rounded border border-gray-200" />
                              </a>
                            ) : (
                              <span className="w-14 h-10 rounded border border-dashed border-gray-300 text-[10px] text-gray-400 flex items-center justify-center">sans photo</span>
                            )}
                            <span>
                              {v.make} {v.model}
                              <span className={isOld(v) ? 'text-red-600 font-semibold' : 'text-gray-500'}> · {v.year ?? 'année ?'}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1">
                      {criteriaOf(d).map((c) => (
                        <span key={c} className="px-2 py-0.5 rounded-full bg-warning-100 text-warning-700 text-xs font-semibold">{CRITERION_LABEL[c]}</span>
                      ))}
                    </div>
                  </td>
                  <td className="p-3 text-xs">
                    {rem ? (
                      <>
                        <div>Envoyé le {fmtDate(rem.sent_at)}</div>
                        <div className={overdue ? 'text-red-600 font-semibold' : 'text-gray-500'}>
                          {overdue ? 'Échéance dépassée' : 'Échéance'} : {fmtDate(rem.deadline)}
                        </div>
                      </>
                    ) : (
                      <span className="text-gray-400">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
