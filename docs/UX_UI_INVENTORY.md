# Inwentarz UX/UI 3GF

## Zakres i sposób czytania

Inwentarz opisuje stan kodu na `main` (`6dc9e46`), bez wnioskowania o wyglądzie uruchomionej aplikacji poza tym, co wynika z implementacji. „Aktywne wejście” oznacza komponent osiągalny od skonfigurowanego punktu startowego Expo. Widoki w `AppRuntime.js` są opisane osobno: plik definiuje rozbudowany interfejs Grafik Pracy, ale aktywne `App.js` importuje `TelematicsApp.js`, nie `AppRuntime.js`.

Fakty poniżej są potwierdzone kodem. Nieobecność określonej obsługi oznacza „nie ustalono z kodu” lub „brak jawnie zaimplementowanego stanu”, a nie gwarancję, że zachowanie nie występuje poza repozytorium.

## Punkt wejścia i nawigacja aktywnej aplikacji

Przepływ uruchomienia: [`GrafikPracy_Final/index.js`](../GrafikPracy_Final/index.js) rejestruje [`App.js`](../GrafikPracy_Final/App.js), który otacza [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js) komponentem `CrashBoundary`.

`TelematicsApp` nie korzysta z routera ekranów. Renderuje warunkowo widoki logowania, blokady PIN lub główną część aplikacji. Po odblokowaniu dolna nawigacja ma dwie pozycje:

| Klucz | Etykieta | Zawartość |
|---|---|---|
| `live` (domyślny) | GPS | Lokalizacja na żywo, konfiguracja urządzenia lokalizatora, strefy magazynów, diagnostyka i osadzona historia tras. |
| `updates` | Aktualizacje | Sprawdzanie wydania, pobieranie i instalacja APK (funkcje instalacji dotyczą Androida). |

Linki `grafikpracy3gf://vehicle/{vehicleId}` wybierają pojazd, a `grafikpracy3gf://trip/{vehicleId}/{tripId}` wybierają pojazd i przekazują identyfikator początkowej trasy do historii. To przejścia do zawartości głównego widoku, a nie osobne pozycje nawigacji. Zmiana pojazdu resetuje stan mapy i historię ponownie pobieraną dla tego pojazdu.

## Ekrany i widoki osiągalne z aktywnego wejścia

### 1. Uruchamianie i ekran diagnostyczny błędu

- **Cel i pliki:** `CrashBoundary` w [`App.js`](../GrafikPracy_Final/App.js) wyświetla aplikację potomną, a w razie błędu renderowania ekran diagnostyki.
- **Stany UI:** zwykłe renderowanie; ekran błędu bieżącej sesji; ekran diagnostyki zapisanej podczas poprzedniego uruchomienia. Diagnostykę można przewijać, skopiować lub wyczyścić i kontynuować. Odczyt i zapis diagnostyki używa `AsyncStorage`.
- **GPS/API:** sam ekran granicy błędów nie odpytuje GPS ani API. Może przejąć błędy z dowolnego potomka; przechowywanie diagnostyki jest lokalne.
- **Nieustalone:** zachowanie po błędzie natywnym poza zakresem React error boundary oraz to, czy każde odrzucenie asynchroniczne zostanie tu przechwycone.

### 2. Logowanie i wznowienie sesji

- **Cel i pliki:** uwierzytelnienie istniejącym kontem; [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js), [`apiClient.js`](../GrafikPracy_Final/apiClient.js).
- **Wejście/wyjście:** e-mail i hasło; udane logowanie zapisuje użytkownika i token sesji, po czym prowadzi do kontroli PIN. Nie ma tu formularza rejestracji.
- **Stany UI:** ekran startowy z `ActivityIndicator`; formularz logowania; etykieta „LOGOWANIE…” podczas żądania; jawny błąd danych logowania lub innego błędu; przy błędzie połączenia przycisk ponowienia. Przy wznowieniu aplikacja odczytuje lokalny profil i odpytuje `/me`; przy błędzie sieci może zachować profil w pamięci i wyświetlić tryb ograniczony. Odpowiedź 401/403 usuwa lokalną sesję i wymaga ponownego logowania.
- **Zależności:** API `/auth/login`, `/me`, `/auth/logout`; lokalny `AsyncStorage` dla profilu i tokenu. Konfiguracja API pochodzi z `EXPO_PUBLIC_API_URL`.
- **GPS:** brak odczytu lokalizacji na tym ekranie. Po logowaniu może rozpocząć się dalsze odświeżanie GPS w tle aplikacji.
- **Nieustalone:** brak w tym widoku funkcji odzyskiwania hasła, rejestracji lub szczegółowej diagnostyki przyczyn niedostępności serwera.

