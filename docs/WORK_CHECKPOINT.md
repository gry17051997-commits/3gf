# Checkpoint prac 3GF

Ten plik służy do bezpiecznego wznowienia prac nad 3GF. Kanoniczny łączny rejestr obu projektów znajduje się w [GrafikPracyApp/docs/ECOSYSTEM_PROGRESS.md](https://github.com/gry17051997-commits/GrafikPracyApp/blob/main/docs/ECOSYSTEM_PROGRESS.md). Nie twórz drugiego, sprzecznego wskaźnika postępu.

## Ostatni zapisany stan

- Data zapisu: 2026-12-19
- Repozytorium: gry17051997-commits/3gf
- Gałąź: main
- Ostatni commit kodu produktu przed dodaniem rejestru: 2ed7365f26961cdaa9604fd71880e188bfeabbb8
- Rejestr kanoniczny: https://github.com/gry17051997-commits/GrafikPracyApp/blob/main/docs/ECOSYSTEM_PROGRESS.md
- Status ostatniego etapu: wdrożenie mechanizmu rejestru rozpoczęte; brak jeszcze zakończonego zadania produktowego w ramach tego etapu.

## Stan pracy

- Data weryfikacji: 2026-12-19, 22:25 CET.
- Aktualny main po scaleniu PR #116: 6847cc3dcbb9eaaeefd490cb9761552e6621adff. Wydanie v1.4.12 pozostaje ostatnim APK produkcyjnym; commit #116 nie tworzy nowego wydania.
- Wydanie v1.4.12 potwierdzone w GitHub Releases z assetem app-release.apk. Dzienny limit APK 3GF został wykorzystany.
- Runy na main dla wydania v1.4.12: Workflow and Test Validation PASS (50515072573), Central API Check PASS (50515072574), CodeQL Advanced PASS (50515072581), Validate Web Export PASS (50515072564), Build Android APK PASS (50515072584).
- PR #100 (wydzielenie polityki porównywania wersji) nadal otwarty, draft i mergeable=false. Nie scalać ani nie aktualizować bez rozwiązania rozbieżności/konfliktów i ponownej walidacji.
- Otwarte PR-y #104 i #102 z historycznego checkpointu nie są obecnie na liście otwartych PR; nie zakładać, że nadal są aktywne. Odtworzyć ich status z historii/commitów przed ponownym przypisaniem zadania.
- Zmiana produktowa PR #116 została scalona 2026-12-20; szczegóły i dowody poniżej. Nie wykonano testów fizycznych telefonu.

## Następny konkretny krok

1. Zająć się najważniejszym niezakończonym zadaniem stabilizacji GPS lub aktywnego runtime, które nie koliduje z PR #100.
2. Przed ryzykowną zmianą utworzyć backup aktualnego main, dodać test reprodukujący problem i wykonać poprawkę.
3. Nie scalać PR #100, dopóki nie będzie mergeable i wszystkie kontrole nie przejdą.
4. Nie publikować kolejnego APK 3GF w dniu 2026-12-19.

## Szablon kolejnego checkpointu

- Data i godzina:
- Branch:
- SHA:
- Zadanie:
- Zmienione pliki:
- Testy i wyniki:
- CI / run ID / URL:
- PR:
- Backup:
- Ryzyka / blokady:
- Następny krok:


## Aktualizacja etapu GPS: walidacja współrzędnych kolejki (2026-12-19, 23:33 CET)

- Repozytorium: gry17051997-commits/3gf
- Branch roboczy: fix/gps-queue-coordinate-validation-2026-12-19
- Baza branch: main SHA 2ff9e4eba05cc9aa072df48382e6f8ca54083e17
- PR: #116, https://github.com/gry17051997-commits/3gf/pull/116
- Head SHA: 5e9ab6a298efe10e7194bb8cd07881f25554eba6
- Zmiany: GrafikPracy_Final/locationQueuePolicy.js; GrafikPracy_Final/tests/location-queue-policy.test.js
- Działanie: normalizacja trwałej kolejki GPS odrzuca brakujące, niefinitywne i poza zakresem współrzędne; tekstowe wartości liczbowe są normalizowane.
- Test regresyjny dodany dla brakujących, niepoprawnych i przekraczających zakres współrzędnych.
- Testy CI: nie pojawił się jeszcze run dla head SHA w pierwszym odczycie Actions. Nie deklarować testów jako zaliczonych.
- PR otwarty, mergeable=false przy utworzeniu. Nie scalać przed CI i sprawdzeniem zgodności starych rekordów kolejki.
- Test fizyczny telefonu: niewykonany.
- Następny krok: sprawdzić workflow PR #116, przeanalizować logi i potwierdzić, czy historyczne rekordy GPS zawsze mają latitude/longitude; naprawić ewentualne regresje przed merge.


## Checkpoint po scaleniu PR #116 (2026-12-20)

- Repozytorium: gry17051997-commits/3gf
- Branch: main
- Aktualny SHA main: 6847cc3dcbb9eaaeefd490cb9761552e6621adff
- Zadanie: utwardzenie walidacji współrzędnych trwałej kolejki GPS.
- Branch roboczy: fix/gps-queue-coordinate-validation-2026-12-19; PR #116: https://github.com/gry17051997-commits/3gf/pull/116; status: MERGED.
- Pliki: GrafikPracy_Final/locationQueuePolicy.js; GrafikPracy_Final/tests/location-queue-policy.test.js.
- Testy PR head 5e9ab6a298efe10e7194bb8cd07881f25554eba6: PR Validation PASS (50548483257), Workflow and Test Validation PASS (50548483278), CodeQL Advanced PASS (50548483203).
- Merge commit: 6847cc3dcbb9eaaeefd490cb9761552e6621adff. CodeQL na main po merge PASS (50548494241, SHA edb2427fe802b96d2261fb614a4e3fb351e19a03). Testy PR przeszły; nie uruchamiano ponownie całego zestawu po merge.
- Backup: nie dotykano istniejących danych ani migracji; zmiana walidacji wejścia kolejki. Rollback: revert merge commit 6847cc3dcbb9eaaeefd490cb9761552e6621adff.
- Ryzyka: niezweryfikowane odczyty starszych rekordów na fizycznym urządzeniu, restart/utrata sieci i zachowanie w tle.
- Publikacja: brak nowego APK. Ostatni release v1.4.12 opublikowano 2026-12-19; brak pełnych bramek nowego wydania (podpis/aktualizacja/emulator), nie publikować.
- Następny krok: kontynuować niezależną stabilizację kolejki GPS/ACK i odzyskiwania po awarii, najpierw test reprodukujący dla zachowania ACK/retry, bez konfliktu z PR #100.


## Checkpoint po scaleniu PR #121 (2026-12-20, 21:35 CET)

- Aktualny main SHA: fb7b50bcca797f10544343f38c644477f54ac2e2.
- PR #121: MERGED przez squash do main. Branch: copilot/pin-actions-pr-validation; head SHA 8611ea86cb20abf4be3cd8bb22f78404789208fe; merge commit fb7b50bcca797f10544343f38c644477f54ac2e2.
- Zmieniono wyłącznie .github/workflows/pr-validation.yml: pięć bezpośrednich zależności Actions przypięto do pełnych SHA upstream. Każdy SHA odpowiada dokładnie wskazanemu tagowi wydania.
- PR Validation 50673801127 PASS; Workflow and Test Validation 50673801145 PASS; CodeQL Advanced 50673801139 PASS. PR Validation przeszło eksport WWW, build APK, kontrolę integralności APK i kompatybilność aktualizacji in-place.
- Niezależny audyt referencji potwierdził 5 pełnych SHA i 0 nierozwiązanych wpisów. Nie zmieniano uprawnień, sekretów, środowisk, API, GPS ani danych.
- Po merge Workflow and Test Validation 50676739022 zakończył się PASS; CodeQL Advanced 50676739016 pozostaje IN_PROGRESS. Przed dalszymi zmianami w workflow należy sprawdzić jego wynik końcowy.
- Nie opublikowano nowego APK ani nie wykonano deployu. Nie wykonano testów fizycznego telefonu.
- Następny krok: monitorować dwa runy post-merge, następnie wrócić do stabilizacji GPS/ACK/odzyskiwania po awarii. Nie dotykać workflow PR Validation, dopóki post-merge CI nie zakończy się.


## Checkpoint kontroli po merge PR #121 (2026-12-20, 22:26 CET)

- PR #121 pozostaje scalony; post-merge Workflow and Test Validation 50676739022 PASS oraz CodeQL Advanced 50676739016 PASS. Wcześniejszy stan IN_PROGRESS został rozwiązany.
- Aktualny main SHA 3GF: a044ff9342bb49b49797296e23385ea32e914a26. Najnowszy CodeQL Advanced 50676857679 PASS.
- PR #100 nadal OPEN, DRAFT i mergeable=false. Nie aktualizować ani nie scalać bez osobnego rozwiązania konfliktów/rozbieżności i ponownej walidacji.
- Issue #118 pozostaje przygotowane z etykietą copilot-ready, bez assignee, bez brancha copilot/3gf-ux-ui-inventory i bez PR. Zadanie nie zostało uruchomione przez Copilot. Dostępne narzędzia GitHub nie udostępniają dedykowanej operacji startu Coding Agent; ręczny krok: Issue #118 > Assignees > Copilot > Assign, jeśli Copilot jest dostępny na koncie i w repozytorium.
- Analiza aktywnego zakresu GPS potwierdza istniejące moduły locationQueuePolicy.js i locationQueueStorage.js oraz testy walidacji, transakcyjnego zapisu, recovery po przerwaniu i serializacji współbieżnych writerów. Nie wprowadzano zmian w krytycznej ścieżce GPS/ACK w tym etapie, ponieważ wymaga to nowego testu reprodukującego i odizolowanego PR.
- Issue #71 nadal otwarte; pozostały map preview/historia/filtry, audyt referencji AppRuntime.js oraz testy fizyczne GPS w tle, po restarcie i synchronizacji. Nie zamykać na podstawie samych testów CI.
- Nie opublikowano nowego APK ani nie wykonano deployu. Nie wykonano testów fizycznego telefonu.
- Następny krok: przygotować kontrolowany test ACK/retry na izolowanym branchu głównego procesu, z backupem main i bez delegowania krytycznej synchronizacji/API/produkcji. Ponownie ocenić zadania dokumentacyjne dla Copilota, unikając duplikatu Issue #118.


## Korekta statusu Issue #118 (2026-12-20, 22:27 CET)

- Ponowny odczyt Issue #118 wykazał assignees: gry17051997-commits oraz kflkfl17. To nie jest potwierdzenie uruchomienia Copilot Coding Agent.
- Nadal nie potwierdzono oczekiwanego brancha copilot/3gf-ux-ui-inventory ani PR powiązanego z Issue #118. Status agenta: niepotwierdzony; nie klasyfikować jako rozpoczętego.
- Aby uznać delegowanie za uruchomione, wymagany jest potwierdzony wpis Copilot w Assignees lub widoczna sesja/branch/PR agenta. Nie używać zwykłego przypisania konta kflkfl17 jako dowodu.
