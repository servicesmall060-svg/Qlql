# Backend LomoPay pour AnxHub / AfrikaYeelen — Vercel

Deux fonctions serverless (gratuites, sans mise en veille, pas de carte bancaire requise) :

- `api/create-payment.js` — crée le paiement chez LomoPay. Les clés `pk_`/`sk_` restent ici, jamais dans le HTML.
- `api/webhook.js` — reçoit la confirmation de paiement de LomoPay (signature vérifiée) et met à jour Firebase, indépendamment du navigateur de l'acheteur.

## 1. Déployer sur Vercel

1. Crée un compte sur [vercel.com](https://vercel.com) (gratuit — connexion GitHub/GitLab/email, pas de carte pour le plan Hobby).
2. Mets ce dossier dans un dépôt Git (GitHub par ex.), puis **Import Project** sur Vercel, ou utilise la CLI :
   ```
   npm i -g vercel
   cd anxhub-lomopay-backend-vercel
   vercel --prod
   ```
3. Une fois déployé, tu obtiens une URL du style `https://anxhub-backend.vercel.app`.
   - Endpoint création : `https://anxhub-backend.vercel.app/api/create-payment`
   - Endpoint webhook : `https://anxhub-backend.vercel.app/api/webhook`

## 2. Variables d'environnement (Vercel → Project Settings → Environment Variables)

| Variable | Valeur |
|---|---|
| `LOMOPAY_PUBLIC_KEY` | `pk_live_…` (depuis le dashboard LomoPay) |
| `LOMOPAY_SECRET_KEY` | `sk_live_…` (depuis le dashboard LomoPay) |
| `LOMOPAY_WEBHOOK_URL` | `https://anxhub-backend.vercel.app/api/webhook` |
| `ALLOWED_ORIGIN` | `https://ton-site.com` (le domaine où tourne anxhub-glass-18.html) |
| `FIREBASE_PROJECT_ID` | `loukman-a5f84` |
| `FIREBASE_CLIENT_EMAIL` | depuis le fichier de clé de compte de service (voir étape 3) |
| `FIREBASE_PRIVATE_KEY` | idem — colle la clé telle quelle (Vercel gère les retours à la ligne) |
| `FIREBASE_DB_URL` | `https://loukman-a5f84-default-rtdb.firebaseio.com` |

## 3. Générer la clé de compte de service Firebase

1. [Console Firebase](https://console.firebase.google.com) → ton projet → ⚙️ *Paramètres du projet* → onglet **Comptes de service**.
2. **Générer une nouvelle clé privée** → télécharge le fichier JSON.
3. Dans ce JSON : `project_id` → `FIREBASE_PROJECT_ID`, `client_email` → `FIREBASE_CLIENT_EMAIL`, `private_key` → `FIREBASE_PRIVATE_KEY`.
4. ⚠️ Ne commite jamais ce fichier JSON dans Git — seules les 3 valeurs vont dans les variables d'environnement Vercel.

## 4. Webhook côté LomoPay

Rien à configurer manuellement dans le dashboard LomoPay : `create-payment.js` envoie déjà `webhook_url` à chaque paiement créé, donc LomoPay l'utilise automatiquement. Tu peux quand même le renseigner en filet de sécurité dans le dashboard si tu veux.

## 5. Règles de sécurité Firebase à ajouter

Le webhook utilise le SDK Admin (il contourne les règles), mais il faut protéger `orders_index` et `webhook_events` contre les clients :

```json
{
  "rules": {
    "orders_index": {
      "$ref": {
        ".read": false,
        ".write": "auth != null && newData.child('uid').val() === auth.uid"
      }
    },
    "webhook_events": {
      ".read": false,
      ".write": false
    }
  }
}
```

## 6. Côté site (anxhub-glass-18.html)

Renseigne `BACKEND_URL` avec `https://anxhub-backend.vercel.app` (voir commentaire dans le fichier HTML, section "PAIEMENT LOMOPAY"). Rien d'autre à changer.
