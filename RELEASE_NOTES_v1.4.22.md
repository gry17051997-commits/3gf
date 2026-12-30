# 3GF 1.4.22 (63)

- Diagnostyka nadajnika rozróżnia czas rzeczywistego pomiaru w tle od czasu dostarczenia paczki, trwałego zapisu kolejki oraz jednoznacznego potwierdzenia punktu przez serwer.
- Wskazuje brak potwierdzenia, błąd lub oczekiwanie na zapis diagnostyki. Stan odczytany po ponownym uruchomieniu jest wyłącznie historyczny, a rejestracja zadania w systemie nie dowodzi wykonywania pomiarów.
- Ogranicza pracę lokalnej diagnostyki dla nadmiernych paczek bez zmiany wysyłania oryginalnych punktów, zasad STOP, zgód ani automatycznego wznawiania.

Zmiany nie uzupełniają luk historii i nie potwierdzają usunięcia przyczyny zaniku GPS. Działanie na fizycznym nadajniku, z wygaszonym ekranem i przy utracie sieci, wymaga testu po oficjalnym wydaniu.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.22`, versionCode `63`. Wersja bazowa aktualizacji to oficjalna 1.4.21 (62).
