export function getPinFieldErrors(message, flow) {
  const text = String(message || '');
  if (!text) return {};

  if (flow === 'setup') {
    if (text === 'PIN musi zawierać dokładnie 4 cyfry.') return {pin: text};
    if (text === 'Wpisane kody PIN nie są identyczne.') return {confirmation: text};
  }

  if (flow === 'verify') {
    if (
      text === 'Wpisz czterocyfrowy PIN administratora.' ||
      text === 'Nieprawidłowy PIN.' ||
      text === 'Zbyt wiele błędnych prób. Dostęp zablokowany na 5 minut.' ||
      text === 'PIN nie został jeszcze skonfigurowany.' ||
      text === 'Administrator nie skonfigurował jeszcze PIN-u.'
    ) return {pin: text};
  }

  if (flow === 'recovery') {
    if (
      text === 'Wpisz hasło do konta administratora.' ||
      text === 'Nieprawidłowe hasło administratora.' ||
      text === 'Potwierdź to samo konto administratora, na którym jesteś zalogowany.'
    ) return {password: text};
    if (text === 'Nowy PIN musi zawierać dokładnie 4 cyfry.') return {pin: text};
    if (text === 'Wpisane kody PIN nie są identyczne.') return {confirmation: text};
  }

  if (flow === 'change') {
    if (text === 'Nowy PIN musi zawierać dokładnie 4 cyfry.') return {pin: text};
    if (text === 'Wpisane kody PIN nie są identyczne.') return {confirmation: text};
  }

  return {};
}
