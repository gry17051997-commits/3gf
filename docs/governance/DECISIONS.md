# Rejestr decyzji architektonicznych: 3GF + Grafik Pracy
Aktualizacja: 2026-12-15

## ADR-001: Właściciel centralnego API
Status: przyjęta
GrafikPracyApp jest właścicielem centralnego API Express i PostgreSQL. 3GF jest klientem API oraz nadajnikiem GPS. Nie utrzymujemy dwóch niezależnych produkcyjnych źródeł historii GPS.

## ADR-002: Zakres 3GF
Status: przyjęta
3GF odpowiada za tracking foreground/background, kolejkę offline, uprawnienia lokalizacyjne, diagnostykę nadajnika i interfejs historii GPS. Centralny backend Grafiku Pracy odpowiada za dane i logikę biznesową.

## ADR-003: Przekazanie kierowcy w SP3
Status: wymaga wdrożenia
UI 3GF deklaruje, że kierowca zmienia się wyłącznie po postoju w SP3. Aktywne centralne API musi realizować tę samą zasadę. Stary lokalny resolver 3GF jest materiałem referencyjnym, nie produkcyjnym źródłem prawdy. Szczegóły w issue #69 i Grafik Pracy #106.

## ADR-004: Historia tras i postoje magazynowe
Status: wymaga wdrożenia po stronie centralnego API
3GF frontend już obsługuje zdarzenia warehouse_stop, ale centralny API obecnie zwraca pustą listę tych zdarzeń. Trasa kończy się dopiero na innym magazynie niż początkowy, po postoju co najmniej 10 minut. Postój w magazynie początkowym nie kończy trasy, ale jest osobnym eventem i jest wyłączony z czasu trasy. Postój docelowy jest osobnym eventem, również poza czasem trasy. Trasy minimum 500 m. Szczegóły w issue #68 i Grafik Pracy #105.

## ADR-005: Jeden kontrakt API
Status: przyjęta
3GF nie może utrzymywać odrębnej implementacji serwera produkcyjnego i niezależnej historii tras. Kontrakt API ma być wspólny, testowany i kompatybilny wstecz.

## ADR-006: Osobny Firebase Hosting
Status: blokada przed kolejnym deployem
Witryna 3GF musi mieć własny site ID/target, niezależny od Grafiku Pracy.

## ADR-007: EAS i Render
Status: do weryfikacji
EAS projectId jest obecnie wspólny z GrafikPracyApp, a render.yaml deklaruje oddzielny backend i bazę. Przed zmianami należy potwierdzić aktywne projekty, usługi i kanały aktualizacji.

## ADR-008: Bezpieczne odzyskiwanie zmian
Status: przyjęta
Stare gałęzie traktujemy jako źródła pojedynczych poprawek. Nie scalamy ich w całości i nie usuwamy bez analizy zależności.

Zwykłe postoje poza magazynami nie są osobnymi zdarzeniami historii i nie wpływają na segmentację trasy; ich łączny czas pozostaje w statystyce `stopSeconds`. Osobne zdarzenia historii tworzą wyłącznie postoje magazynowe spełniające próg 10 minut.
