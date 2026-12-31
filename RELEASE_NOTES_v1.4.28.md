# 3GF 1.4.28 (69)

- Na Androidzie przycisk STOP unieważnia bieżącą zgodę na śledzenie. Nowe punkty i nowe próby transmisji nie są dopuszczane na podstawie starej zgody. Żądanie dopuszczone jeszcze przed STOP może się zakończyć.
- Automatyczne wznowienie nadawania jest dopuszczalne tylko w tym samym, nadal działającym procesie i przy potwierdzonym zgodnym stanie. Po pełnym restarcie procesu aplikacji, w tym po wymuszeniu zatrzymania, albo po aktualizacji ze starszej wersji, lokalizator musi świadomie nacisnąć START. Przy niepewnym stanie zapisu lub rozbieżności zgody śledzenie pozostaje wstrzymane do nowego świadomego START.
- Zachowano już zapisaną kolejkę punktów; punkty nie są automatycznie usuwane, a prawidłowe ponowienie kolejki następuje w ramach potwierdzonej zgody. Nieprawidłowy czas pomiaru lub opóźniony punkt ze starej sesji nie jest zastępowany bieżącym czasem.
- Bez zmian centralnego API i usuwania historii; testy natywne i emulator nie zastępują sprawdzenia fizycznego telefonu w rzeczywistych warunkach GPS. Nie rozszerzono usuwania historii.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.28`, versionCode `69`. Wersja bazowa aktualizacji to oficjalna 1.4.27 (68).
