# plan-run — ontwerpkeuzes en waarom

Dit document hoort bij het voorstel voor `SKILL.md` + `scripts/`. Het legt uit
*waarom* de skill zo in elkaar zit, zodat een agent (Cursor) hem kan bijwerken
zonder de bedoeling kapot te maken.

## 1. Een kort contract bovenaan, details eronder

De skill begint met vier regels ("Core contract") en zegt: twijfel → val terug
op deze vier.

**Waarom:** een model volgt een lange regelset slechter dan een korte. Hoe meer
losse regels, hoe vaker er één over het hoofd wordt gezien of twee regels
elkaar tegenspreken. In vorige versies zaten zulke tegenspraken (L2 "optional"
vs. verplicht, twee retry-tellers). Met een klein contract als scheidsrechter
blijft gedrag in randgevallen voorspelbaar. Nieuwe regels toevoegen? Eerst
checken of ze uit het contract volgen; zo ja, dan zijn ze vaak overbodig.

## 2. Mechaniek in scripts, niet in prose

Snapshots gaan via `scripts/snapshot.sh` / `.ps1`. De skill verbiedt
`GIT_INDEX_FILE` zelf te zetten.

**Waarom:** git-plumbing die een model uit een codeblok overtypt gaat stil mis.
Concreet in eerdere versies:
- `.git/plan-run-idx` faalt in een submodule (`.git` is daar een bestand);
- een geëxporteerde `GIT_INDEX_FILE` die niet wordt opgeruimd laat latere
  `git add`/`commit` (ook van `atomic-commit`) tegen de tijdelijke index
  draaien.

Een script wordt één keer goed gemaakt en getest. Het is getest op: submodule,
staged werk van de gebruiker blijft ongemoeid, geen env-lek (bash + PowerShell),
geen achtergebleven index-bestanden, `drop` ruimt op, `git log --all` blijft werken.

## 3. Snapshots als refs naar trees

Elke snapshot wordt vastgezet als `refs/plan-run/<plan>/<label>` (een tree, geen
commit).

**Waarom:**
- **Per-wave diff:** `git diff w1 w2` toont precies wat in wave 2 gebeurde, ook
  zonder commits tussendoor.
- **`w0` = snapshot bij `klaar`, niet `HEAD`.** Dan valt bestaand werk van de
  gebruiker (dirty/staged) buiten elke wave-diff en wordt het nooit als
  "onverwacht" gezien. In de test: gestaged `staged.txt` stond in `w0` en dus
  niet in de diff `w0→w1`.
- **gc-veilig:** losse trees worden na ~2 weken door `git gc` opgeruimd; een ref
  voorkomt dat bij een plan dat lang stil ligt.
- **Tree i.p.v. commit:** een commit-ref zou in `git log --all` en grafische
  history verschijnen. Een tree-ref niet.
- **Herstel:** een worker die iets kapotmaakt kan per bestand terug met
  `git checkout refs/plan-run/<plan>/wN -- <pad>`, zonder WIP-commits.

## 4. Geen `wip-per-wave`-modus

Commits gebeuren alleen aan het eind, per vooraf vastgelegde commit unit.

**Waarom:** WIP-commits per wave botsen met atomaire commits per logische
wijziging. Samenvoegen vraagt squash/rebase, en dat is destructief, kan niet
interactief in de agent-omgeving en zou een extra gate nodig hebben. De twee
redenen om WIP te willen (veilig hervatten, kunnen terugdraaien) worden al
gedekt door de snapshot-refs. Minder modi = minder vertakkingen in de skill.

## 5. Commit units staan in het plan

Elke taak hoort bij precies één unit; twee taken op hetzelfde bestand = zelfde
unit, serieel.

**Waarom:** aan het eind splitsen op bestandsniveau werkt alleen als units
geen bestanden delen. Hunk-splitsen achteraf is foutgevoelig. Door dit in de
planfase vast te leggen, wordt de commit-gate een formaliteit in plaats van een
puzzel.

## 6. Gates: commit altijd; plan bij L, bij M alleen met open vragen

**Waarom:** een plan-gate is alleen nuttig als jouw antwoord iets kan
veranderen. Bij M zonder open punten of aangenomen beslissingen voegt `klaar`
weinig toe: het plan wordt getoond en de run start meteen ("stop" onderbreekt).
Dat is veilig omdat snapshots per wave alles terugdraaibaar houden en er niets
gecommit wordt zonder de commit-gate. Bij L blijft de gate: een verkeerd plan
kan daar schade doen vóór je het ziet (migratie gedraaid, rechtenfout).
Blijkt werk onderweg groter of riskanter (S → M/L, M → L), dan stopt de run en
komt de gate alsnog. Verder: "ok" of "ga door" wordt in gesprekken ook gebruikt voor "ik heb het
gelezen". Een gate die opengaat op een vaag woord is geen gate. Stil negeren
geeft frustratie, dus vraagt de parent één keer: "Bedoel je `klaar`?". Geen
tweede gate voor de takentabel: die zat al in het plan dat is goedgekeurd.