### 3. Blokada aplikacji / konfiguracja PIN

- **Cel i pliki:** ekran ochrony interfejsu po uwierzytelnieniu; kod w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js), wywołania w [`apiClient.js`](../GrafikPracy_Final/apiClient.js).
- **Przepływ:** odpytywanie statusu wspólnego PIN-u; jeśli nie jest skonfigurowany, konto administratora może ustawić cztery cyfry; pozostali użytkownicy widzą informację, że PIN musi ustawić administrator. Po konfiguracji użytkownik wpisuje PIN, aby odblokować interfejs. Administrator ma także reset PIN-u potwierdzany hasłem. Ustawienie lokalne pozwala wyłączyć blokadę na tym urządzeniu.
- **Stany UI:** oczekiwanie na preferencję lokalną; sprawdzanie statusu PIN; konfiguracja, wpisywanie PIN-u, komunikaty walidacji i błędów; komunikat czasowego zablokowania po nadmiarze nieudanych prób. Po przejściu aplikacji w tło blokada jest ponownie aktywowana, o ile lokalnie jej nie wyłączono.
- **Zależności:** API statusu/ustawienia/weryfikacji `/security/pin`; reset weryfikuje hasło przez `/auth/login`. Preferencja pominięcia blokady jest lokalna.
- **GPS:** odczytuje konfigurację/diagnostykę lokalnej usługi, aby pokazać, czy śledzenie jest potwierdzone jako aktywne; kod wyjaśnia, że blokada interfejsu nie zatrzymuje usługi GPS.
- **Nieustalone:** ten PIN nie jest nawigacyjną rolą ani ekranem uprawnień GPS; kod nie określa zachowania systemowego poza wywołaniami wskazanymi powyżej.

### 4. GPS — lokalizacja na żywo, wybór pojazdu i mapa

- **Cel i pliki:** główna zakładka `GPS` w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js); klient API w [`apiClient.js`](../GrafikPracy_Final/apiClient.js); HTML mapy w [`liveMapHtml.js`](../GrafikPracy_Final/liveMapHtml.js); strefy w [`warehouseLocations.js`](../GrafikPracy_Final/warehouseLocations.js).
- **Zawartość i przepływ:** pobiera listę pojazdów dostępnych zalogowanemu użytkownikowi, pozwala wybrać pojazd, pokazuje prędkość, współrzędne, wiek pozycji i mapę. Przycisk odświeżania oraz cykliczne odświeżanie aktualizują dane. W przeglądarce używa `iframe`, na platformie natywnej `WebView`. Źródłem kafelków jest MapTiler, jeśli skonfigurowano klucz, w przeciwnym razie OpenStreetMap; w wygenerowanej mapie jest awaryjne przejście na kafelki OpenStreetMap po błędzie MapTiler.
- **Stany UI:** pobieranie/odświeżanie; komunikat błędu API; brak pojazdu („brak przypisanego pojazdu lub brak dostępu”); pojazd bez współrzędnych; wybrany pojazd z danymi mapy. Błąd pobrania jest prezentowany jako tekst. Kod nie pokazuje dedykowanego skeletonu/placeholdera ładowania listy.
- **Zależności:** `apiGetGps()` pobiera `/gps/vehicles`; dane lokalizacji pochodzą z centralnego API. Mapa wymaga zewnętrznych zasobów kafelków i skryptów mapy.
- **GPS i role:** widok obserwuje lokalizacje pojazdów z API, nie pobiera na tym ekranie pozycji telefonu. Komentarz w kodzie stwierdza, że zalogowani użytkownicy poza gościem widzą aktywną flotę; aktywna aplikacja nie ma trybu gościa.
- **Nieustalone:** brak świeżej pozycji nie rozróżnia w samym widoku wszystkich przyczyn (np. brak nadajnika, brak przypisania, brak dostępu). Nie da się ustalić gwarantowanej dostępności kafelków ani precyzji danych w terenie.

