# 3GF 1.4.27 (68)

- Historia tras i statystyki zachowują wybranego kierowcę podczas odświeżania, zmiany daty, okresu lub pojazdu w tej samej sesji; historia uwzględnia też filtr zmiany. Brak pasujących wpisów nie przełącza automatycznie na wszystkich kierowców. W każdej sekcji można wybrać „Wszyscy” ręcznie.
- Zapis CSV nadal obejmuje tylko aktualnie widoczne przejazdy wybranego pojazdu. Nieaktualny eksport jest wstrzymywany podczas zmiany pojazdu, wylogowania lub blokady PIN; po zmianie konta lub roli wybór kierowcy jest resetowany.
- Jeśli wylogowanie nie może bezpiecznie zakończyć śledzenia, sesja pozostaje aktywna, a historia jest dostępna po odświeżeniu widoku. Bez zmian rejestrowania GPS, centralnego API i usługi STOP. Nie rozszerzono usuwania historii.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.27`, versionCode `68`. Wersja bazowa aktualizacji to oficjalna 1.4.26 (67).
