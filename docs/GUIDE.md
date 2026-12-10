# Prompt & Gambling


Casino dans le navigateur, alimenté en jetons par tes sessions de code avec une IA (Claude Code ou OpenCode). Les jetons sont fictifs : aucun argent réel n'entre ni ne sort.

Adresse : http://127.0.0.1:7777 (un onglet s'ouvre directement avec `#roulette`, `#mines`, `#maison`…)

## Installation avec Podman

```sh
git clone https://github.com/WhiteMuush/prompt-and-gambling.git
cd prompt-and-gambling
./install.sh
```

Le script :

1. construit l'image (Python 3.13 slim, aucune dépendance externe) ;
2. crée un service utilisateur Quadlet qui lance le conteneur à chaque session, sur `127.0.0.1:7777` seulement ;
3. range le portefeuille dans `~/.local/share/prompt-and-gambling`, qui reste à toi sur l'hôte ;
4. ajoute les hooks et la barre d'état dans `~/.claude/settings.json` sans toucher au reste.

Le conteneur tourne sans privilèges : système de fichiers en lecture seule, aucune capacité, 128 Mo de mémoire.

Options : `CASINO_PORT=8080 ./install.sh` pour un autre port, `./install.sh --uninstall` pour tout retirer (le portefeuille est gardé). Pour mettre à jour : `git pull && ./install.sh`.

Prérequis : Podman, systemd et Python 3 sur l'hôte (les hooks Claude Code tournent hors du conteneur).

## Jeux

| Jeu | Règles | Retour au joueur |
|---|---|---|
| Machine | 3 rouleaux, jackpot progressif sur ✻✻✻ (2 % de chaque mise payante), mode Auto | environ 95,7 % hors jackpot |
| Roulette | européenne, un seul zéro, pleins, chances simples, douzaines | 97,3 % |
| Blackjack | 6 jeux, croupier reste sur 17, blackjack payé 3 pour 2, doubler, séparer une paire, assurance si As | environ 99 % |
| Vidéo poker | Jacks or Better 9/6 : on garde des cartes (clic ou touches 1 à 5), on tire une fois | environ 99,5 % avec la stratégie optimale |
| Mines | grille 5×5, de 1 à 24 mines, encaisser quand on veut | 97 % |
| Crash | le multiplicateur monte jusqu'à un point tiré d'avance, encaissement auto possible | 97 % |

Tous les tirages se font sur le serveur, jamais dans le navigateur.

## Gagner des jetons avec Claude Code

Les hooks `Stop` et `PostToolUse` de `~/.claude/settings.json` lancent `earn.py` :

