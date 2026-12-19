# JFA Admin

Styrelsens och sportens gemensamma arbetsyta för Järfälla Football Academy – https://jfa-admin.vercel.app

- **index.html** – samma sida som JFA Admin i Claude (artefakten), med samma utseende och flikar.
- **shim.js** – kopplar sidan till Supabase: inloggning (e-post + lösenord, tabellen `members`) och data (tabellen `records`: `id`, `coll`, `data`, `updated_at`). Artefaktens dokument-id ligger i `data.oldId`.
- **config.js** – Supabase-adress och publik nyckel (publishable). Inga hemliga nycklar finns i repot.
- **api/notion-sync.js** – Vercel-funktion som varje natt hämtar JFA-uppdrag från Notion till samlingen `notion_tasks`. Hemligheter ligger som miljövariabler i Vercel.
- **lib/** – jsPDF, jsPDF-AutoTable och SheetJS för PDF- och Excel-export.

## Uppdatera från artefakten

1. Hämta artefaktens `index.html`.
2. Lägg in raderna nedan direkt efter `<meta charset=utf8>` i `<head>`:
   ```html
   <meta name="robots" content="noindex,nofollow">
   <script src="config.js"></script>
   <script src="shim.js"></script>
   ```
3. Committa – Vercel publicerar automatiskt.

Funktioner som bara finns i Claude (fråga Claude-rutan, Uppdatera-synken via Jotform/Notion, skrivbordsappen) visar sina egna meddelanden här.

Repot innehåller bara kod – inga personuppgifter. All data (spelare, föräldrar, avtal) ligger i Supabase och visas först efter inloggning.
