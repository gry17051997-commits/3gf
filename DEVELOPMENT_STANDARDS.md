# Standard rozwoju i utrzymania aplikacji

Ten dokument jest obowiązującym standardem pracy nad aplikacją. Dotyczy wszystkich zmian funkcjonalnych, wizualnych, technicznych, konfiguracji i procesu wydawania wersji.

## 1. Brak regresji
- Każda zatwierdzona funkcja musi zachować dotychczasowe działanie po kolejnych zmianach.
- Nie wolno usuwać, ukrywać, osłabiać ani zmieniać zachowania zatwierdzonej funkcji bez wyraźnej zgody właściciela projektu.
- Każda zmiana musi uwzględniać zależności i skutki uboczne.
- Test nowej funkcji nie zastępuje testów regresyjnych.

## 2. Jedno źródło prawdy
- `main` jest jedyną gałęzią wydania produkcyjnego.
- APK wolno budować wyłącznie z zatwierdzonego commita na `main`.
- Specyfikacja, dokumentacja funkcji i konfiguracja muszą wskazywać aktualny stan.
- Nie wolno mieszać kodu z różnych gałęzi ani przypadkowo przywracać starszych plików.

## 3. Audyt przed zmianą
Przed implementacją należy:
- sprawdzić aktualny kod i zachowanie funkcji;
- ustalić pliki, moduły, zależności i integracje, których dotyczy zmiana;
- sprawdzić istniejące testy i wcześniejsze decyzje;
- opisać zakres, ryzyko i kryteria akceptacji;
- wykryte problemy poza zakresem zgłosić osobno, bez samowolnego rozszerzania zmian.

## 4. Testy regresyjne
- Każda zmiana wymaga testu nowego zachowania oraz odpowiednich testów regresyjnych.
- Testy obejmują również powiązane ścieżki użytkownika, zapis i odczyt danych, synchronizację, działanie offline oraz obsługę błędów, jeżeli dotyczą zmienianego obszaru.
- Testy automatyczne należy uruchamiać w CI. Brak automatycznego testu należy uzupełnić kontrolą ręczną i odnotować ograniczenie.
- Nie wolno deklarować testu jako zaliczonego bez rzeczywistego wyniku.

## 5. Ochrona danych
- Aktualizacja nie może bez zgody usuwać historii, ręcznych zmian, ustawień, danych offline ani identyfikatorów rekordów.
- Migracje danych muszą być jawne, wersjonowane i bezpieczne.
- Migracja powinna mieć strategię odzyskania lub odtworzenia danych.
- Nie wolno wykonywać destrukcyjnych operacji na danych produkcyjnych w ramach zwykłej poprawki.

## 6. Małe i odwracalne zmiany
- Zmiana powinna mieć możliwie wąski zakres i jasno określony cel.
- Nie należy przebudowywać niezwiązanych modułów przy okazji drobnej poprawki.
- Każdy commit powinien być logicznie spójny i opisywać konkretną zmianę.
- Należy zachować możliwość wycofania zmiany bez utraty niezależnych poprawek.

## 7. Kontrola wydania
Wydanie można uznać za gotowe dopiero po:
- pomyślnym zakończeniu wymaganych testów i kontroli;
- poprawnej kompilacji APK;
- weryfikacji identyfikatora pakietu, nazwy aplikacji i punktu wejścia;
- potwierdzeniu zgodności podpisu z poprzednią wersją;
- potwierdzeniu, że Androidowy `versionCode` jest większy niż w poprzednim wydaniu;
- sprawdzeniu artefaktu i linku do pobrania.
Sama udana kompilacja nie oznacza, że aplikacja została przetestowana na urządzeniu.

## 8. Wersjonowanie i kopie bezpieczeństwa
- Przed ryzykowną zmianą należy utworzyć punkt przywracania.
- Każde wydanie ma unikalny numer wersji i rosnący `versionCode`.
- Każdy artefakt musi być powiązany z dokładnym commitem źródłowym.
- Nie wolno obniżać `versionCode), zmieniać klucza podpisującego ani nadpisywać stabilnego wydania bez kontroli zgodności i zgody.

## 9. Dokumentacja funkcji
Dla istotnych funkcji należy dokumentować:
- cel i oczekiwane zachowanie;
- ograniczenia i zależności;
- lokalizację logiki;
- kryteria akceptacji i sposób testowania;
- istotne decyzje architektoniczne.
Dokumentacja musi być aktualizowana razem ze zmianą kodu.

## 10. Przejrzystość zmian
- Każda zmiana musi być opisana w PR i raporcie.
- Należy wskazać zmienione pliki, powód, ryzyko, wyniki testów i wpływ na dane.
- Nie wolno wprowadzać niezgłoszonych zmian w wyglądzie, zachowaniu, uprawnieniach, konfiguracji ani integracjach.
- Problemy poza zakresem zgłasza się osobno.

## 11. Gałęzie i kontrolowane scalanie
- Nie wolno wykonywać bezpośrednich commitów na `main`.
- Każda zmiana powstaje na osobnej gałęzi roboczej.
- Zmiany trafiają do `main` wyłącznie przez Pull Request.
- PR musi zawierać opis, zakres, kryteria akceptacji i wyniki kontroli.
- Przed scaleniem należy sprawdzić aktualność gałęzi względem `main`, konflikty, testy i przegląd różnic.
- Nie wolno scalać PR z niezaliczonymi wymaganymi kontrolami.
- Scalanie wymaga zatwierdzenia właściciela projektu. Nie wolno automatycznie scalać PR tylko dlatego, że CI jest zielone.

## 12. Statusy prac
Statusy raportujemy oddzielnie:
1. Zaimplementowane: zmiana jest w kodzie.
2. Przetestowane: wymagane testy zakończyły się sukcesem.
3. Zbudowane: APK zostało poprawnie utworzone i zweryfikowane.
4. Opublikowane: użytkownik ma dostęp do właściwego artefaktu.
Nie wolno utożsamiać tych statusów ani deklarować zakończenia bez potwierdzenia.

## 13. Ograniczenia kosztowe
- Domyślnie korzystamy z bezpłatnych narzędzi i istniejącej infrastruktury.
- Nie wolno uruchamiać płatnych usług, planów, hostingu ani zasobów generujących opłaty bez wcześniejszej, wyraźnej zgody właściciela projektu.

## 14. Zasada nadrzędna
Stabilność, integralność danych i zachowanie zatwierdzonych funkcji mają pierwszeństwo przed szybkością wdrożenia. Jeśli nie da się potwierdzić bezpieczeństwa zmiany, należy zatrzymać wdrożenie, opisać ryzyko i poprosić o decyzję.
