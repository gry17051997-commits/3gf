# 3GF 1.4.12

## GPS i historia tras
- Ograniczono wpływ fałszywych wskazań prędkości Androida na rozpoznawanie ruchu.
- Ruch jest potwierdzany przemieszczeniem przekraczającym łączną niepewność GPS, a nie samą wartością prędkości z urządzenia.
- Dystans, czas jazdy i prędkość maksymalna są liczone wyłącznie z potwierdzonych odcinków.
- Postoje na magazynach mogą być rozpoznawane również wtedy, gdy urządzenie chwilowo raportuje błędną prędkość podczas postoju.
- Dodano testy regresyjne dla skoków prędkości przy nieruchomym telefonie, dryfu GPS i podziału trasy na przyjeździe oraz wyjeździe z magazynu.

## Android
- versionName: 1.4.12
- versionCode: 53
- package ID bez zmian: pl.grafikpracy.threegf

Wydanie wymaga pozytywnej walidacji CI, zgodności podpisu APK z 1.4.11 oraz testu aktualizacji in-place na emulatorze Android.
