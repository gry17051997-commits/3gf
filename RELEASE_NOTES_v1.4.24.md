# 3GF 1.4.24 (65)

- Historia przejazdów rozróżnia ładowanie danych, błędy API i faktycznie pusty wynik. Ostatnie dane tego samego pojazdu i zakresu są oznaczone jako nieaktualne, a ich eksport CSV jest blokowany do odświeżenia.
- Filtry kierowców i statystyki wynikają z wczytanych danych, również dla dodatkowych kierowców i przejazdów nieprzypisanych.
- Przycisk Google Maps jasno informuje, że wyznacza dojazd od pierwszego do ostatniego punktu GPS, a nie odtwarza całego zapisanego śladu. Szczegóły przejazdu i mapa w aplikacji pozostają dostępne.
- Nie rozszerzono usuwania historii; bez zmian centralnego API, mechanizmów nadajnika, kolejki GPS, STOP ani wznawiania. Fizyczne działanie na urządzeniu wymaga potwierdzenia po instalacji.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.24`, versionCode `65`. Wersja bazowa aktualizacji to oficjalna 1.4.23 (64).
