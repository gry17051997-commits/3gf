# Audyt ekosystemu: 3GF
Data: 2026-12-15
Gałąź audytowa: `governance/ecosystem-audit-2026-12-15`
Baza: `main`
Zakres: audyt wstępny, bez zmian w kodzie produkcyjnym.

## Stan repozytorium
- Domyślna gałąź: `main`.
- Aplikacja Expo: `GrafikPracy_Final/`.
- Wersja aplikacji w `GrafikPracy_Final/app.json`: 1.4.9, Android versionCode: 50.
- Android applicationId: `pl.grafikpracy.threegf`, odrębny od Grafiku Pracy.
- `backend/` i `render.yaml` nadal istnieją, ale dokumentacja architektury wskazuje centralny backend w repozytorium GrafikPracyApp jako źródło prawdy.
- Firebase Hosting wskazuje projekt `grafik-pracy-c9006`, taki sam jak Grafik Pracy.
- Ostatni sprawdzony build APK 1.4.9 zakończył się sukcesem.

## Wykryte problemy i ryzyka
1. `GrafikPracy_Final/AppRuntime.js` ma ok. 204 KB i wymaga kontrolowanego podziału na moduły.
2. `GrafikPracy_Final/LocationService.js` ma ok. 22.6 KB i zawiera logikę śledzenia GPS, która powinna pozostać własnością 3GF.
3. `backend/server.js` ma ok. 36 KB i jest kopią/odgałęzieniem centralnego backendu. Nie wdrażać go jako drugiego backendu produkcyjnego bez odrębnej decyzji architektonicznej.
4. `render.yaml` deklaruje osobny serwis i bazę PostgreSQL. Dokumentacja wskazuje, że nie powinny być używane jako drugie środowisko produkcyjne. Wymaga potwierdzenia konfiguracji Render i braku aktywnej usługi przed ewentualnym usunięciem.
5. Workflow `web.yml` wdraża do tego samego projektu Firebase co Grafik Pracy. Wymagane osobne witryny Hosting lub jednoznaczne targety.
6. Wspólny EAS projectId w obu app.json wymaga sprawdzenia, czy jest to celowe i czy nie miesza identyfikacji buildów/aktualizacji.
7. Repozytorium zawiera dużą liczbę gałęzi historycznych i eksperymentalnych. Wcześniejszy raport z października jest nieaktualny względem bieżącego drzewa i wymaga ponownego audytu.
8. Testy backendu i GPS istnieją, ale trzeba ujednolicić ich uruchamianie w CI i sprawdzić pokrycie integracyjne na realnym API.

## Zależności z Grafik Pracy
- 27 plików ma identyczną zawartość w obu repozytoriach.
- 28 wspólnych ścieżek ma różną zawartość.
- Właścicielem centralnego API i bazy powinien pozostać GrafikPracyApp.
- Właścicielem nadawania GPS, kolejki offline i foreground tracking powinno pozostać 3GF.
- Obie aplikacje powinny korzystać z jednego kontraktu API i wspólnych typów/payloadów, bez kopiowania backendu.

## Priorytety
- P0: rozdzielić hosting WWW 3GF od Grafiku Pracy.
- P0: potwierdzić, że Android package i aktualizacja APK są zgodne z poprzednimi wydaniami 3GF.
- P0: potwierdzić brak aktywnego drugiego backendu Render przed wyłączeniem/archiwizacją jego konfiguracji.
- P1: zachować logikę GPS i kolejkę offline jako własność 3GF.
- P1: ujednolicić kontrakt API z centralnym backendem.
- P1: przeprowadzić aktualny audyt wszystkich gałęzi, zachowując backupy i unikalne poprawki.
- P1: rozbić AppRuntime na moduły po zabezpieczeniu testami.
- P2: uporządkować workflowy, dokumentację i rejestr zadań.

## Zasady bezpieczeństwa
- Nie zmieniać `main` w ramach audytu.
- Nie usuwać gałęzi, tagów ani plików bez porównania i planu rollbacku.
- Nie publikować APK ani WWW przed pełną weryfikacją.
- Nie przenosić sekretów do repozytorium.
- Utrzymać darmową infrastrukturę i narzędzia.

## Status
Audyt wstępny zapisany na gałęzi audytowej. Brak zmian w kodzie aplikacji i brak wdrożeń.
