# Envoi direct
Envoi de fichiers entre un téléphone et un ordinateur, dans les deux sens, directement (WebRTC).

## Tester sur votre ordinateur
    npm install
    npm run dev        # puis ouvrir http://localhost:8787

## Mettre en ligne (compte Cloudflare gratuit)
    npx wrangler login
    npm run deploy     # affiche l'adresse https à ouvrir sur l'ordinateur

## Limites de ce prototype
- Pas de serveur relais (TURN) : certains réseaux mobiles bloqueront la connexion.
- Le fichier reçu est gardé en mémoire jusqu'à l'enregistrement : éviter les vidéos de plusieurs Go.
- Une coupure oblige à renvoyer le fichier.
