# QA-GPS-001 • Przypisanie próbki offline i potwierdzenie zapisu

**Ryzyko wymagające decyzji przed integracją.** Przy nieaktualnym przypisaniu telefonu próbka z A może trafić do B. Utrata odpowiedzi po zapisie w A i ponowienie po zmianie auta mogą utworzyć drugi rekord w B. To reprodukcja syntetyczna. Nie badano danych ani wdrożenia produkcyjnego.

## Zakres dowodów

- 3GF main 30ddbc9e36ae9a8f723b7f4ef7132738ab1b4cf7. W GrafikPracy_Final/LocationService.js (146–190, 232–256) lokalny identyfikator auta filtruje kolejkę, a do API idzie sam payload. apiClient.js (67–94) uznaje HTTP 2xx z parsowalnym JSON za sukces. Nadawca nie porównuje odpowiedzi z próbką przed usunięciem.
- [Centralny backend GrafikPracyApp](https://github.com/gry17051997-commits/GrafikPracyApp/blob/82f1c1f79bc4a2d0270e469ecf869964e1bc4e21/backend/server.js#L411-L468). GET urządzenia i POST GPS korzystają z bieżącego aktywnego przypisania tokenu. Porównany fragment od deviceVehicle do końca POST jest identyczny w #189 b4f34942b3e528f07438301133500e892e258c25. Nie jest to ocena całego #189.
- backend/schema.sql (32–43, 87) i gpsHistoryInsert.js. Unikalność obejmuje auto i point_id. Zmiana auta zmienia klucz. Kolejna dezaktywacja aktualizuje updated_at także nieaktywnych wierszy. Nie należy zakładać, że updated_at jest wiarygodnym końcem historycznego przypisania.
- Poprzedni punkt dla kierowcy jest szukany dla wybranego auta przed observedAt. gpsDriverAssignment.js wykorzystuje m.in. historię i postój w SP3. Błędne auto może zmienić kontekst kierowcy. Nie wykazano faktycznego przypisania konkretnej osoby. Konto lokalizatora nie przesądza o kierowcy.

## Odtworzenie

Uruchom z katalogu głównego repozytorium na Node 24 poleceniem `node tests/gps-assignment-ack.test.mjs`. Zestaw poza npm test. Uruchamia fragmenty bieżącego klienta apiPostGps i flushPendingGpsQueue z rzeczywistymi funkcjami polityki kolejki. Sieć, zegar, pamięć i reguły serwera są symulowane. Testy RISK potwierdzają wadliwe zachowanie. Po uzgodnieniu poprawki należy odwrócić te oczekiwania.

| Próba | Obserwacja |
|---|---|
| Lokalnie B, punkt A | Pozostaje w kolejce bez wysyłki |
| Lokalnie A, serwer B | Serwer modelowy przyjmuje w B, klient usuwa z A |
| Trzy punkty, ACK pierwszego, utrata odpowiedzi drugiego | Pierwszy usunięty, drugi i trzeci pozostają. Ponowienie zachowuje czas i pointId |
| Powtórzenie drugiego dla A, następnie wariant z B | W tym samym aucie deduplikacja działa. Po zmianie auta powstaje kopia w B |
| 2xx z ok=false, innym ID, autem, pustym czasem lub pustym obiektem | Klient usuwa wpis w każdym wariancie |
| A → B → A | Brak tożsamości okresu przypisania w żądaniu |

Dodatkowa lokalna próba na kodzie centralnym z powyższego SHA obejmowała rzeczywisty handler i insertGpsHistoryPoint z atrapami SQL, walidacji, geometrii i rozpoznawania kierowcy. Trzykrotnie przekazano identyczną próbkę, zmieniając aktywne auto w atrapie kolejno na A, A, B. Model SQL zwracał konflikt według indeksu (vehicle_id, point_id). Wyniki to zapis A, duplikat A, zapis B. Wyszukiwanie poprzedniego punktu następowało kolejno dla A, A, B. Brak testu PostgreSQL, telefonu i współbieżnych transakcji.

## Minimalny plan do uzgodnienia

1. Koordynator ustala wiarygodne okresy [od, do), stabilną tożsamość urządzenia niezależną od rotacji tokenu oraz obsługę cofniętych uprawnień. Niepewny czas, luki, nakładanie przedziałów i brak uprawnienia wymagają zatrzymania do uzgodnienia. Nie przypisywać domyślnie do obecnego auta.
2. Najpierw API. Po uwierzytelnieniu sprawdzać historyczne przypisanie według czasu obserwacji w spójnej transakcji. Dla istniejącego zdarzenia powiązanego z urządzeniem i pointId sprawdzać zgodność treści przed zwrotem pierwotnego wyniku. Konflikt nie może modyfikować pozycji bieżącej ani historii. Starszy klient wymaga odpowiedzi spoza 2xx przy braku potwierdzenia. Uzgodnić ścieżkę dla trwale zablokowanego pierwszego wpisu.
3. Po uzgodnieniu kontraktu klient utrwala okres, oczekiwane auto, niezmienny czas i ID. Porównuje potwierdzony zapis lub zgodny duplikat ze wszystkimi polami, uwzględniając format UTC i normalizację UUID. Usuwa tylko wskazany wpis. Brak zgodnego ACK zachowuje próbkę. Nie modyfikować wstecz niejednoznacznych starych wpisów.
4. Przed wdrożeniem wykonać niezależne testy granicy t−1/t, zmiany tokenu, zmiany przypisania podczas transakcji, A → B → A, braku odpowiedzi, zgodności starszych klientów i kontekstu kierowcy w SP3. Wymagany jeden poprawny zapis albo zachowana próbka do uzgodnienia. Wycofanie pakietu audytowego przez zamknięcie szkicu bez scalania.
