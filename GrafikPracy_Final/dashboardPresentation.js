export const getActiveShiftEmptyState = active => active ? null : {
  title: 'Brak aktywnej zmiany',
  description: 'W tej chwili żadna zaplanowana zmiana nie jest aktywna.'
};