### 5. GPS — konfiguracja nadajnika lokalizatora

- **Cel i pliki:** sekcja „Urządzenie GPS” wyświetlana wyłącznie dla roli `locator` w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js), współpracująca z [`LocationService.js`](../GrafikPracy_Final/LocationService.js) i [`apiClient.js`](../GrafikPracy_Final/apiClient.js).
- **Przepływ:** wpisanie i zapis tokenu urządzenia; uruchomienie lub zatrzymanie śledzenia; po uruchomieniu widok odświeża dane i diagnostykę. Token jest lokalny dla urządzenia.
- **Stany UI:** token niezapisany/zapisany; śledzenie włączone/wyłączone; przyciski niedostępne podczas operacji lub gdy ich stan nie pozwala na działanie; błędy z czytelnymi komunikatami dla braku tokenu, przypisania, zgody na lokalizację na pierwszym planie lub w tle, wyłączonych usług lokalizacji i brakującej konfiguracji API.
- **Zależności GPS/API:** uprawnienia lokalizacyjne i usługa tła obsługiwane przez `LocationService`; wysyłka punktów do centralnego API i przypisanie urządzenia po stronie serwera. Konto administratora nie widzi tej sekcji jako nadajnik.
- **Nieustalone:** aktualne ustawienia uprawnień systemu operacyjnego i ich dialogi zależą od platformy/urządzenia; ich rzeczywisty wygląd nie wynika z kodu widoku.

### 6. GPS — magazyny i strefy

- **Cel i pliki:** zwijana sekcja w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js) korzystająca z [`warehouseLocations.js`](../GrafikPracy_Final/warehouseLocations.js).
- **Zawartość:** przełącznik „POKAŻ/ZWIŃ”; po rozwinięciu lista nazw stref, współrzędnych, promieni oraz odnośnik „MAPA” otwierający zewnętrzny adres mapy.
- **Stany UI:** zwinięta albo rozwinięta lista. Brak osobnego wskaźnika ładowania lub błędu w sekcji.
- **Zależności GPS/API:** współrzędne i promienie są prezentowane z helpera stref; odnośnik wymaga zewnętrznej mapy. Sekcja nie pyta o bieżącą pozycję urządzenia.
- **Nieustalone:** w aktywnym widoku nie ma edycji ani kalibracji stref.

### 7. GPS — diagnostyka usługi i kolejki

- **Cel i pliki:** sekcja diagnostyczna w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js), dane z [`LocationService.js`](../GrafikPracy_Final/LocationService.js).
- **Zawartość/stany:** pokazuje czasy pomiarów i wysyłek, wielkość kolejki, ponowienia, odrzucenia, automatyczne wznowienia oraz dostępne komunikaty błędów; brak wartości wyświetla się jako „brak danych” lub zero. Błąd odczytu diagnostyki trafia do wspólnego komunikatu błędu.
- **Zależności:** lokalny stan GPS i kolejki wysyłkowej, a także aktywność usługi połączonej z API. Widok sam nie ma oddzielnej akcji naprawczej.
- **Nieustalone:** kod nie pozwala z UI wywnioskować, czy system operacyjny w każdej chwili pozwoli na nieprzerwaną usługę w tle.

### 8. Historia tras, statystyki i szczegóły pomiaru (osadzona w GPS)

