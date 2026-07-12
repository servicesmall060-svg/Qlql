// Backend LomoPay pour AnxHub / AfrikaYeelen — déploiement Render
// Deux routes :
//   POST /api/create-payment  → crée le paiement chez LomoPay (clé secrète ici, jamais côté client)
//   POST /api/webhook         → reçoit la confirmation signée de LomoPay, met à jour Firebase

const express = require('express');
const crypto = require('crypto');
const admin = require('firebase-admin');

const app = express();
const PORT = process.env.PORT || 3000;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '*';

// ── CORS simple ──
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

// ── Firebase Admin (une seule fois) ──
function getDb() {
  if (!admin.apps.length) {
    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
        privateKey: (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n')
      }),
      databaseURL: process.env.FIREBASE_DB_URL
    });
  }
  return admin.database();
}

// Petite route de vérification que le service tourne (utile pour Render + pour éviter la mise en veille)
app.get('/', (req, res) => res.status(200).send('anxhub-lomopay-backend OK'));
app.get('/api/health', (req, res) => res.status(200).json({ ok: true }));

/* ═══════════════ POST /api/create-payment ═══════════════ */
app.post('/api/create-payment', express.json(), async (req, res) => {
  const { amount, currency, description, external_reference, return_url, customer_email, customer_name } = req.body || {};

  if (!amount || Number(amount) <= 0) {
    return res.status(400).json({ success: false, error: 'invalid_amount' });
  }
  if (!external_reference) {
    return res.status(400).json({ success: false, error: 'missing_external_reference' });
  }

  try {
    const lomoRes = await fetch('https://lomopay.net/api/v1/payments.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Public-Key': process.env.LOMOPAY_PUBLIC_KEY,
        'X-Secret-Key': process.env.LOMOPAY_SECRET_KEY
      },
      body: JSON.stringify({
        amount,
        currency: currency || 'XOF',
        description,
        external_reference,
        return_url,
        webhook_url: process.env.LOMOPAY_WEBHOOK_URL, // ex: https://anxhub-backend.onrender.com/api/webhook
        customer_email,
        customer_name
      })
    });

    const json = await lomoRes.json();

    if (!json || !json.success || !json.data) {
      return res.status(400).json({ success: false, error: 'lomopay_error', details: json });
    }

    return res.status(200).json({
      success: true,
      checkout_url: json.data.checkout_url,
      id: json.data.id
    });
  } catch (e) {
    console.error('create-payment error', e);
    return res.status(500).json({ success: false, error: 'server_error' });
  }
});

/* ═══════════════ POST /api/webhook ═══════════════
   Important : on garde le corps BRUT (pas de express.json() ici) pour
   pouvoir vérifier la signature HMAC exactement sur les octets reçus. */
app.post('/api/webhook', express.raw({ type: '*/*' }), async (req, res) => {
  const rawBody = req.body; // Buffer, grâce à express.raw()

  const sk = process.env.LOMOPAY_SECRET_KEY;
  const expected = 'sha256=' + crypto.createHmac('sha256', sk).update(rawBody).digest('hex');
  const received = req.headers['x-lomopay-signature'] || '';
  const validSig =
    expected.length === received.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received));

  if (!validSig) {
    console.warn('Webhook LomoPay : signature invalide');
    return res.status(401).send('invalid signature');
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch (e) {
    return res.status(400).send('invalid json');
  }

  const eventId = payload.id;
  const data = payload.data || {};
  const extRef = data.external_reference;
  const status = data.status; // 'completed' | 'failed' | 'pending'

  if (!extRef || !eventId) {
    return res.status(200).send('ok, nothing to process');
  }

  try {
    const db = getDb();

    // Anti-doublon : LomoPay peut renvoyer le même événement plusieurs fois
    const evRef = db.ref('webhook_events/' + eventId);
    const evSnap = await evRef.once('value');
    if (evSnap.exists()) {
      return res.status(200).send('duplicate, ok');
    }
    await evRef.set({ receivedAt: Date.now(), status, extRef });

    const idxSnap = await db.ref('orders_index/' + extRef).once('value');
    const idx = idxSnap.val();
    if (!idx || !idx.uid || !idx.orderKey) {
      console.warn('Webhook LomoPay : aucune commande locale pour', extRef);
      return res.status(200).send('ok, no matching order');
    }

    const orderRef = db.ref(`orders/${idx.uid}/${idx.orderKey}`);
    const orderSnap = await orderRef.once('value');
    const order = orderSnap.val() || {};

    if (status === 'completed') {
      if (order.status !== 'paid') {
        await orderRef.update({
          status: 'paid',
          paidAt: Date.now(),
          lomopayId: data.transaction_id || null
        });
        const ptsRef = db.ref('users/' + idx.uid + '/points');
        const ptsSnap = await ptsRef.once('value');
        const curPts = ptsSnap.val() || 0;
        await ptsRef.set(curPts + Math.floor(Number(data.amount || 0) / 100));
      }
    } else if (status === 'failed') {
      await orderRef.update({ status: 'failed' });
    }

    return res.status(200).send('ok');
  } catch (e) {
    console.error('webhook error', e);
    return res.status(500).send('server error'); // LomoPay retentera plus tard
  }
});

app.listen(PORT, () => console.log(`anxhub-lomopay-backend en écoute sur le port ${PORT}`));
