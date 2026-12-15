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

## Addendum: audyt gałęzi, PR i konfiguracji (15.12.2026)

### Gałęzie
- Aktualny wynik paginowanego wyszukiwania: 154 gałęziee, w tym `main` i gałąź audytowa.
- Nie usuwać backupów GPS/map ani gałęzi z poprawkami historii tras bez porównania tree/blob i klasyfikacji zmian.
- Priorytetowe gałęzie do przeglądu:
  - `fix/warehouse-stop-trip-splitting-and-map-2026-12-10`: 10 commitów ahead, zmiany tripHistory.js, server.js, TripHistoryPanel i testów.
  - `fix/gps-ui-trip-preview-2026-12-10`: 5 commitów ahead, zmiany ekranów mapy i historii.
  - `fix/gps-history-build-and-central-api-contract`: 36 commitów ahead, zawiera TelematicsApp, zmiany LocationService, historii i workflow.
  - `architecture/standalone-hybrid-3gf-2026-11-22`: 95 commitów ahead, duża gałąź architektoniczna; nie scalać w całości bez ponownego audytu i selektywnego odzyskania wartościowych zmian.
  - `feature/trip-history-final-validation-2026-12-06`: 12 commitów ahead, zmiany TripHistoryPanel i backendowej segmentacji tras.
- Porównania wskazują konkretne różnice, nie gotowość do merge. Main ma późniejsze zmiany i każdą gałąź trzeba przeliczyć przed odzyskiwaniem kodu.

### Otwarte Pull Requesty
- Wyszukiwanie zwróciło otwarte PR, m.in. #62 (mapa szczegółów), #53 (usunięcie czatu i Mój tydzień), #41 (standardy rozwoju), #23 (architektura HYBRID) i #39 (historia tras).
- PR #23 jest Draft, ma 95 commitów i 30 zmienionych plików. Zawiera wartościowe założenia architektoniczne, ale jego app.json ma historyczne version 1.2.8/versionCode 29 oraz brak obecnego projectId. Nie scalać całego PR z aktualnym main.
- Aktualny main już ma unikalny Android package `pl.grafikpracy.threegf`, scheme `grafikpracy3gf` i versionCode 50. Wcześniejszy opis w dokumentach architektonicznych twierdzący, że package 3GF jest taki sam jak Grafik Pracy, jest nieaktualny i wymaga poprawienia.
- PR #41 standardów rozwoju ma odpowiednik PR #92 w GrafikPracyApp. Uzgodnić jedną wspólną treść.
- PR #62 dotyczy tego samego obszaru mapy szczegółów przejazdu co PR #100 w GrafikPracyApp. Wspólne wymagania UI można uzgodnić, ale kod i testy muszą pozostać niezależne.
- PR #39 historii tras ma odpowiednik PR #88 w GrafikPracyApp. Sprawdzić kompatybilność wspólnego API, modelu danych i wersji algorytmu.

### Firebase Hosting
- `.firebaserc` wskazuje `grafik-pracy-c9006`, identycznie jak GrafikPracyApp.
- Workflow WWW generuje tymczasowy root `firebase.json` i publikuje hosting bez odrębnego target/site ID.
- Istnieje wysokie ryzyko wzajemnego nadpisywania stron. Wymagane osobne site ID i jawne targety dla każdej aplikacji przed następną publikacją.

### Android/EAS
- Aktualny main ma unikalny package `pl.grafikpracy.threegf`, version 1.4.9 i versionCode 50.
- Grafik Pracy ma package `pl.grafikpracy.app`, więc aplikacje mogą być instalowane obok siebie.
- Oba app.json mają obecnie ten sam EAS projectId. Wymaga to decyzji: osobny EAS project dla 3GF albo udokumentowane uzasadnienie wspólnego projektu i osobnych kanałów/slugów aktualizacji.
- PR #23 zawierał odłączenie EAS projectId, ale jego wersja i versionCode są stare. Nie kopiować całego pliku app.json.
- `package.json` nadal nazywa pakiet `grafik-pracy`; jest to nazwa npm, nie Android applicationId. Warto uporządkować ją dokumentacyjnie, ale nie jest to obecnie blokada instalacji.

### Render i backend
- `render.yaml` w 3GF deklaruje osobny web service i osobną bazę PostgreSQL. Dokumentacja architektury mówi, że produkcyjnie właścicielem API/bazy jest GrafikPracyApp.
- Nie mamy potwierdzenia, czy usługa Render z 3GF istnieje lub jest aktywna. Przed usunięciem pliku lub wyłączeniem zasobu trzeba odczytać rzeczywiste usługi i ich ostatnie deploye w panelu Render.
- Do tej weryfikacji potrzebne jest połączenie z Render. Nie wdrażać ani nie usuwać usług w ramach samego audytu.