- **Cel i pliki:** [`TripHistoryPanel.js`](../GrafikPracy_Final/TripHistoryPanel.js), osadzony pod lokalizacją wybranego pojazdu w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js); filtry/statystyki: `tripHistoryFilters.js`, `driverStats.js`; mapy: `tripMapHtml.js`, `warehouseLocations.js`; API: `apiClient.js`.
- **Zawartość i przepływ:** statystyki kierowców z wyborem okresu i osoby; lista tras/postojów z zakresem „30 dni” lub „Powyżej 30 dni”, filtrami okresu/kierowcy/zmiany i podsumowaniem kilometrów, tras oraz czasu. Otwarcie trasy pobiera szczegóły i wyświetla modal z mapą; kliknięty pomiar GPS może otworzyć drugi modal szczegółów punktu. Administrator widzi akcję nieodwracalnego czyszczenia historii z potwierdzeniem. Link zewnętrzny otwiera trasę w Google Maps.
- **Stany UI:** lista pusta z tekstem „Brak zapisanych przejazdów w tym zakresie”; ręczne odświeżanie; pobieranie szczegółu z komunikatem dopasowania śladu; błędy pobrania/odświeżenia i ochrona przed danymi pojazdu o niezgodnym ID; brak punktów trasy uniemożliwia otwarcie Google Maps i wyświetla alert. Po zmianie pojazdu poprzednia historia jest czyszczona przed pobraniem nowej.
- **Zależności:** żądania historii, szczegółu oraz usunięcia historii przez centralne API (`apiGetGpsTrips`, `apiGetGpsTrip`, `apiClearGpsTripHistory`); treść tras to dane GPS historyczne. Kafelkowa mapa i mapy zewnętrzne wymagają sieci. Historia odświeża się cyklicznie.
- **Nieustalone:** brak osobnego UI dla każdej kombinacji pustej odpowiedzi/offline; kod nie potwierdza dostępności danych starszych niż limit/backend retention ani usług dopasowania drogowego.

### 9. Centrum aktualizacji

- **Cel i pliki:** zakładka „Aktualizacje” w [`TelematicsApp.js`](../GrafikPracy_Final/TelematicsApp.js); wersja z [`app.json`](../GrafikPracy_Final/app.json).
- **Zawartość/stany:** ręczne sprawdzanie najnowszego release; informacja „najnowsza wersja”, błąd lub dostępna wersja z notatkami; pobieranie APK; po pobraniu akcja instalacji i komunikaty o wymaganym uprawnieniu Androida. Jeśli natywny moduł instalatora nie jest dostępny, kod próbuje otworzyć pobieranie APK w przeglądarce.
- **Zależności:** `fetch` do GitHub Releases (repozytorium 3GF), `AsyncStorage` dla czasu kontroli, `Linking` i opcjonalny natywny `AppUpdater`. Sprawdzanie aktualizacji informuje, że jest dostępne w Androidzie.
- **GPS/API:** brak zależności od GPS i centralnego API aplikacji.
- **Nieustalone:** dostępność wydania, APK, uprawnień instalacyjnych i natywnego modułu zależy od środowiska uruchomieniowego.

## Widoki zdefiniowane w repozytorium, ale nieosiągalne z aktywnego punktu wejścia

Poniższe powierzchnie istnieją w kodzie, lecz [`App.js`](../GrafikPracy_Final/App.js) nie importuje [`AppRuntime.js`](../GrafikPracy_Final/AppRuntime.js). Nie należy traktować ich jako bieżących zakładek aktywnej aplikacji bez potwierdzenia innego punktu uruchomienia.

`AppRuntime.js` definiuje własne logowanie/tryb gościa i nawigację: `Teraz`, `Grafik`, `Auto`, `Podsumowanie`, `Czat`, `Ustawienia`. W wariancie web są etykiety pełne; w natywnym etykiety skrócone. Rola `locator` ukrywa `Grafik`, `Podsumowanie` i `Czat`. Osobne logowanie pokazuje utworzenie konta pracownika oraz „Kontynuuj jako gość”. Nie jest to ten sam ekran logowania co aktywna aplikacja.

