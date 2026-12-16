# Mapa architektury: 3GF + Grafik Pracy

Stan zweryfikowany: 2026-12-16.

## Podział odpowiedzialności

| Obszar | Właściciel | Odpowiedzialność |
|---|---|---|
| Grafik Pracy Android/Web | GrafikPracyApp | Grafik, rozliczenia, administracja i dashboard |
| 3GF Android | 3gf | GPS, foreground/background tracking, kolejka offline i historia GPS UI |
| Central API | GrafikPracyApp/backend | Autoryzacja, ingest GPS, przypisanie kierowcy, historia tras |
| PostgreSQL | centralny backend Render | Trwałe dane i historia GPS |

## Przepływ danych GPS

3GF `LocationService.js` -> lokalna kolejka offline -> `POST /api/gps` z device token i stabilnym `pointId` -> central API -> `gps_current` i `gps_history`.

3GF pobiera historię z centralnego API. Centralny backend jest jedynym produkcyjnym źródłem prawdy dla segmentacji tras i przypisania kierowcy.

## Reguły biznesowe

- Trasa rozpoczyna się przy rozpoznanym magazynie.
- Kończy się po postoju co najmniej 10 minut w innym magazynie.
- Postój magazynowy jest osobnym zdarzeniem poza czasem jazdy.
- Postój poza magazynem nie kończy trasy.
- Trasy krótsze niż 500 m są pomijane.
- Przekazanie kierowcy wymaga dwóch kolejnych punktów w SP3, do 3 minut odstępu i do 12 m dryfu.
- Czasy zmian są interpretowane w Europe/Warsaw, również przy DST.

## Infrastruktura do dalszej weryfikacji

- Android package 3GF: `pl.grafikpracy.threegf`.
- Android package Grafik Pracy: `pl.grafikpracy.app`.
- EAS projectId jest obecnie wspólny i wymaga decyzji.
- Firebase Hosting wymaga potwierdzenia oddzielnych site ID/targetów.
- Frankfurt jest aktywnym API origin; dodatkowa usługa Oregon nie jest używana jako produkcyjna.
