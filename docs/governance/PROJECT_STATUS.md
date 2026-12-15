# Status projektu: 3GF
Aktualizacja: 2026-12-15
Gałąź raportowa: `governance/ecosystem-audit-2026-12-15`
Gałąź produkcyjna: `main`

## Aktualny etap
Audyt i porządkowanie ekosystemu. Kod produkcyjny nie jest refaktoryzowany, a main pozostaje nietknięty.

## Źródła prawdy
- Kod i historia: repozytorium GitHub.
- Raport audytu: [ECOSYSTEM_AUDIT_2026-12-15.md](ECOSYSTEM_AUDIT_2026-12-15.md).
- Rejestr zadań: GitHub Issues.
- Główne repozytorium: https://github.com/gry17051997-commits/3gf

## Stan bieżący
- Expo app: `GrafikPracy_Final/`.
- Android package: `pl.grafikpracy.threegf`.
- app.json: version 1.4.9, versionCode 50.
- GPS, foreground tracking i kolejka offline: odpowiedzialność 3GF.
- Centralny backend i baza: GrafikPracyApp.
- Firebase project: `grafik-pracy-c9006`, współdzielony z GrafikPracyApp.
- EAS projectId: obecnie wspólny z GrafikPracyApp, do weryfikacji.
- render.yaml: deklaruje drugi backend i bazę, aktywność usługi niepotwierdzona.
- Gałęzie: 154 (snapshot z 15.12.2026).
- Ostatni potwierdzony APK #290 udany na SHA 1a5de247.
- Ostatni potwierdzony Deploy Web #143 udany na innym SHA 670aadc1.

## Zadania rejestrowane
- [#66 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/3gf/issues/66)
- [#67 Weryfikacja EAS i Render](https://github.com/gry17051997-commits/3gf/issues/67)

## PR do triage
- [#62 Mapa szczegółów przejazdu](https://github.com/gry17051997-commits/3gf/pull/62)
- [#53 Usunięcie czatu i Mój tydzień](https://github.com/gry17051997-commits/3gf/pull/53)
- [#41 Standardy rozwoju](https://github.com/gry17051997-commits/3gf/pull/41)
- [#23 Architektura HYBRID, Draft, stara konfiguracja EAS](https://github.com/gry17051997-commits/3gf/pull/23)
- [#39 Historia tras](https://github.com/gry17051997-commits/3gf/pull/39)

## Zasady wydania
Nie publikować APK ani WWW przed zielonymi testami, buildem APK i eksportem WWW dla tego samego SHA oraz końcową kontrolą. Nie wykonywać deployu przed rozdzieleniem site ID Firebase.

## Następny krok
Dokończyć porównanie gałęzi i PR, potwierdzić rzeczywiste usługi Render i konfigurację EAS, następnie rozdzielić Firebase Hosting.

- [#68 Kontrakt historii GPS i magazynowa segmentacja tras](https://github.com/gry17051997-commits/3gf/issues/68)
- [#69 Przypisanie kierowcy po postoju w SP3](https://github.com/gry17051997-commits/3gf/issues/69)

## Rejestry
- [Rejestr zadań](TASKS.md)
- [Rejestr decyzji architektonicznych](DECISIONS.md)

- Centralny PR [#108: SP3 driver handover](https://github.com/gry17051997-commits/GrafikPracyApp/pull/108) jest Draft; 3GF pozostaje klientem centralnego API.

- Centralny PR [#110: idempotent GPS ingest](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) jest Draft; 3GF zachowuje stabilny pointId podczas retry. Wcześniejsze PR #107 i #108 zamknięto jako zastąpione, bez merge.

- [Mapa architektury ekosystemu](ARCHITECTURE_MAP.md)

## Skonsolidowany centralny PR GPS
- Centralny [PR #110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) bazuje na `main` i obejmuje segmentację tras, handover SP3 oraz idempotencję kolejki GPS.
- 3GF pozostaje nadajnikiem GPS i klientem centralnego API. Nie wymaga obecnie zmiany algorytmu kolejki.

- [Pełny inwentarz gałęzi](BRANCH_INVENTORY_2026-12-15.md)

- [#71 Refaktoryzacja AppRuntime i LocationService](https://github.com/gry17051997-commits/3gf/issues/71) zapisany jako etap po stabilizacji centralnego GPS.

- Central API PR #110 ma zielone testy backendu: **53/53**. Oczekuje na pełną walidację web/Android przed scaleniem i wdrożeniem.

- Central API PR #110 na SHA `1f6567b3`: **54/54 testy backendu, 0 błędów**. Pełny Web/Android QA nadal w toku.

- [Inwentarz otwartych Pull Requestów](OPEN_PR_INVENTORY_2026-12-15.md)

- [#72 Testy kontraktu centralnego API](https://github.com/gry17051997-commits/3gf/issues/72) dodane do backlogu klienta 3GF.

## Ostatnia walidacja main 3GF
- Main SHA: `1a5de247`.
- Build Android APK #290: SUCCESS, w tym application tests, Expo config, APK verify, in-place upgrade compatibility oraz emulator install/upgrade.
- Link: https://github.com/gry17051997-commits/3gf/actions/runs/49414103080
- Build #290 wykonał również publikację GitHub Release jako część istniejącego workflow. To wcześniejsza publikacja na main, nie zmiana z bieżącego audytu.
- Deploy Web #143: SUCCESS na SHA `670aadc1`, czyli innym niż APK #290. Wymagana później walidacja obu artefaktów na jednym SHA.

- Centralny audyt bezpieczeństwa assignments: GrafikPracyApp issue [#113](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113).

- Centralny PR #110: PR Validation Web+Android SUCCESS, zweryfikowany APK artifact, CodeQL SUCCESS i Central API 54/54 na SHA `1f6567b3`. Nie scalono ani nie wdrożono.

- Centralny wymóg jednego administratora: GrafikPracyApp issue [#114](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114).

- Centralny PR #115 w GrafikPracyApp porządkuje CI; 3GF już ma diagnostic workflows manual-only.

- Centralny test 36 autoryzacji floty został zaktualizowany w PR #115, bez zmiany zachowania API.

- [Bramka końcowej weryfikacji wydania](RELEASE_GATE.md)

- [PR #73: poprawka ciemnej mapy szczegółów trasy WWW/Android](https://github.com/gry17051997-commits/3gf/pull/73) jest Draft na aktualnym main; starszy PR #62 zamknięty jako zastąpiony.

- Centralny PR #115 dodaje zabezpieczenie, aby test-only i workflow-only zmiany nie uruchamiały automatycznej publikacji APK/WWW.


## Korekta architektury runtime 3GF (15.12.2026)
- Aktywna ścieżka uruchomienia: `index.js` -> `App.js` -> `TelematicsApp.js`.
- `AppRuntime.js` jest nieużywany przez aktywny entrypoint, ale nadal ma referencje w testach i workflow. Traktować go jako kandydata na legacy, nie refaktoryzować jako aktywnej aplikacji.
- Refaktoryzacja 3GF powinna obejmować `TelematicsApp.js`, `LocationService.js`, klienta API i historię tras. Issue #71 zawiera zaktualizowany plan.