| Widok z kodu | Cel, stany i istotne przepływy | GPS/API i dostępność |
|---|---|---|
| `Grafik` (`schedule` w [`AppRuntime.js`](../GrafikPracy_Final/AppRuntime.js)) | Tydzień 7-dniowy/2 zmiany; przełączanie tygodnia i widoku karty/tabela; generowanie grafiku; edycja, blokada, usunięcie obsady, wolne, propozycja zamiany; pomoc. Ograniczenia edycji dla dni minionych i trybu tylko do odczytu są w kodzie. | Dane grafiku lokalne/chmurowe; bez bezpośredniego użycia GPS. Tylko kod nieaktywnego `AppRuntime.js`. |
| `Teraz` ([`NowDashboard.js`](../GrafikPracy_Final/NowDashboard.js)) | Aktualna/następna zmiana, kolejne zmiany, licznik do końca/startu oraz lokalizacja pojazdu, adres, mini-mapa i link do mapy. Brak lokalizacji, nieaktualna pozycja i problemy sieciowe mają tekstowe komunikaty; przy błędzie zachowywana jest ostatnia znana pozycja w komponencie. | `apiGetGps()` dla ogólnej roli; `/gps/mine` dla lokalizatora; reverse geocoding BigDataCloud z próbą Nominatim; zewnętrzne kafelki mapy. Osiągalny tylko przez `AppRuntime.js`. |
| `Auto` ([`LiveLocationDashboard.js`](../GrafikPracy_Final/LiveLocationDashboard.js)) | Lokalizacja live i jej wiek/adres, najbliższy magazyn, mapa historii ruchu, historia tras oraz modal konkretnego pomiaru. Rozpoznaje brak sygnału, nieaktualną pozycję, błąd API i zachowuje ostatnią znaną lokalizację; modal pokazuje szczegóły punktu. | API `/gps/vehicles`, `/gps/:id/history` oraz API historii tras; geokodowanie zewnętrzne, kafelki mapy i link OpenStreetMap. Oddzielny komponent nie jest używany w aktywnym `TelematicsApp`. |
| `Podsumowanie` (`summary` w [`AppRuntime.js`](../GrafikPracy_Final/AppRuntime.js)) | Podsumowanie zmian, godzin i zarobków dla wszystkich lub pracownika; wybór szablonu dashboard/kompakt/karty/kalendarz; eksport JPG. Wbudowane dane wyliczane z grafiku. | Dane grafiku i profilu; bez GPS. Wyłącznie w `AppRuntime.js`. |
| `Czat` (`chat` w [`AppRuntime.js`](../GrafikPracy_Final/AppRuntime.js)) | Lista ostatnich wiadomości, kompozytor oraz ostatnie raporty WhatsApp z ponownym wysłaniem. Pusty czat pokazuje tekst; UI rozróżnia własne wiadomości; dla gościa ogranicza wysyłanie przy aktywnym API. | API/chmurowe dane czatu i raportów lub lokalne dane w trybie bez centralnego API; eksport przez schowek/WhatsApp. Wyłącznie w `AppRuntime.js`. |
| `Ustawienia` (`settings` i `locatorSettings` w [`AppRuntime.js`](../GrafikPracy_Final/AppRuntime.js)) | Rozbudowane ustawienia grafiku, rotacji, godzin i generatora, kolorów, raportów, backupu/PIN-u, propozycji zamian oraz wylogowania. Wersja lokalizatora zawiera token, aktywację GPS, diagnostykę i kalibrację stref. Administrator otrzymuje `AdminUsersPanel` i funkcje administracyjne. | Lokalny storage, synchronizacja/API grafiku i kont; w ustawieniach lokalizatora `LocationService`, uprawnienia GPS oraz API. Admin panel i kalibracja nie są ekranami aktywnego punktu wejścia. |
| [`AdminUsersPanel.js`](../GrafikPracy_Final/AdminUsersPanel.js) / panel floty ([`AdminFleetPanel.js`](../GrafikPracy_Final/AdminFleetPanel.js)) | Panel kont: lista aktywnych/nieaktywnych, dodawanie/edycja ról, dezaktywacja/aktywacja, modal formularza. Zagnieżdżony `AdminFleetPanel`: zakładki samochodów/telefonów/przypisań, token urządzenia, dodawanie/usuwanie i potwierdzanie przypisań. Są jawne komunikaty błędów/pustej listy. | API `/users`, `/vehicles`, `/phones`, `/assignments`; lista odświeżana cyklicznie. Stan online GPS telefonu wyliczany z `last_seen_at`. Komponenty istnieją w `AdminUsersPanel.js` i `AdminFleetPanel.js`, ale ich jedyne osadzenie jest w nieaktywnym `AppRuntime.js`. |
| [`Dashboard.js`](../GrafikPracy_Final/Dashboard.js) / [`GuestPreview.js`](../GrafikPracy_Final/GuestPreview.js) | `Dashboard.js` pokazuje osobę pracującą teraz i następną zmianę; `GuestPreview.js` przedstawia bieżący i następny tydzień. Są to osobne komponenty widoków, nie pełne trasy. W ich źródłach widać wartości zapasowe grafiku. | Dane przekazywane w propsach; brak GPS/API w komponentach. Nie są importowane przez aktywne wejście ani `AppRuntime.js`; występują w skrypcie `fix-app-build.js`, który opisuje transformację pliku `App.js`, ale aktualny `App.js` nie zawiera tych widoków. |

