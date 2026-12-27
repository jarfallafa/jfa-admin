# JFA Admin

Styrelsens och sportens gemensamma arbetsyta för Järfälla Football Academy – https://jfa-admin.vercel.app

- **index.html** – samma sida som JFA Admin i Claude (artefakten), med samma utseende och flikar.
- **shim.js** – kopplar sidan till Supabase: inloggning (e-post + lösenord, tabellen `members`) och data (tabellen `records`: `id`, `coll`, `data`, `updated_at`). Artefaktens dokument-id ligger i `data.oldId`.
- **config.js** – Supabase-adress och publik nyckel (publishable). Inga hemliga nycklar finns i repot.
- **api/notion-sync.js** – Vercel-funktion som varje natt hämtar JFA-uppdrag från Notion till samlingen `notion_tasks`. Hemligheter ligger som miljövariabler i Vercel.
- **traningstider/** – vintertider, matcher på Tallbohov och sommartider (samlingarna `tider`, `tiderlag`, `matcher`, `tidersommar`, `tidersommarlag`). Tiderna ligger i Supabase, inte i repot. Läs in dem med knappen "Läs in tider från fil".
- **api/360-cal.js** – hämtar lagens kalendrar. Avslutade lag och provspel läggs till på sidan LOK-stöd (samlingen `lagkalkallor`, fälten `kind`, `fodd`, `spelare`, `ledare`, `tom`).
- **lib/** – jsPDF, jsPDF-AutoTable och SheetJS för PDF- och Excel-export.

## Spelarutveckling och nya vyer (2026-12-27)

- **sport.js, charts.js, growth.js, demo.js**: fliken Spelarutveckling. Data sparas i samlingen `contracts` med id `sport:<namn>:<id>`, så samma läsregler gäller som för spelarnas avtal (bara admin). Se `sportRef` i shim.js.
- **api/matning.js**: samtyckessvaren (längd, vikt, föräldrarnas längd, samtycken) läses direkt från Jotform in i spelarprofilerna. De sparas inte i databasen, bara rättelser och kopplingar.
- **kit.js, mod-*.js**: nya vyer ovanpå de gamla. Längst ner på varje sida finns en knapp för att växla. Mitt lag, Organisation, Styrelse och Avtal visar den gamla sidan från början (`gamla` i index.html).
- **mod-sajt.js**: lista och export under Anmälningar.
- **OBS:** hämta inte in artefaktens index.html rakt av. Den här sidan har egna delar som då försvinner.

## Uppdatera från artefakten

1. Hämta artefaktens `index.html`.
2. Lägg in raderna nedan direkt efter `<meta charset=utf8>` i `<head>`:
   ```html
   <meta name="robots" content="noindex,nofollow">
   <script src="config.js"></script>
   <script src="shim.js"></script>
   ```
3. Committa – Vercel publicerar automatiskt.

Fråga Claude-rutan går via **api/claude.js** och kräver miljövariabeln `ANTHROPIC_API_KEY` i Vercel. Bara admin kan använda den. Den är **avstängd** sedan 2026-12-26: sätt `CHATT_PA` till `true` i index.html för att slå på den.

Funktioner som bara finns i Claude (Uppdatera-synken via Jotform/Notion, skrivbordsappen) visar sina egna meddelanden här.

Repot innehåller bara kod – inga personuppgifter. All data (spelare, föräldrar, avtal) ligger i Supabase och visas först efter inloggning.

## Sidor, anmälningar och avgifter

- **Verktyg och sidor**: sidor som tidigare låg i Claude ligger i samlingen `sidor` (`{titel, html}`) och öppnas med `#sida:<id>`. De hämtas först när de öppnas och visas i en ram utan åtkomst till inloggningen. Läs in nya med "Läs in sidor från fil".
- **Anmälningar** (`#anmalningar`, samlingen `anmalningar`): exporterade svar från 360Player. Bara namn, födelseår och datum sparas per formulär. Nya sökande till provspel 2027 kan läggas till i `prospects`.
- **Avgifter** (`#avgifter`, samlingen `avgifter`: `fakturor`, `undantag`, `koppling`, `plan`): fakturaexport från 360Player jämförs med spelarlistan. Inga fakturor skapas härifrån.

## Träningstider och Notion (båda hållen)

**api/tider-notion.js** synkar samlingarna `tider`, `matcher` och `tidersommar` med databasen "Träningstider och matcher (synkas med JFA Admin)" i Notion. Synken körs när en träningstidssida öppnas, efter varje ändring, varje minut medan sidan är öppen, med Uppdatera-knappen och varje natt. Har samma fält ändrats på båda sidor vinner den senaste ändringen. Saknas fler än 10 rader i Notion tas inget bort här. Synkens minne ligger i samlingen `tidernotion`.
