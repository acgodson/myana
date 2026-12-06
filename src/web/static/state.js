export const state = {
  sources: [],
  search: undefined,
  selected: undefined,
  task: '',
};

export const sourceLabel = id => (state.sources.find(s => s.id === id) ?? state.sources.find(s => id.startsWith(s.id)))?.label ?? id;
