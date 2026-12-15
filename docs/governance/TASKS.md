# Rejestr zadań: 3GF
Aktualizacja: 2026-12-15

## P0: poprawność GPS i integracji
- [ ] [#66 Rozdzielenie Firebase Hosting](https://github.com/gry17051997-commits/3gf/issues/66)
- [ ] [#68 Kontrakt historii GPS i magazynowa segmentacja tras](https://github.com/gry17051997-commits/3gf/issues/68)
- [ ] [#69 Przypisanie kierowcy po postoju w SP3](https://github.com/gry17051997-commits/3gf/issues/69) • centralny PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110)
- [ ] [#70 Idempotentne retry kolejki GPS](https://github.com/gry17051997-commits/3gf/issues/70) • centralny PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110)

## P1: architektura i infrastruktura
- [ ] [#67 Weryfikacja EAS i Render](https://github.com/gry17051997-commits/3gf/issues/67)

## Zasady
- Każde zadanie ma właściciela, zakres, testy akceptacyjne i warunek wydania w GitHub Issue.
- Ten plik jest indeksem, a nie drugim niezależnym źródłem szczegółów.
- Zmiana statusu zadania wymaga aktualizacji GitHub Issue i tego indeksu.
- Nie uruchamiać oddzielnego produkcyjnego backendu 3GF bez jawnej decyzji architektonicznej.
- Nie publikować WWW/APK przed końcową weryfikacją.

- [ ] [#71 Refaktoryzacja aktywnego TelematicsApp i LocationService; AppRuntime sprawdzić jako legacy](https://github.com/gry17051997-commits/3gf/issues/71)

- [ ] [#72 Dodać testy zgodności 3GF z wersjonowanym kontraktem API](https://github.com/gry17051997-commits/3gf/issues/72)

- [ ] [Centralny API: ograniczyć zakres GET /api/assignments](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113)

- [ ] [Centralny API: wymusić dokładnie jednego administratora](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114)

- [ ] GrafikPracyApp CI cleanup: [PR #115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115)

- [ ] Centralny test 36 role-based fleet access: [PR #115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115)

- [ ] [Naprawa mapy szczegółów trasy w WWW, PR #73](https://github.com/gry17051997-commits/3gf/pull/73)


## Aktualizacja 15.12.2026
- [ ] [#75 Bezpieczne wylogowanie po zatrzymaniu GPS](https://github.com/gry17051997-commits/3gf/issues/75) • Draft PR [#76](https://github.com/gry17051997-commits/3gf/pull/76), CI PASS, oczekuje na fizyczny test Android z aktywnym GPS i wymuszonym błędem stop.

- [ ] [#77 Rozdzielić Firebase Hosting 3GF od Grafik Pracy](https://github.com/gry17051997-commits/3gf/issues/77) • Draft PR [#78](https://github.com/gry17051997-commits/3gf/pull/78), CI PASS; nadal wymaga potwierdzenia dwóch różnych Hosting site IDs i konfiguracji trzech sekretów przed deployem.

- [ ] [#79 Refaktoryzacja LocationService: czyste helpery GPS](https://github.com/gry17051997-commits/3gf/issues/79) • Draft PR [#80](https://github.com/gry17051997-commits/3gf/pull/80), wydzielono normalizację ID pojazdu i Haversine; production hardening tests, web export, release APK i podpis PASS; naprawiono sztywne 1.4.6/47 w teście zgodności, CodeQL PASS; release APK build, weryfikacja, upgrade in-place i upload artefaktu Actions PASS; końcowa inspekcja diff PASS; CI aktualnego HEAD PASS (PR Validation + CodeQL); PR Draft, bez merge.
