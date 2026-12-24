// "Put it in": which of the user's layers something new goes into. Leaving it out of every layer is fine too.
import type { DataKey } from '../core/arrange';
import { state } from '../state';
import { field, h, select } from './dom';

export interface LayerPick { el: HTMLElement; /** Put these datasets where the user said. */ put(keys: DataKey[]): void; /** The layer chosen, when it exists already. */ value(): string | null }

export function layerPick(): LayerPick {
  const NEW = '+', name = h('input', { type: 'text', value: '', placeholder: 'Name of the new layer', class: 'hidden', 'aria-label': 'Name of the new layer' });
  const s = select([{ value: '', label: 'No layer' }, ...state.layers.map((l) => ({ value: l.id, label: l.name })), { value: NEW, label: 'New layer…' }], state.into && state.layers.some((l) => l.id === state.into) ? state.into : '', (v) => {
    name.classList.toggle('hidden', v !== NEW);
    if (v === NEW) name.focus();
  });
  return {
    el: h('div', { class: 'layer-pick' }, field('Put in layer', s), name),
    put: (keys) => {
      if (!keys.length || !s.value) return;
      const id = s.value === NEW ? state.addLayer(name.value.trim() || state.freeLayerName())?.id : s.value;
      if (id) state.putIn(keys, id);
    },
    value: () => (s.value && s.value !== NEW ? s.value : null),
  };
}