## 7. Tiers bepalen de ceremonie

S = geen plan, geen workers. L = altijd L2.

**Waarom:** de grootste kost van zo'n workflow is overhead bij kleine klussen.
Bij S is de parent sneller dan het briefen van een worker en de reconcile
daarna. Bij L (auth, tenancy, schema) is een review altijd nodig: de L2-triggers
zijn precies de definitie van L, dus "optioneel" was een tegenspraak. Een S die
groter blijkt wordt nooit stil opgewaardeerd, want dan zou de plan-gate
omzeild worden.

## 8. Wat een worker rapporteert is een bewering

De parent doet de reconcile zelf vanaf de diff: pad ∈ Files, acceptatie per
criterium, L0 opnieuw draaien als dat goedkoop is.

**Waarom:** goedkope/snelle worker-modellen rapporteren te optimistisch
("tests pass" zonder ze gedraaid te hebben). Doordat alleen diff + exit codes
tellen, kan een goedkoop model veilig het werk doen en hoeft het dure model
alleen te controleren. Eerst `--stat`, dan gerichte patches: zo blijft de
context van de parent klein bij grote runs.

**Onverwacht pad in de diff:** lijkt het van de worker → follow-up taak; lijkt
het van de gebruiker → vragen, nooit terugdraaien. De gebruiker kan tijdens een
run gewoon doorwerken.

## 9. Eén plan = één repo

**Waarom:** in een monorepo met submodules heeft elke repo z'n eigen HEAD,
index en snapshots. Eén baseline over twee repos klopt nooit. De submodule-bump
in de parent-repo is in dit project al een eigen chore-commit; de skill sluit
daarop aan.

## 10. `.plans/` via `.git/info/exclude`

**Waarom:** het moet niet in reconcile of commits opduiken, maar een regel in
`.gitignore` is zelf een repo-wijziging die door de commit-gate moet.
`info/exclude` is lokaal en heeft geen commit nodig. `git rev-parse --git-path
info/exclude` geeft het juiste pad, ook in submodules.

## 11. Eén retry-regel

Per taak 1 retry; L1 rood aan het eind → max 2 fix-rondes; fix-taken zijn gewone
taken.

**Waarom:** twee tellers die door elkaar lopen leveren gedrag op dat niemand
kan voorspellen. Na de limiet beslist de mens: herhaald falen wijst meestal op
een fout plan, niet op een slechte worker.

## 12. Projectspecifiek hoort niet in de skill

Geen `restaurantId`, geen vaste test-commando's. De skill verwijst naar
`CLAUDE.md`/`AGENTS.md` voor check-commando's, commit-taal en tenancy-keys.

**Waarom:** de skill staat globaal (`~/.cursor/skills`) en geldt ook voor andere
repos. Projectkennis op twee plekken loopt uit elkaar.

## 13. L1 tussen waves = alleen typecheck

**Waarom:** een volledige L1 na elke wave is duur (lint, tests, size). Helemaal
niets tussendoor betekent dat wave 3 doorbouwt op typefouten uit wave 2 en de
fout pas aan het eind, op de verkeerde plek, opduikt. Typecheck is goedkoop en
vangt juist dat risico. Alleen als de volgende wave van deze afhangt.

## 14. Modelroutering in drie regels

**Waarom:** de oude topologie-tabel was te lang, maar helemaal weglaten maakt
de parent defensief: alles op het duurste model. Drie regels houden de
kostenbesparing (snel model voor zoeken en mechanisch werk) en geven bij
twijfel de veilige keuze. Goedkope modellen zijn hier veilig omdat de parent
alles vanaf de diff controleert (punt 8).

## 15. Test-snapshotbestanden in Files; script-fallback

- `__snapshots__/*.snap` hoort in Files: een worker die een snapshot-test
  toevoegt schrijft dat bestand, en anders overtreedt hij "edit only Files" of
  ziet reconcile een onverwacht pad. (Dit gaat over vitest/jest-snapshots, niet
  over de plan-run-refs; workers raken die nooit aan.)
- Script niet gevonden → stoppen en vragen. Het risico is niet het zoeken, maar
  dat de parent dan zelf git-plumbing gaat improviseren — precies de fouten die
  de scripts voorkomen (punt 2).

## 16. Twee ports: Cursor en Claude Code

