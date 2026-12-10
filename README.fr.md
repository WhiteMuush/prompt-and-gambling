![Prompt & Gambling](docs/media/banner.png)

<p align="center">
  <b>Ton IA écrit le code. Toi, tu passes aux tables.</b><br>
  <a href="README.md">English</a> · <a href="docs/GUIDE.md">Guide complet</a> · <a href="#-à-vous-de-jouer">Jouer</a>
</p>

---

Tu demandes un refactor à Claude Code ou OpenCode. Il réfléchit, lance quelques outils, répond.
Pendant ce temps, **les jetons tombent dans ton portefeuille**. Le soir, tu as une pile,
et six tables qui t'attendent.

Puis vient le vendredi, et le classement dit à tout le monde qui a le plus prompté.

> 🎲 **Jetons fictifs uniquement.** Rien à acheter, rien à retirer. Juste un jeu.

## 🪙 Comment on gagne

| Ton IA... | Tu gagnes |
|---|---|
| termine une réponse | **+25** jetons |
| utilise un outil (édition, recherche, commande...) | **+5** jetons |
| sert pour la première fois de la journée | bonus du jour, **200 à 1 000** |

Les rangs augmentent chaque gain, jusqu'à **+50 %**. Un plafond par jour garde le jeu juste :
un script qui simule des événements ne bat jamais un vrai gros utilisateur.

Ton solde s'affiche dans la barre d'état de Claude Code : `🎰 12 450 Habitué`

## 🎰 Les tables

<table>
<tr>
<td width="50%"><img src="docs/media/slots.gif" alt="Machine à sous"><br>
<b>Machine.</b> Trois rouleaux, un jackpot progressif nourri par chaque mise, et un mode auto pour les flemmards.</td>
<td width="50%"><img src="docs/media/roulette.gif" alt="Roulette"><br>
<b>Roulette.</b> Européenne, un seul zéro. Pose tes jetons sur des numéros, des couleurs, des douzaines, et regarde la bille.</td>
</tr>
<tr>
<td><img src="docs/media/blackjack.gif" alt="Blackjack"><br>
<b>Blackjack.</b> Six jeux de cartes, partage, double, assurance. Le blackjack paie 3 pour 2.</td>
<td><img src="docs/media/crash.gif" alt="Crash"><br>
<b>Crash.</b> Le multiplicateur monte... et monte... encaisse avant le crash. Ou pas.</td>
</tr>
</table>

Et aussi le **Vidéo poker** (Jacks or Better, jusqu'à ×800 pour une quinte flush royale) et **Mines**
(25 cases, tu choisis le danger, chaque case sûre fait monter le gain).

Chaque table a un bouton **Règles** : trois lignes simples, sans jargon.
Tous les tirages se font sur le serveur avec un hasard cryptographique : rien à trafiquer dans la page.

## 🏠 La Maison

Les jetons sont faits pour être dépensés.

<p align="center">
  <img src="docs/media/chest.gif" width="64%" alt="Ouverture d'un coffre">
  <img src="docs/media/mobile.gif" width="23%" alt="Sur téléphone">
</p>

- **Rangs** de Visiteur à Légende, selon combien tu joues.
- **Coffres** ouverts sur un rouleau qui défile, chances affichées. Un coffre offert par jour.
- **Missions du jour**, quatre nouvelles chaque matin.
- **Boosts** : tours gratuits, porte-bonheur, assurance roulette, gains d'IA ×2.
- **Thèmes et dos de cartes**, certains seulement dans les coffres.

Marche aussi bien sur téléphone : pas de défilement, pas d'appli.

## 🏆 Entre collègues

![Classement en direct](docs/media/leaderboard.png)

Héberge un casino pour ton équipe sur l'**offre gratuite de Cloudflare** :

1. Tu le déploies et tu ouvres ton lien d'organisateur.
2. Dans *Maison, Compte*, un bouton crée un **lien d'invitation** par collègue.
3. Ils choisissent un pseudo et un mot de passe, cliquent sur *Brancher mon IA*, collent une commande. C'est tout.

Le classement bouge en direct, et les gros gains s'affichent pour tout le monde.

**Privé par conception.** Les hooks n'envoient que *« réponse terminée »* ou *« outil utilisé »*,
jamais tes messages, ton code ni tes fichiers. Sur invitation, mots de passe hachés, un portefeuille
par joueur côté serveur, en-têtes de sécurité stricts. Détails dans [SECURITY.md](SECURITY.md).

## 🕹 À vous de jouer

**Seul, sur ta machine** (Python 3, aucune dépendance) :

```bash
git clone https://github.com/WhiteMuush/prompt-and-gambling.git
cd prompt-and-gambling && python3 server.py
# puis ouvre http://127.0.0.1:7777
```

**Seul, toujours allumé** (Podman + systemd, hooks Claude Code inclus) :

```bash
./install.sh
```

**En équipe** :

```bash
cd online && npm ci
npx wrangler login && npx wrangler secret put ADMIN_TOKEN && npx wrangler deploy
node scripts/admin.mjs invite-admin "Toi"
```

Tout le reste est dans le [guide complet](docs/GUIDE.md).

## 🤝 Contribuer

Nouveau jeu, nouvel outil d'IA, interface en anglais ? Les PR sont les bienvenues, voir [CONTRIBUTING.md](CONTRIBUTING.md).
Une faille de sécurité ? Signale-la en privé, voir [SECURITY.md](SECURITY.md).

---

<p align="center">
  <a href="LICENSE">MIT</a> · fait par <a href="https://linktr.ee/melvinpetit">Melvin PETIT</a><br>
  <sub>Ce n'est pas un service de jeux d'argent. Si le jeu d'argent réel pose problème, à toi ou à un proche, <a href="https://www.joueurs-info-service.fr">de l'aide existe</a>.</sub>
</p>
