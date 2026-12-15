# Mapa architektury ekosystemu
Stan zweryfikowany: 2026-12-15

## Komponenty i odpowiedzialność

| Obszar | Właściciel | Rola |
|---|---|---|
| Grafik Pracy Android/Web | GrafikPracyApp | Grafik, rozliczenia, administracja, dashboard floty |
| 3GF Android | 3gf | Nadajnik GPS, tracking foreground/background, kolejka offline, historia GPS UI |
| Central API | GrafikPracyApp/backend | Autoryzacja, dane grafiku, GPS ingest, historia, przypisania kierowców |
| PostgreSQL | centralny backend Render | Trwałe dane użytkowników, pojazdów, sesji, punktów GPS i dokumentów |
| Firebase Hosting | oba workflowy, obecnie konflikt | Hosting WWW, wymaga osobnych site ID |
| EAS | oba app.json, obecnie wspólny projectId | Build/OTA, wymaga decyzji o rozdzieleniu |

## Główne przepływy

### Grafik i ustawienia
Grafik Pracy AppRuntime -> apiClient -> centralny API `/api/store` -> PostgreSQL `documents`.
Dokumenty `schedules`, `settings`, `warehouseZones` są przechowywane jako dokumenty w centralnej tabeli.

### GPS
3GF LocationService -> lokalna kolejka offline -> POST `/api/gps` z device token -> central API -> `gps_history` i `gps_current`.
Centralny backend przypisuje kierowcę i zmianę podczas ingestu.
3GF TripHistoryPanel -> GET `/api/gps/:vehicleId/trips` -> trasy i zdarzenia magazynowe.
Szczegóły -> GET `/api/gps/:vehicleId/trips/:tripId` -> punkty i map matching.

## Właściciel plików
- `GrafikPracy_Final/LocationService.js`: tracking lokalny, kolejka offline i upload.
- `GrafikPracy_Final/TripHistoryPanel.js`: prezentacja historii i zdarzeń magazynowych.
- `GrafikPracy_Final/apiClient.js`: adapter kontraktu centralnego API.
- `backend/server.js`: kopia backendu, obecnie nie jest wskazywana przez aktywnego klienta.
- `backend/tripHistory.js`: lokalna kopia logiki historii, materiał referencyjny do adaptacji, nie produkcyjne źródło prawdy.
- `GrafikPracy_Final/warehouseLocations.js`: geometria domyślna i interpretacja geostref.

## Znane rozbieżności / ryzyka
1. Aktywny centralny API w GrafikPracyApp musi implementować zdarzenia warehouse_stop, których UI 3GF już oczekuje. PR #107.
2. Handover kierowcy musi następować tylko po postoju w SP3, z oknem do 30 minut przed zmianą. PR #108.
3. `render.yaml` deklaruje drugi backend i bazę, ale ich aktywność nie została potwierdzona. Nie usuwać zasobów przed sprawdzeniem Render.
4. Firebase Hosting obu repozytoriów nie ma jawnego rozdzielenia site ID.
5. EAS projectId jest wspólny.
6. Historia tras w centralnym API jest jedynym źródłem prawdy; nie rozwijać niezależnej produkcyjnej historii w 3GF.

## Zasada zmian
3GF jest klientem i nadajnikiem. Zmiany kontraktu i logiki biznesowej GPS wprowadzać w centralnym API, a po stronie 3GF utrzymywać testy kontraktowe i UI. Nie kopiować całych modułów między repozytoriami.