### Kontrola dostępu GitHub
- W 3GF istnieje aktywny ruleset `Copilot review for default branch`, który wymusza Copilot Code Review dla default branch.
- Endpoint klasycznej ochrony branch main zwrócił 403. Nie można potwierdzić dodatkowych reguł ochrony main.
- Zalecenie: ustawić wymagane PR i zielone checki dla main po sprawdzeniu możliwości konta.

### CI i publikacje
- Ostatni potwierdzony APK build #290 zakończył się sukcesem na SHA 1a5de247.
- Ostatni potwierdzony Deploy Web #143 zakończył się sukcesem na innym SHA 670aadc1. To nie jest pełna walidacja jednego wydania.
- Wcześniejsze buildy APK #288 i #289 nie powiodły się; #290 był udany.
- Przed wydaniem wymagane są zielone testy, build APK i web deployment dla zgodnego SHA oraz test instalacji/aktualizacji na fizycznym Androidzie.

### Stan
To jest audyt read-only plus dokumentacja na gałęzi audytowej. Nie zmieniono main, nie usunięto gałęzi, nie scalono PR i nie wykonano deploymentu.

## Addendum 2: status PR i CI (15.12.2026)
- Wyszukiwanie zwróciło 27 otwartych PR.
- PR #62 `fix/trip-detail-map-render-2026-12` ma zielone CodeQL oraz zielony workflow Validate Web + Android + Stage 3. Jest lepszym aktualnym kandydatem do przeglądu niż stary PR #100 w GrafikPracyApp, ale nadal wymaga testu wizualnego i zgodności z aktualnym main przed merge.
- PR #53 (usunięcie czatu i Mój tydzień) ma zielone CodeQL i Validate Web + Android + Stage 3. Sprawdzić, czy funkcja jest już obecna w main, zanim uznamy PR za potrzebny.
- PR #41 standardów rozwoju jest odpowiednikiem PR #92 w GrafikPracyApp; ujednolicić dokument zamiast utrzymywać kopie o różnej historii.
- PR #23 architektury HYBRID ma udany build-apk na historycznym head, ale branch app.json zawiera version 1.2.8/versionCode 29, podczas gdy main ma 1.4.9/versionCode 50. Nie scalać w całości. Odzyskać tylko aktualne, nadal brakujące decyzje i testy.
- Issue #66 śledzi rozdzielenie Firebase Hosting; issue #67 śledzi weryfikację EAS i Render.
- Nie wykonywać merge PR #23 ani #39 w całości. Najpierw porównać aktualne drzewo, selektywnie odzyskać logikę i uruchomić testy.

## Addendum 3: grupowanie końcówek gałęzi
Na podstawie pełnej listy refs GitHub:
- 154 gałęziee, 148 unikalnych SHA commitów.
- 5 grup gałęzi wskazuje dokładnie ten sam commit:
  - `backup/2026-10-17-working-maps-gps` i `fix/gps-stale-recovery-2026-10-17` (dfa10bc4). Zachować backup; fix rozważyć do archiwizacji po sprawdzeniu PR.
  - `backup/2026-10-23-gps-map-before-final-audit` i `backup/2026-10-23-gps-map-before-followup` (a0314d49). Oba są backupami, zachować do czasu walidacji.
  - `backup/2026-10-25-working-gps-map` i `fix/mini-map-marker-view-2026-10-25` (bf9d0aa4). Zachować backup; fix może być kandydatem do archiwizacji.
  - `backup/2026-10-26-before-trip-history-fix` i `backup/gps-background-working-2026-10-25` (391ba4c8). Zachować oba do czasu walidacji zawartości i znaczenia nazw.
  - `feature/trip-history-rebuild-2026-12-06` i `feature/trip-history-release-final-2026-12-06` (7d7afb9e). Ten sam commit; zachować nazwę używaną przez aktywny PR #39, drugą rozważyć do archiwizacji.
- 84 gałęzie mają prefiks `fix/`, 16 `feature/`, 8 `backup/`. Wiele gałęzi naprawczych wymaga oceny pod kątem tego, czy zmiany zostały już wchłonięte przez main.
- Identyczny SHA commitów jest silniejszym dowodem duplikacji niż podobna nazwa. Przed usunięciem sprawdzić zależności PR/workflow i zachować co najmniej jedną kopię.