### Modalne i nakładkowe przepływy nieaktywnego `AppRuntime`

W razie uruchomienia tego komponentu kod definiuje także: edycję zmiany; wybór koloru; pomoc; eksport grafiku do JPG/PDF z wyborem osoby, szablonu, palety, orientacji i formatu; warunki generatora; ustawianie wolnego; propozycję zamiany; backup JSON; konfigurację PIN; alarm i formularz raportu godzinowego; rejestr/korektę salda. Są to modale lub nakładki wewnątrz jego ekranów, nie pozycje głównej nawigacji. Większość pobiera dane stanu grafiku/ustawień; raportowanie używa schowka, WhatsApp i powiadomień. Nie są częścią aktualnego `TelematicsApp`.

## Fakty potwierdzone i informacje nieustalone

### Potwierdzone w kodzie

- Expo rejestruje `App.js`; aktywne `App.js` renderuje `TelematicsApp` w granicy błędów.
- Aktywny interfejs ma bramkę logowania, bramkę PIN, zakładki `GPS` i `Aktualizacje` oraz zagnieżdżoną historię tras.
- Role wpływają na widoczność konfiguracji nadajnika, reset PIN-u i możliwość czyszczenia historii tras.
- Aktywna mapa odczytuje pozycje z API, a lokalizator korzysta z `LocationService` do wysyłania lokalizacji; są to dwa odrębne przepływy.
- `AppRuntime.js` deklaruje dodatkowy interfejs grafiku, ale nie jest importowany przez aktywne wejście. Widoki `Dashboard` i `GuestPreview` również nie są wykorzystywane przez aktywne wejście.

### Nie da się ustalić wyłącznie z tego kodu

- Czy `AppRuntime.js` lub jego widoki są uruchamiane przez zewnętrzny build, ręczną modyfikację albo inną aplikację niewidoczną w repozytorium. Konfiguracja `package.json` wskazuje `index.js`, a workflow/artefakty wdrożeniowe poza przeglądniętymi źródłami nie dowodzą alternatywnego runtime.
- Faktyczny wygląd ekranów, ich czytelność, zachowanie na wszystkich rozmiarach i urządzeniach oraz zgodność z projektem UX — inwentarz nie jest testem wizualnym.
- Rzeczywista dostępność GPS, uprawnień, sieci, danych flotowych, historii, zewnętrznych map/geokoderów i modułu instalatora na konkretnym urządzeniu.
- Czy stan pusty oznacza brak danych, brak przypisania, brak dostępu czy odpowiedź API; rozstrzyga to backend i konto użytkownika, nie zawsze sam widok.
- Dokładne kompletne stany przejściowe i błędów wszystkich natywnych dialogów, biblioteki map oraz systemu operacyjnego.

Inwentarz nie proponuje zmian zachowania, nie ocenia jakości projektu i nie duplikuje planu audytu UX/UI z issue #105.
