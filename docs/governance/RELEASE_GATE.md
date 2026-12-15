# Bramka wydania: 3GF

Aktualizacja: 2026-12-15

## Zasada
Nie publikować APK 3GF przed sprawdzeniem kompatybilności z aktualnym centralnym API i końcową walidacją na Androidzie.

## Android i GPS
- [ ] npm ci i testy 3GF zielone.
- [ ] Expo config i native prebuild zielone.
- [ ] APK build i ZIP/signature verification zielone.
- [ ] Emulator install/launch/upgrade zielone.
- [ ] Test na rzeczywistym telefonie.
- [ ] Background tracking i foreground service działają po przełączaniu aplikacji.
- [ ] Uprawnienia lokalizacji i powiadomień potwierdzone.
- [ ] Offline queue działa po utracie sieci i restarcie.
- [ ] pointId pozostaje stabilny przy retry; duplicate:true jest akceptowane.
- [ ] GPS przypisuje się do właściwego pojazdu i kierowcy.

## Central API i historia tras
- [ ] API origin wskazuje centralny backend GrafikPracyApp.
- [ ] Klient obsługuje warehouseStops i szczegóły trasy.
- [ ] Trasa kończy się dopiero na innym magazynie po 10-minutowym postoju.
- [ ] Postój magazynowy jest widoczny między trasami z nazwą magazynu.
- [ ] Zwykłe postoje poza magazynami nie są osobnymi zdarzeniami.
- [ ] Filtry kierowca/dzień/tydzień/zmiana działają.
- [ ] Odczyt historii i role mają prawidłowy zakres.

## WWW i infrastruktura
- [ ] Firebase Hosting site 3GF jest oddzielony od Grafiku Pracy.
- [ ] Deploy WWW i APK są zweryfikowane dla tego samego SHA.
- [ ] EAS project ID i kanały OTA są potwierdzone.
- [ ] Nie ma drugiego aktywnego backendu Render, chyba że jest celowo utrzymywany i opisany.
- [ ] Rollback gotowy.

## Stan 2026-12-15
Main 3GF SHA 1a5de247 ma udany APK build #290, testy aplikacji, APK verify i emulator install/upgrade. Deploy Web #143 jest zielony na innym SHA. Centralny PR #110 ma 54/54 testy, PR Validation Web+Android i CodeQL zielone, ale nie jest jeszcze wdrożony. Nie publikowano nowego APK 3GF.