## Addendum 4: aktywne API i zgodność logiki GPS
- Frontend 3GF korzysta z centralnego API Grafiku Pracy. Workflow WWW wskazuje `https://grafik-pracy-api-fra.onrender.com`; build APK pobiera adres z sekretu `EXPO_PUBLIC_API_URL`.
- `apiGetGpsTrips()` oczekuje `trips` i `warehouseStops`; UI już potrafi wyświetlać osobne zdarzenia `warehouse_stop`.
- Aktualny centralny API zwraca pustą listę `warehouseStops` i nie przekazuje geometrii magazynów do generatora tras. Lokalny `3gf/backend/tripHistory.js` ma implementację segmentacji, ale nie jest backendem aktywnie używanym przez frontend.
- Próg dzielenia trasy w lokalnym module jest `>` 10 minut, natomiast warunek zdarzenia magazynowego to `>=` 10 minut. Ujednolicić do `>= 10 min`.
- Aktywny centralny API nie realizuje przekazania kierowcy dopiero po postoju w SP3, mimo że ekran 3GF taką zasadę deklaruje. Stary resolver 3GF ma testy tego zachowania, ale wymaga adaptacji do aktualnego schematu centralnego API.
- Pliki `warehouseLocations.js` w obu repozytoriach mają identyczne współrzędne, granice i promienie; różnią się tylko linkiem mapy SP3.
- Utworzone zadania: [#68](https://github.com/gry17051997-commits/3gf/issues/68) i [#69](https://github.com/gry17051997-commits/3gf/issues/69).
- Zadania w centralnym API: [#105](https://github.com/gry17051997-commits/GrafikPracyApp/issues/105) i [#106](https://github.com/gry17051997-commits/GrafikPracyApp/issues/106).

## Addendum 5: decyzje dotyczące odzyskiwania funkcji
- Gałąź `fix/warehouse-stop-trip-splitting-and-map-2026-12-10` ma implementację magazynowego dzielenia tras, ale jest 102 commity za main. Aktualny main 3GF zawiera tę logikę w lokalnym module `backend/tripHistory.js`; problemem jest to, że aktywne centralne API jej nie używa. Nie scalać gałęzi.
- Gałąź `fix/gps-ui-trip-preview-2026-12-10` jest 104 commity za main. Aktualny main ma bardziej rozbudowany TripHistoryPanel, m.in. statystyki, filtry, zdarzenia magazynowe, obsługę błędów i edycję pomiaru. Nie scalać starszego UI.
- Gałąź `fix/gps-history-build-and-central-api-contract` jest 158 commitów za main i zawiera starszą wersję LocationService/TelematicsApp. Nie scalać w całości; ewentualne poprawki offline queue trzeba porównać funkcja po funkcji.
- Aktualny main ma własne szablony i funkcje planowania; starsze gałęzie UI nie są automatycznie źródłem do odzyskiwania.
- Wniosek: priorytetem jest zgodność aktywnego centralnego API z istniejącym frontendem 3GF, a nie cofanie klienta do starych gałęzi.

### Rejestry
Dodano `TASKS.md` i `DECISIONS.md` w gałęzi audytowej. Szczegóły zadań pozostają w GitHub Issues.

## Addendum 6: centralna implementacja handoveru SP3
- Centralny resolver jest rozwijany w PR [#108](https://github.com/gry17051997-commits/GrafikPracyApp/pull/108), opartym na PR #107.
- Reguła pozostaje zgodna z wymaganiem: zmiana wyłącznie po postoju na SP3; brak zmiany przy samym przejeździe przez geofence; brak dodatkowego progu prędkości; następny pracownik może być przypisany do 30 minut przed startem zmiany.
- Nie zmieniono produkcyjnego API ani nie wdrożono nowego APK.

## Addendum 7: retry kolejki GPS
- 3GF wysyła stabilny `pointId` i ponawia dokładnie ten sam pomiar, więc klient nie wymaga zmiany algorytmu kolejki.
- Centralny backend ma obecnie implementację idempotencji w PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110), która dodaje point_id i unikalność per pojazd.
- Zadanie 3GF [#70](https://github.com/gry17051997-commits/3gf/issues/70) śledzi zgodność klienta i test retry.

## Addendum 8: konsolidacja zmian centralnego GPS
- Centralny PR [#110](https://github.com/gry17051997-commits/GrafikPracyApp/pull/110) obejmuje wszystkie trzy poprawki GPS i jest skierowany bezpośrednio do `main`.
- Testy i publikacja 3GF pozostają wstrzymane do czasu zielonego CI i końcowej weryfikacji centralnego API.

- [Pełny inwentarz gałęzi](BRANCH_INVENTORY_2026-12-15.md)

## Addendum 9: plan refaktoryzacji 3GF
- AppRuntime.js ma ok. 204 KB, a LocationService.js ok. 22.6 KB. Utworzono issue [#71](https://github.com/gry17051997-commits/3gf/issues/71) na etapowe rozdzielenie tracking lifecycle, kolejki offline, API i UI.

## Addendum 10: wynik testów centralnego GPS
- Centralny PR #110 uzyskał zielony Central API Check: **53/53 testy backendu**.
- Testy obejmują kontrakt warehouseStops, trasę między różnymi magazynami, postój w magazynie początkowym, SP3 handover, okno 30 minut, północ/DST i retry pointId.
- Pełny APK/Web QA nadal trwa. Nie publikowano.

## Addendum 11: doprecyzowanie zdarzeń postojowych
- Zwykłe postoje poza magazynami nie tworzą osobnych zdarzeń w historii. Ich czas pozostaje w statystyce `stopSeconds`.
- Osobne zdarzenia historii tworzą tylko postoje magazynowe co najmniej 10 minut.
- Central API Check PR #110 na SHA `1f6567b3`: **54/54 testy, 0 błędów**. Pełny Web/Android QA nadal trwa.

- [Inwentarz otwartych Pull Requestów](OPEN_PR_INVENTORY_2026-12-15.md)

## Addendum 12: kontrakt API po stronie 3GF
- Utworzono issue [#72](https://github.com/gry17051997-commits/3gf/issues/72), zależne od centralnego kontraktu API #112 w GrafikPracyApp.

## Addendum 13: szczegółowa weryfikacja 3GF main
- Aktualny main `1a5de247` ma zielony Build Android APK #290.
- Workflow potwierdził application tests, Expo config, APK verification, in-place upgrade compatibility oraz instalację i aktualizację na emulatorze Android.
- Build #290 opublikował GitHub Release w ramach istniejącego workflow.
- Deploy Web #143 zakończył się sukcesem, ale na SHA `670aadc1`, więc nie jest to jeden zweryfikowany zestaw Web+APK dla identycznego commita.
- Link do APK workflow: https://github.com/gry17051997-commits/3gf/actions/runs/49414103080

## Addendum 14: bezpieczeństwo assignments
- Centralny `GET /api/assignments` obecnie zwraca wszystkie aktywne przypisania dla dowolnego zalogowanego użytkownika. Zakres dostępu jest weryfikowany w issue [GrafikPracyApp #113](https://github.com/gry17051997-commits/GrafikPracyApp/issues/113).

## Addendum 15: CI i Maven Central
- W repo GrafikPracyApp równoległy Diagnostic APK zakończył się HTTP 429 z Maven Central podczas pobierania Gson.
- Repo 3GF ma już Diagnostic APK manual-only; to konfiguracja, którą należy przyjąć także w GrafikPracyApp, aby uniknąć dublowania buildów.

## Addendum 16: wynik walidacji centralnego PR #110
- Na SHA `1f6567b3` centralne testy API 54/54, PR Validation Web+Android SUCCESS, release APK zbudowany i zweryfikowany jako artifact, CodeQL SUCCESS.
- Diagnostic APK miał niezależny błąd Maven 429, mimo że główny PR Validation build APK przeszedł.
- Android Runtime Diagnostics jest jeszcze w kolejce. Nie wykonano deploymentu centralnego API.

## Addendum 17: jeden administrator
- Centralny API obecnie dopuszcza tworzenie i promowanie kolejnych adminów. Wymaganie pojedynczego administratora jest zapisane w GrafikPracyApp issue [#114](https://github.com/gry17051997-commits/GrafikPracyApp/issues/114).

## Addendum 18: CI cleanup w repo centralnym
- PR [GrafikPracyApp #115](https://github.com/gry17051997-commits/GrafikPracyApp/pull/115) wyrównuje CI do konfiguracji 3GF, z manual-only diagnostics i cache Gradle.

## Addendum 19: test 36 autoryzacji floty
- PR #115 aktualizuje nieaktualny test centralnego endpointu floty, zachowując obecną politykę admin/employee/locator.

## Addendum 20: mapa szczegółów trasy 3GF WWW
- PR #62 nie był mergeable na aktualnym main. Zmianę iframe resize oraz Android WebView software layer/fixed dimensions przeniesiono na aktualny main w Draft PR [#73](https://github.com/gry17051997-commits/3gf/pull/73). PR #62 zamknięto jako zastąpiony, bez merge; jego gałąź pozostaje zachowana.


## Addendum 3: wznowienie audytu, porównanie gałęzi i infrastruktura (15.12.2026)

### Potwierdzone zasoby Render
Odczyt workspace `My Workspace`:
- `grafik-pracy-api-fra`: web service repozytorium GrafikPracyApp, branch `main`, root `backend`, Frankfurt, plan Free.
- `grafik-pracy-api`: web service tego samego repozytorium/branch/root, Oregon, plan Free.
- Lista instancji PostgreSQL Render: brak instancji.
- Nie znaleziono usługi Render wdrażanej z repozytorium 3GF.
- Nie zmieniono usług, środowisk ani deploymentów. Starszej usługi Oregon nie wyłączać bez potwierdzenia, czy jakikolwiek klient nadal używa jej URL.

### Status integracji
- Centralny GrafikPracyApp PR #110 pozostaje Draft. Central API Check i PR Validation są SUCCESS; APK w PR Validation został zbudowany i zweryfikowany; CodeQL SUCCESS. Android Runtime Diagnostics był queued. Oddzielny Diagnostic APK zakończył się przez Maven Central HTTP 429 przy pobieraniu Gson, po trzech próbach.
- PR #115 w GrafikPracyApp pozostaje Draft; walidacja web/Android, APK verify i CodeQL są SUCCESS.
- 3GF PR #73 dla mapy szczegółów przejazdu pozostaje Draft; PR Validation i CodeQL były in_progress podczas ostatniego odczytu.
- Brak merge/deploy/publikacji w ramach wznowienia audytu.

### Porównanie gałęzi
- `fix/warehouse-stop-trip-splitting-and-map-2026-12-10`: 10 ahead / 102 behind; zmiany backendowej kopii segmentacji i testów są materiałem referencyjnym, nie źródłem do wdrożenia w 3GF.
- `fix/gps-history-build-and-central-api-contract`: 36 ahead / 158 behind; zawiera starszą architekturę i konfigurację, nie scalać całości.
- `fix/3gf-gps-long-running-stability`: 20 ahead / 87 behind; ostatni commit poprawiał raporty weryfikacji podpisu APK, nie stanowi samodzielnego dowodu poprawy długotrwałego GPS.
- `feature/trip-history-final-validation-2026-12-06`: 12 ahead / 139 behind; zawiera zmiany UI/backend historii, ale jest mocno rozbieżna z main.
- Odzyskiwanie zmian ma być selektywne. Właścicielem centralnego API pozostaje GrafikPracyApp, a 3GF pozostaje właścicielem nadajnika GPS i kolejki offline.

### Następny krok
Po uzyskaniu zielonego CI dla PR #73 i potwierdzeniu centralnego kontraktu API wykonać refaktoryzację modułową 3GF, zaczynając od testów charakterystyki LocationService i offline queue. Nie uruchamiać lokalnego backendu 3GF jako osobnej usługi produkcyjnej.

## Addendum 21: automatyczna publikacja centralnego repo
- PR GrafikPracyApp #115 wyklucza zmiany test-only i workflow-only z triggerów APK release i WWW deploy. To zapobiega przypadkowej publikacji podczas porządkowania CI.


## Addendum 4: korekta mapy aktywnego runtime 3GF (15.12.2026)
- Potwierdzona ścieżka startowa: `index.js` -> `App.js` -> `TelematicsApp.js`.
- `AppRuntime.js` nie jest importowany przez aktywną aplikację 3GF w aktualnym main. Wyszukiwanie wykazało referencje w testach, diagnostycznym workflow i dokumentacji.
- Nie należy rozbijać tego pliku na moduły jako aktywnego runtime. Najpierw należy przeprowadzić kontrolę zależności i zdecydować o oznaczeniu/archiwizacji jako legacy, aktualizując testy oraz workflow w osobnym PR.
- Właściwy zakres refaktoryzacji 3GF: aktywny `TelematicsApp.js`, `LocationService.js`, warstwa API i UI historii tras. Zachować GPS w tle, foreground service, watchdog i kolejkę offline.
- Issue #71 zaktualizowano zgodnie z tą korektą. Nie usunięto żadnego pliku.
