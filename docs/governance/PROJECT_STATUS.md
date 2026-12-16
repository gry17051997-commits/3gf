# Status projektu: 3GF

Aktualizacja: 2026-12-16  
Gałąź produkcyjna: `main`  
Aktualny commit po poprawce bezpiecznego wylogowania: `675c1aeb9b09cb08c8d02d0855375c9c5486c65d`

## Stan potwierdzony

- Aplikacja Expo Android: `GrafikPracy_Final/`.
- Wersja na main: **1.4.10**, Android `versionCode: 51`.
- Android package: `pl.grafikpracy.threegf`, odrębny od Grafiku Pracy.
- 3GF jest nadajnikiem GPS i klientem centralnego API Grafiku Pracy.
- `LocationService.js` obsługuje tracking foreground/background i trwałą kolejkę offline.
- Stabilny `pointId` jest zachowywany podczas ponawiania wysyłki.
- PR #87 zabezpieczający wylogowanie przy błędzie zatrzymania GPS został scalony. Gdy GPS nie daje się bezpiecznie zatrzymać, aplikacja zachowuje sesję i przypisanie urządzenia.
- Po merge PR #87: PR Validation, APK build, APK verification, CodeQL i Deploy Web na main zakończyły się sukcesem.

## Wydanie 1.4.11

- PR #88 przygotowuje wersję **1.4.11 / versionCode 52**.
- Walidacja ma porównać podpis i metadane nowego APK z artefaktem wersji 1.4.10, który został zbudowany i zweryfikowany w CI.
- PR #88 pozostaje nieopublikowany do czasu zakończenia builda, kontroli podpisu, kontroli wersji i testu aktualizacji.
- Nie ma jeszcze zatwierdzonego linku do nowego wydania 1.4.11.

## Ograniczenia i otwarte ryzyka

- Osobne Firebase Hosting site ID/target dla 3GF nadal wymaga potwierdzenia.
- Oba projekty mają wspólny EAS projectId; wymaga sprawdzenia kanałów OTA i runtimeVersion.
- Dodatkowa usługa Render w Oregonie miała problem DNS z hostem bazy. Nie uruchamiać jej jako drugiego backendu produkcyjnego.
- Test rzeczywistego telefonu po wydaniu pozostaje wymagany: GPS w tle, utrata sieci, restart i opróżnienie kolejki.

## Źródła prawdy

- Kod: `main`.
- Zadania: GitHub Issues, indeks w `TASKS.md`.
- Bramka wydania: `RELEASE_GATE.md`.