- +25 par réponse terminée, +5 par outil utilisé ;
- bonus du jour de 200 à 1 000 selon le rang ;
- bonus de rang sur ces gains (jusqu'à +50 %), doublés avec le boost Claude ×2.

La barre d'état de Claude Code affiche le solde (`statusline.py`).

## La Maison

- Rangs selon le total misé : Visiteur, Habitué (5 000), Initié (25 000), Mécène (100 000), Légende (500 000). Chaque nouveau rang offre un Coffre noir.
- Boutique : tours offerts, porte-bonheur, assurance roulette, Claude ×2.
- Coffres : un Coffre de la Maison offert chaque jour, chances affichées par rareté.
- Missions du jour : 4 tirées chaque matin, un coffre offert si toutes sont réclamées.
- Thèmes et dos de cartes : ne changent que les couleurs.

## Clavier

Espace lance ou distribue. Au blackjack : T tirer, R rester, D doubler, S séparer. Échap ferme un coffre.

## Fichiers

| Fichier | Rôle |
|---|---|
| `server.py` | serveur HTTP (bibliothèque standard Python), règles des jeux, boutique |
| `wallet.py` | portefeuille partagé sous verrou, rangs, missions |
| `earn.py` | hook Claude Code |
| `statusline.py` | barre d'état Claude Code |
| `static/` | page, styles, logique d'affichage, son synthétisé |
| `data/wallet.json` | le portefeuille ; un fichier abîmé est gardé en `wallet.corrompu-*.json` |

## Commandes

```sh
systemctl --user restart prompt-and-gambling     # redémarrer
journalctl --user -u prompt-and-gambling -f      # suivre les journaux
python3 -m unittest discover tests         # lancer les tests (portefeuille jetable)
```

Pour tester sans toucher au vrai solde :

```sh
CASINO_DATA=/tmp/casino-test CASINO_PORT=7778 python3 server.py
```

## Version en ligne, entre collègues

Le dossier `online/` contient le même casino hébergé sur Cloudflare Workers, avec un classement partagé en direct. La page est la même que la version locale ; elle détecte seule qu'elle tourne en ligne.

### Ce qui protège le casino

- **Entrée sur invitation** : chaque lien ne sert qu'une fois et expire au bout de 7 jours. Le code voyage après le `#` de l'adresse, donc il n'apparaît dans aucun journal de serveur.
- **Comptes** : pseudo et mot de passe (8 caractères minimum), choisis à l'inscription. Le mot de passe est haché (PBKDF2) ; 5 erreurs d'affilée bloquent le compte 15 minutes.
- **Session** : un cookie `__Host-` protégé (`HttpOnly`, `Secure`, `SameSite=Strict`), valable 30 jours.
- **Aucun secret stocké en clair** : invitations, sessions et jetons ne sont gardés que sous forme d'empreinte SHA-256.
- **Hasard et soldes côté serveur uniquement** : un Durable Object par joueur traite ses actions une par une, donc deux onglets ne peuvent pas dépenser deux fois la même mise. Chaque mouvement de jetons est inscrit dans un journal.
- **Protections web** : contrôle d'origine sur chaque action, politique de sécurité du contenu stricte, aucune ressource externe (polices hébergées sur le site), limite de requêtes par joueur.
- **Gains d'IA** : chaque événement a un identifiant unique (les doublons sont ignorés) et un plafond de 400 événements par heure limite la triche.

### Ce qui est partagé

- Le hook n'envoie que le type d'événement : réponse terminée ou outil utilisé. Jamais les messages, le code, les fichiers ni le nom des projets.
- Les autres joueurs voient le pseudo, le solde, le rang et les gros gains (5 000 jetons nets ou plus). Rien d'autre.
- Chaque joueur peut supprimer son compte depuis Maison, Compte : tout est effacé.

### Brancher son IA

Claude Code et OpenCode sont pris en charge. Dans Maison, Compte, le bouton « Brancher mon IA » donne une commande à coller dans un terminal (valable 15 minutes, une seule fois). Rien d'autre à copier. Le script `hook.py` branche les hooks de Claude Code et installe le plugin OpenCode (`~/.config/opencode/plugins/prompt-and-gambling.js`). `python3 ~/.config/prompt-and-gambling/hook.py remove` débranche tout.

### Déployer et administrer

```sh
cd online
npm install
npx wrangler login                      # une fois
npx wrangler secret put ADMIN_TOKEN     # secret d'administration, à garder aussi dans ~/.config/prompt-and-gambling/admin.json
npx wrangler deploy
```

`~/.config/prompt-and-gambling/admin.json` contient `{"url": "https://...workers.dev", "token": "..."}` (droits 600). Ensuite :

```sh
node scripts/admin.mjs invite-admin "Toi" # ton invitation : tu pourras ensuite inviter depuis Maison, Compte
node scripts/admin.mjs invite "Prénom"   # lien d'invitation à usage unique
node scripts/admin.mjs players           # joueurs et état de leur branchement
node scripts/admin.mjs password <id>     # mot de passe oublié : en donne un provisoire
node scripts/admin.mjs revoke <id>       # coupe tous les accès d'un joueur
```

### Tests

```sh
npm test                                 # moteur des jeux (52 tests)
npx wrangler dev --port 8788 &           # serveur local, avec ADMIN_TOKEN dans .dev.vars
node test/e2e.mjs                        # 17 vérifications de bout en bout, sécurité comprise
```
