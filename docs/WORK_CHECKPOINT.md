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
- Aktualny main: produktowy punkt odniesienia pozostaje commit 2ed7365f26961cdaa9604fd71880e188bfeabbb8 (wydanie v1.4.12); późniejsze commity w main dotyczą dokumentacji rejestru.
- Wydanie v1.4.12 potwierdzone w GitHub Releases z assetem app-release.apk. Dzienny limit APK 3GF został wykorzystany.
- Runy na main dla wydania v1.4.12: Workflow and Test Validation PASS (50515072573), Central API Check PASS (50515072574), CodeQL Advanced PASS (50515072581), Validate Web Export PASS (50515072564), Build Android APK PASS (50515072584).
- PR #100 (wydzielenie polityki porównywania wersji) nadal otwarty, draft i mergeable=false. Nie scalać ani nie aktualizować bez rozwiązania rozbieżności/konfliktów i ponownej walidacji.
- Otwarte PR-y #104 i #102 z historycznego checkpointu nie są obecnie na liście otwartych PR; nie zakładać, że nadal są aktywne. Odtworzyć ich status z historii/commitów przed ponownym przypisaniem zadania.
- Zmiany produktowe w tym uruchomieniu: brak. Nie wykonano testów fizycznych telefonu.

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
