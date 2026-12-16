# Envoi direct
Envoi de fichiers entre un téléphone et un ordinateur, dans les deux sens, directement (WebRTC).

## Essayer en local
    npm run dev        # puis ouvrir http://localhost:8787

## Mettre en ligne sur Vercel
1. Sur https://vercel.com/new, importer ce dépôt (Framework : Other), puis Deploy.
2. Dans le projet : onglet Storage, ajouter « Upstash for Redis » (offre gratuite) et le relier au projet.
3. Onglet Deployments : Redeploy, pour prendre en compte la base.

## Limites de ce prototype
- Pas de serveur relais (TURN) : certains réseaux mobiles bloqueront la connexion.
- Le fichier reçu est gardé en mémoire : éviter les vidéos de plusieurs Go.
- Une coupure oblige à renvoyer le fichier.
- L'offre gratuite « Hobby » de Vercel est réservée à un usage non commercial.
