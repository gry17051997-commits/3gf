# 3GF 1.4.20 (61)

- Historia rozróżnia przejazdy między magazynami, z magazynu poza jego teren, spoza magazynu do magazynu i w całości poza magazynami. Brak współrzędnych nie wystarcza do oznaczenia punktu jako położonego poza magazynem.
- Aplikacja zapisuje przyjęte próbki z jednej paczki GPS we wspólnej transakcji przed wysyłką. Kolejna paczka może trafić do kolejki podczas oczekiwania na odpowiedź serwera. Wysyłką zajmuje się jeden nadawca.

Zmiany nie uzupełniają luk w historii. Ciągłość przy wygaszonym ekranie wymaga sprawdzenia na telefonie po oficjalnym wydaniu.

## Android

Pakiet `pl.grafikpracy.threegf`, versionName `1.4.20`, versionCode `61`. Wersja bazowa aktualizacji to oficjalna 1.4.19 (60).