Dezelfde workflow staat in `~/.cursor/skills/plan-run` en
`~/.claude/skills/plan-run`. Alleen deze verschillen horen er te zijn:

| | Cursor | Claude Code |
|---|---|---|
| Subagent-tool | `Task` | `Agent` |
| Zoeken / werker | `explore` / `generalPurpose` | `Explore` / `general-purpose` |
| Modellen | `composer-2.5-fast` / `inherit` | `haiku` / `sonnet` / `opus` (nooit Fable) |
| Plan-modus niet gebruiken | Cursor Plan mode | `EnterPlanMode` |
| L2 op verzoek | `bugbot` / `security-review` | `/code-review` / `/security-review` |
| Script | `.ps1` (PowerShell) | `.sh` (Bash-tool = Git Bash) |

Claude Code-specifiek: geen `isolation: "worktree"` voor workers — hun
wijzigingen zouden buiten de checkout vallen die de snapshots zien.

Workflowregels (contract, tiers, waves, reconcile, retry, commit units) worden
in beide gelijk gehouden. Scripts en dit document zijn identiek.

---

## 17. `diffcheck` — grootte en secrets in één script

Eén aanroep bij Completion: diffgrootte zonder lockfiles en test-snapshots
(LARGE = >500 regels of >10 bestanden → L2-trigger voor M) en een
secrets-scan op toegevoegde regels (keys, tokens, private keys, wachtwoorden in
connection strings of letterlijke toewijzingen; lockfiles overgeslagen,
env/template-verwijzingen genegeerd). Twee korte blokken uitvoer, waarden
gemaskeerd. `.sh` en `.ps1` geven identieke uitvoer en exitcodes.

**Waarom:** "large diff" zonder getal was een gevoelskwestie; lockfiles en
snapshots blazen regeltellingen op zonder risico. Een secret in een commit is
na een push onomkeerbaar, en de check kost 0 modeltokens. Punt 2: de parent
moet de git/awk hiervoor niet improviseren. 500 i.p.v. de gangbare ~400 voor
menselijke review: de reviewer is een model en risicogebieden triggeren L2 al
los; grootte is alleen een vangnet.
Ook: `snapshot.sh`/`.ps1` doen `git add` met `core.safecrlf=false`, zodat
CRLF-waarschuwingen per bestand de context van de parent niet vullen (inhoud
ongewijzigd).

## 18. Korte projectregels

Workers lezen `AGENTS.md`/`CLAUDE.md` eerst, dus de omvang betaal je per
worker. Houd ze bij regels (≤150 regels); geschiedenis en fase-logs horen in
git of docs. De parent meldt het alleen; aanpassen is aan de gebruiker.

## 19. Bekeken en afgewezen ideeën (Adaptr-experiment)

Uit de eerdere Adaptr-CLI (eigen harness) zijn diff-drempel, secrets-scan en
de waarschuwing voor lange AGENTS.md overgenomen (punten 17–18). De pi-port
heeft daarnaast output-trimming en een context-signaal (zie pi `WHY.md`).
Afgewezen, niet opnieuw toevoegen zonder nieuw bewijs:
- modellen per rol kiezen op catalogusprijs/context (prijs ≠ kwaliteit);
- auto-fix-lus tot 3 pogingen op hetzelfde model (zelfde blinde vlekken);
- subagent hard afbreken op token-/stapbudget (werk én antwoord kwijt);
- het hele plan aan elke stap meegeven (de brief bevat alleen de taak);
- synthetische token-benchmarks;
- samenvattingen door het goedkoopste model als bron van waarheid (het
  planbestand is dat);
- een eigen harness bouwen en onderhouden.

## Instructie voor de agent die dit verwerkt

- Vervang `SKILL.md` en voeg `scripts/snapshot.sh` en `scripts/snapshot.ps1`
  toe naast `SKILL.md`.
- Houd het Core contract ongewijzigd, tenzij de gebruiker het expliciet anders wil.
- Voeg geen modi, gates of retry-tellers toe zonder dat te toetsen aan punt 1, 4, 6 en 11.
- Wijzigingen aan de snapshot-logica: alleen in de scripts, en daarna opnieuw
  testen (submodule, staged gebruikerswerk, env-lek, `drop`).
- De Claude Code-port (`~/.claude/skills/plan-run`) gebruikt andere agent- en
  toolnamen; de workflowregels handmatig gelijk houden.
- `diffcheck`-wijzigingen: hertesten in een wegwerp-repo (secrets gevonden en
  gemaskeerd, env/template genegeerd, lockfiles/snapshots uitgesloten, LARGE,
  pad met spatie) en `.sh` vs `.ps1` op identieke uitvoer.
