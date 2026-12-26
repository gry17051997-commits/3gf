# Bramka wydania: 3GF

## Warunki obowiązkowe

- [ ] Testy aplikacji i testy kontraktu centralnego API zielone.
- [ ] Expo config i native prebuild zielone.
- [ ] APK release zbudowany i ZIP poprawny.
- [ ] Podpis APK zgodny z aktualnie zainstalowaną wersją.
- [ ] package ID zgodny z `pl.grafikpracy.threegf`.
- [ ] versionName i versionCode wyższe od zainstalowanej wersji.
- [ ] Aktualizacja in-place na emulatorze przechodzi.
- [ ] CodeQL zielony.
- [ ] Deploy WWW nie nadpisuje witryny Grafiku Pracy.
- [ ] Rollback gotowy.

## Weryfikacja fizyczna po publikacji

Zgodnie z decyzją Pawła z 26.12.2026 najpierw publikujemy oficjalny APK. Test na fizycznym telefonie i potwierdzenie użytkownika nie są warunkami publikacji. Do czasu rzeczywistej weryfikacji status testu to **oczekujący po wydaniu**.

- [ ] Na oficjalnym APK sprawdzono tracking w tle, utratę sieci, restart urządzenia oraz ponowne wysłanie kolejki.

## Stan 2026-12-16

- Main: `675c1aeb9b09cb08c8d02d0855375c9c5486c65d`.
- Wersja main: 1.4.10 / versionCode 51.
- PR #87 przeszedł PR Validation, build APK, ZIP verification, CodeQL i został scalony.
- PR #88 przygotowuje 1.4.11 / versionCode 52.
- PR #88 musi porównać nowy APK bezpośrednio z artefaktem 1.4.10 i dopiero potem może zostać scalony.
- Nie publikować ani nie udostępniać jako oficjalnego wydania APK, dopóki PR #88 i automatyczny build release na main nie zakończą się sukcesem.
