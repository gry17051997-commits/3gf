# 3GF 1.4.26 (67)

- Diagnostyka GPS odróżnia ostatni zapisany stan kolejki od aktualnego odczytu. Brak lub nieprawidłowa wartość jest oznaczana jako niedostępna, a zapisane zero nie potwierdza bieżącego braku zaległości.
- Czas ostatniej odebranej pozycji i kontaktu telefonu są rozróżniane; nieprawidłowy lub przyszły znacznik czasu oraz trwające lub nieudane odświeżanie nie potwierdzają świeżości GPS.
- Zmiana dotyczy prezentacji diagnostyki, nie zmienia rejestrowania GPS, kolejki, STOP, mapy ani centralnego API. Nie rozszerzono usuwania historii.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.26`, versionCode `67`. Wersja bazowa aktualizacji to oficjalna 1.4.25 (66).
