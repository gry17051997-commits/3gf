# 3GF 1.4.29 (70)

Aktualizacja procesu wydawniczego, bez zmiany funkcji aplikacji. Baza: oficjalna wersja 1.4.28 (69).

- Obowiązkowa kontrola gotowości centralnego API przed kompilacją ma najwyżej sześć prób, maksymalnie 8 sekund na nawiązanie połączenia, 20 sekund na transfer, 155 sekund na cały budżet prób i limit kroku CI 3 minuty.
- Przejście wymaga pełnej odpowiedzi HTTP 200 z poprawnym JSON zawierającym `ok: true` i `backend: central-api`. Błąd autoryzacji, przekierowanie, niekompletna, nieprawidłowa lub przestarzała odpowiedź blokują wydanie; powtarzane są tylko kwalifikujące się przejściowe błędy w ustalonym budżecie. Brak zastępczego API oraz publikacji przy niepotwierdzonej gotowości.
- Zachowano pozostałe bramki wydania, podpis APK i sprawdzanie aktualizacji. Nie zmieniono działania GPS, STOP ani historii. Nie rozszerzono usuwania historii, nie uruchomiono WWW 3GF.

Nie jest to potwierdzenie działania na fizycznym telefonie ani bieżącego stanu produkcji.
