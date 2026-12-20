# Fundament UI logowania i PIN-u

`authTheme.js` definiuje semantyczne kolory, skalę odstępów/promieni/typografii i minimalne rozmiary kontrolek. Współdzielone komponenty z `AuthComponents.js` (`AuthScreen`, `AuthHeader`, `AuthCard`, `AuthField`, `AuthButton`, `AuthMessage`, `AuthCaption`) służą wyłącznie formularzom wejścia i PIN-u w `TelematicsApp.js`.

Pola wymagają widocznej etykiety, otrzymują ją również jako nazwę dostępności i pokazują błąd bezpośrednio pod kontrolką. Przyciski zapewniają wyróżnienie fokusu, stan wciśnięcia i wyłączony stan. `AuthScreen` przewija zawartość i dostosowuje układ do klawiatury ekranowej. `getPinFieldErrors` wiąże istniejące komunikaty walidacji PIN-u z właściwym polem; nie wykonuje walidacji ani żądań.

Nowe widoki nie zmieniają przepływu uwierzytelniania ani PIN-u. Pozostałe ekrany korzystają ze swoich dotychczasowych stylów. Testy znajdują się w `tests/auth-ui.test.js`; używają `node:test` i sprawdzają tokeny, mapowanie błędów oraz kontrakt dostępności komponentów. Repozytorium nie ma test-renderera React Native.
