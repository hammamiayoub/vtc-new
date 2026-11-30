import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { adminClient, jsonResponse, requireAdmin } from '../_shared/auth.ts'
import {
  renderEmail, greeting, paragraph, notice, bulletList, button, esc,
  FROM_EMAIL, SUPPORT_EMAIL, SITE_URL,
} from '../_shared/emailLayout.ts'

/**
 * Rappel envoyé aux chauffeurs sans véhicule ou dont le véhicule n'a pas de photo.
 *
 * Corps : { driverIds: string[], deadlineDays?: number }  (administrateur uniquement)
 *
 * Tout est revérifié ici (le navigateur n'est pas digne de confiance) : seul un chauffeur « active » qui est
 * réellement sans véhicule, ou sans photo de véhicule, reçoit l'e-mail. Un chauffeur déjà relancé depuis moins
 * de 7 jours est ignoré. Chaque envoi est tracé dans driver_vehicle_reminders.
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')
const MAX_BATCH = 100
const MIN_DAYS_BETWEEN_REMINDERS = 7

function buildEmail(firstName: string, reason: 'no_vehicle' | 'no_photo', deadline: Date) {
  const deadlineText = deadline.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
  const problem = reason === 'no_vehicle'
    ? "Aucun véhicule n'est enregistré sur votre compte chauffeur TuniDrive."
    : "Le véhicule enregistré sur votre compte chauffeur TuniDrive n'a pas de photo."
  const todo = reason === 'no_vehicle'
    ? 'Ajoutez votre véhicule (marque, modèle, année, plaque) <strong>avec une photo nette</strong>.'
    : 'Ajoutez une <strong>photo nette</strong> de votre véhicule.'

  return renderEmail({
    title: 'Complétez votre véhicule avant la suspension de votre compte',
    preheader: `Action requise avant le ${deadlineText} pour continuer à recevoir des courses.`,
    body: [
      greeting(firstName),
      paragraph(esc(problem)),
      paragraph(
        'Les clients voient la photo du véhicule avant de réserver : sans elle, votre profil n\'est pas proposé dans les meilleures conditions.',
      ),
      notice(
        `<strong>À faire avant le ${esc(deadlineText)}</strong>${bulletList([
          'Ouvrez l\'application TuniDrive ou votre tableau de bord chauffeur.',
          todo,
          'Enregistrez : c\'est tout.',
        ])}Passé cette date, <strong>votre compte sera suspendu</strong> et vous n\'apparaîtrez plus dans les recherches des clients. Vous pourrez toujours vous connecter : votre compte sera <strong>réactivé automatiquement</strong> dès que votre véhicule sera complet.`,
        'warning',
      ),
      button('Compléter mon véhicule', `${SITE_URL}/dashboard`),
      paragraph(
        `Une question ? Écrivez-nous à <a href="mailto:${SUPPORT_EMAIL}" style="color:#111827;">${SUPPORT_EMAIL}</a>.`,
      ),
    ].join(''),
  })
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const admin = await requireAdmin(req, corsHeaders)
  if (admin instanceof Response) return admin

  try {
    if (!RESEND_API_KEY) return jsonResponse(corsHeaders, 500, { success: false, error: 'email_not_configured' })

    const { driverIds, deadlineDays } = (await req.json()) ?? {}
    if (!Array.isArray(driverIds) || driverIds.length === 0 || driverIds.length > MAX_BATCH ||
        driverIds.some((id) => typeof id !== 'string')) {
      return jsonResponse(corsHeaders, 400, { success: false, error: 'invalid_body' })
    }
    const days = Number.isInteger(deadlineDays) && deadlineDays >= 3 && deadlineDays <= 60 ? deadlineDays : 14
    const deadline = new Date(Date.now() + days * 86_400_000)

    const db = adminClient()
    const { data: drivers, error: dErr } = await db
      .from('drivers')
      .select('id, first_name, email, status')
      .in('id', driverIds)
      .is('deleted_at', null)
    if (dErr) throw dErr

    const { data: vehicles, error: vErr } = await db
      .from('vehicles')
      .select('driver_id, photo_url')
      .in('driver_id', driverIds)
      .is('deleted_at', null)
    if (vErr) throw vErr

    const since = new Date(Date.now() - MIN_DAYS_BETWEEN_REMINDERS * 86_400_000).toISOString()
    const { data: recent } = await db
      .from('driver_vehicle_reminders')
      .select('driver_id')
      .in('driver_id', driverIds)
      .gte('sent_at', since)
    const recentlyReminded = new Set((recent ?? []).map((r: { driver_id: string }) => r.driver_id))

    const sent: string[] = []
    const skipped: { id: string; why: string }[] = []
    const failed: { id: string; why: string }[] = []

    for (const d of drivers ?? []) {
      const own = (vehicles ?? []).filter((v: { driver_id: string }) => v.driver_id === d.id)
      const reason: 'no_vehicle' | 'no_photo' | null = own.length === 0
        ? 'no_vehicle'
        : own.every((v: { photo_url: string | null }) => !v.photo_url) ? 'no_photo' : null

      if (d.status !== 'active') { skipped.push({ id: d.id, why: 'not_active' }); continue }
      if (!reason) { skipped.push({ id: d.id, why: 'vehicle_ok' }); continue }
      if (!d.email) { skipped.push({ id: d.id, why: 'no_email' }); continue }
      if (recentlyReminded.has(d.id)) { skipped.push({ id: d.id, why: 'recently_reminded' }); continue }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: FROM_EMAIL,
          to: [d.email],
          subject: 'TuniDrive — Complétez votre véhicule avant la suspension de votre compte',
          html: buildEmail(d.first_name ?? '', reason, deadline),
        }),
      })
      if (!res.ok) {
        console.error('Resend error', res.status, await res.text())
        failed.push({ id: d.id, why: `resend_${res.status}` })
        continue
      }
      await db.from('driver_vehicle_reminders').insert({
        driver_id: d.id,
        reason,
        deadline: deadline.toISOString(),
        sent_by: admin.user.id,
      })
      sent.push(d.id)
    }

    return jsonResponse(corsHeaders, 200, { success: true, deadline: deadline.toISOString(), sent, skipped, failed })
  } catch (error) {
    console.error('send-driver-vehicle-reminder', error)
    return jsonResponse(corsHeaders, 500, { success: false, error: 'internal_error' })
  }
})
