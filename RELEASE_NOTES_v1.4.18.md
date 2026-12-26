# 3GF 1.4.18

## GPS i niezawodność kolejki
- Wzmocniono integralność lokalnej kolejki GPS: weryfikacja zapisu transakcji i segmentów oraz bezpieczniejsza obsługa odzyskiwania po przerwanym zapisie; dane poza aktywnym indeksem nie są automatycznie nadpisywane jako nowe segmenty.
- Rozróżniono błędy HTTP, brak przypisania urządzenia, nieprawidłową odpowiedź i limit czasu wysyłki GPS. Limit obejmuje również odczyt treści odpowiedzi; nie zmieniono formatu punktu ani potwierdzenia centralnego API.
- Zakres nie obejmuje zmian progu postojów, nowej procedury STOP ani aktualizacji centralnego API Grafik Pracy.

## Android
- versionName: 1.4.18
- versionCode: 59
- package ID bez zmian: pl.grafikpracy.threegf
- Baseline aktualizacji: oficjalna 1.4.17/58.

Kandydat do wydania. Publikacja po zaliczeniu odrębnych kontroli wydawniczych, w tym zgodności podpisu i aktualizacji APK na emulatorze oraz wymaganej weryfikacji GPS na fizycznym telefonie.
