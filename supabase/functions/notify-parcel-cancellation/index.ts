import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { adminClient, jsonResponse, requireUser } from '../_shared/auth.ts'
import { sendExpoPush } from '../_shared/expoPush.ts'
import {
  renderEmail, greeting, paragraph, infoCard, notice, FROM_EMAIL,
} from '../_shared/emailLayout.ts'

/**
 * Prévient les transporteurs concernés quand un client annule sa demande de colis.
 *
 * Corps : { requestId }. Appelée par l'app juste après l'annulation (le client lui-même, ou un administrateur).
 *
 *  - Annulation AVANT acceptation (aucune offre retenue) : tous les transporteurs qui avaient fait une offre.
 *  - Annulation APRÈS acceptation : uniquement le transporteur retenu (les autres avaient déjà été écartés).
 *
 * La demande doit déjà être « cancelled » en base : rien n'est envoyé sinon. cancellation_notified_at empêche
 * un second envoi si l'appel est répété.
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')

async function sendEmail(to: string, subject: string, html: string) {
  if (!RESEND_API_KEY) throw new Error('RESEND_API_KEY manquante')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM_EMAIL, to: [to], subject, html }),
  })
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`)
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  const caller = await requireUser(req, corsHeaders)
  if (caller instanceof Response) return caller

  try {
    const { requestId } = (await req.json()) ?? {}
    if (typeof requestId !== 'string') return jsonResponse(corsHeaders, 400, { success: false, error: 'invalid_body' })

    const db = adminClient()
    const { data: request } = await db
      .from('parcel_quote_requests')
      .select('id, client_id, status, desired_date, departure_address, arrival_address, accepted_proposal_id, cancellation_notified_at')
      .eq('id', requestId)
      .maybeSingle()

    if (!request) return jsonResponse(corsHeaders, 404, { success: false, error: 'not_found' })
    if (request.client_id !== caller.user.id && !caller.isAdmin) {
      return jsonResponse(corsHeaders, 403, { success: false, error: 'forbidden' })
    }
    if (request.status !== 'cancelled') return jsonResponse(corsHeaders, 409, { success: false, error: 'not_cancelled' })
    if (request.cancellation_notified_at) return jsonResponse(corsHeaders, 200, { success: true, alreadyNotified: true })

    const afterAcceptance = !!request.accepted_proposal_id
    let query = db.from('parcel_quote_proposals').select('id, driver_id, drivers(first_name, email, push_token)').eq('request_id', requestId)
    query = afterAcceptance ? query.eq('id', request.accepted_proposal_id) : query
    const { data: proposals } = await query

    const dateText = new Date(request.desired_date).toLocaleDateString('fr-FR')
    const rows = [
      { label: 'Départ', value: request.departure_address },
      { label: 'Arrivée', value: request.arrival_address },
      { label: 'Date souhaitée', value: dateText },
    ]

    const seen = new Set<string>()
    let notified = 0
    for (const p of proposals ?? []) {
      if (seen.has(p.driver_id)) continue
      seen.add(p.driver_id)
      const driver = (p as { drivers: { first_name: string | null; email: string | null; push_token: string | null } | null }).drivers
      if (!driver) continue

      const title = afterAcceptance ? 'Envoi de colis annulé par le client' : 'Demande de colis annulée'
      const intro = afterAcceptance
        ? "Le client a annulé la demande dont vous aviez été retenu. Vous n'avez plus à effectuer ce transport, et cette course ne compte plus dans votre quota."
        : "Le client a annulé cette demande de colis : votre offre est sans suite."

      await sendExpoPush(driver.push_token, {
        title: afterAcceptance ? '⚠️ Colis annulé' : 'Demande de colis annulée',
        body: afterAcceptance
          ? `Le client a annulé l'envoi ${request.departure_address} → ${request.arrival_address}.`
          : `Votre offre ${request.departure_address} → ${request.arrival_address} est sans suite.`,
        data: { type: 'parcel_request_cancelled', requestId, afterAcceptance },
      })

      if (driver.email) {
        try {
          await sendEmail(
            driver.email,
            `TuniDrive — ${title}`,
            renderEmail({
              title,
              preheader: intro,
              body: [
                greeting(driver.first_name ?? ''),
                paragraph(intro),
                infoCard('Envoi concerné', rows, afterAcceptance ? 'warning' : 'neutral'),
                notice('Aucune action n\'est nécessaire de votre part.', 'info'),
              ].join(''),
            }),
          )
        } catch (e) {
          console.error('notify-parcel-cancellation email', e)
        }
      }
      notified++
    }

    await db.from('parcel_quote_requests').update({ cancellation_notified_at: new Date().toISOString() }).eq('id', requestId)
    return jsonResponse(corsHeaders, 200, { success: true, notified })
  } catch (error) {
    console.error('notify-parcel-cancellation', error)
    return jsonResponse(corsHeaders, 500, { success: false, error: 'internal_error' })
  }
})
