# 3GF 1.4.19

## Historia tras i statystyki
- Historia i szczegóły tras korzystają z danych activityStatus i timingEvidence centralnego API Grafiku Pracy 1.61.
- Osobno pokazujemy czas między pomiarami, rozpoznaną jazdę, potwierdzony postój i okresy bez wystarczających danych. Brak dowodu nie oznacza postoju ani ukończenia trasy.
- Statystyki kierowców i grup tras liczą średnią prędkość z rozpoznanego dystansu i czasu dla tego samego podzbioru tras; wskazują pokrycie danych. Starsze lub niespójne dane mają neutralny status.
- Nieaktualna lub błędna lista nie przywraca oznaczenia aktualnych danych GPS na podstawie samych szczegółów.

Zakres nie zmienia nadawania GPS, kolejki, STOP, heartbeat, centralnego API ani danych historycznych.

## Android
- versionName: 1.4.19
- versionCode: 60
- package ID: pl.grafikpracy.threegf (bez zmian).
- Baseline aktualizacji: oficjalna 1.4.18/59.

Publikacja po niezależnej akceptacji, pełnym CI, weryfikacji podpisu i aktualizacji na emulatorze. Fizyczna weryfikacja GPS pozostaje osobnym krokiem po publikacji.
