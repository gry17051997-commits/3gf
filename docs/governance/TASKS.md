# Rejestr zadań: 3GF

Aktualizacja: 2026-12-16. Statusy odnoszą się do aktualnego main i powiązanych testów centralnego API.

## Zakończone

- [x] [#68 Kontrakt historii GPS i segmentacja tras](https://github.com/gry17051997-commits/3gf/issues/68)  
  Centralny API zwraca trasy i zdarzenia warehouse stop, z użyciem tej samej geometrii magazynów dla listy i szczegółów.
- [x] [#69 Przypisanie kierowcy po postoju w SP3](https://github.com/gry17051997-commits/3gf/issues/69)  
  Resolver centralny zachowuje poprzedniego kierowcę do potwierdzonego przekazania w SP3, obsługuje nocne zmiany i DST.
- [x] [#70 Idempotentne retry kolejki GPS](https://github.com/gry17051997-commits/3gf/issues/70)  
  Stabilny pointId, indeks unikalny i odpowiedź duplicate dla powtórzonych punktów.
- [x] Bezpieczne wylogowanie z aktywnym GPS  
  PR #87 scalony i zweryfikowany na main.

## Otwarte priorytety

- [ ] [#66 Oddzielne Firebase Hosting](https://github.com/gry17051997-commits/3gf/issues/66)  
  Potwierdzić site ID i target 3GF niezależnie od Grafiku Pracy.
- [ ] [#67 EAS i Render](https://github.com/gry17051997-commits/3gf/issues/67)  
  Zweryfikować wspólny EAS projectId, kanały OTA/runtimeVersion i status dodatkowej usługi Render w Oregonie.
- [ ] [#71 Refaktoryzacja TelematicsApp i LocationService](https://github.com/gry17051997-commits/3gf/issues/71)  
  Dzielić aktywny runtime 3GF na moduły z testami. Nie refaktoryzować legacy AppRuntime bez potwierdzenia użycia.
- [ ] [#72 Testy zgodności z kontraktem API](https://github.com/gry17051997-commits/3gf/issues/72)  
  Utrzymywać fixture dla GPS ingest, listy tras, warehouseStops i szczegółów.

## W toku

- [ ] [PR #88: wydanie 1.4.11 / versionCode 52](https://github.com/gry17051997-commits/3gf/pull/88)  
  Czeka na pełną walidację APK i zgodność aktualizacji in-place z wersją 1.4.10.

## Zasady

- 3GF pozostaje klientem centralnego API, nie drugim produkcyjnym właścicielem historii GPS.
- Nie kasować lokalnej kolejki GPS przy błędzie sieci.
- Nie czyścić przypisania ani sesji, jeżeli GPS nie zatrzymał się bezpiecznie.
- Nie publikować APK przed zielonym buildem, kontrolą podpisu i testem aktualizacji.
- Nie dodawać płatnych usług ani nowych kosztów.
