import { comparisonController } from './comparison-controller.mjs';
import { For } from 'solid-js';
import { Preview } from './Preview.jsx';

export const comparisonStrings = locale => locale.startsWith('ru') ? {
  compare: 'Сравнить интерфейсы', back: 'Вернуться к форме', width: 'Ширина каждой формы',
  hint: 'Общий выбор и ширина. Перетаскивание и изменение структуры доступны после возврата к форме.',
  taxi: 'Такси · 8.3.27', modern: '1С · 8.5', theme: 'Тема 1С', light: 'Светлая', dark: 'Тёмная',
} : { compare: 'Compare interfaces', back: 'Return to form', width: 'Width of each form',
  hint: 'Shared selection and width. Return to the form to drag or edit its structure.', taxi: 'Taxi · 8.3.27', modern: '1C · 8.5', theme: '1C theme', light: 'Light', dark: 'Dark' };

export function ComparisonPreview(props) {
  const s = comparisonStrings(props.controller.state.locale);
  const controllers = ['taxi-8.3.27', 'version-8.5'].map(profile => comparisonController(props.controller, profile, profile === 'version-8.5' ? () => props.theme : () => 'light'));
  return <section class="form-comparison" aria-label={s.compare} aria-description={s.hint} onDragStart={event => {event.preventDefault();event.stopPropagation();}}
    onContextMenu={event => {event.preventDefault();event.stopPropagation();}}>
    <div class="form-comparison-columns"><For each={controllers}>{(controller, index) => <section>
      <h3>{index() ? s.modern : s.taxi}</h3><div class="form-comparison-scroll"><div class="form-comparison-frame" style={{width:props.width+'px'}}>
        <Preview controller={controller}/>
      </div></div>
    </section>}</For></div>
  </section>;
}
